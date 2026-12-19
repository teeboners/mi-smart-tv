// Sala por internet: la imagen de la TV y un chat, para quien tenga el enlace (y la contraseña, si se puso). Este PC la
// sirve solo hacia adentro (127.0.0.1): de afuera se llega por el túnel de tunel.js, que se cierra junto con la sala.
const crypto = require('node:crypto');
const http = require('node:http');
const { randomCode } = require('./cast');
const { BASE, loadPage, send, readJson, VIDEO_DELAY, createViewers } = require('./navegador');

// cada persona tiene su propia grabación: más que esto pesa en el procesador y en la subida de internet del PC
const MAX_PEOPLE = 10;
const LIMITS = { name: 24, text: 500, password: 64, history: 100 };
const TRIES = 5; // contraseñas equivocadas seguidas antes de esperar un minuto

// Sin caracteres de control ni de cambio de dirección (los que dan vuelta el texto) y sin espacios de más; null si
// queda vacío o se pasa del largo.
function clean(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/g, ' ').trim();
  return text && text.length <= max ? text : null;
}
const digest = (text) => crypto.createHash('sha256').update(String(text)).digest();
const samePassword = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

// max: personas que pueden estar a la vez, sin contar al anfitrión. onViewer y onLeave: los de createViewers, con una
// imagen por persona. onEvent recibe lo mismo que el chat de los que miran, para mostrarlo en la TV.
// grace: un corte breve (cambio de wifi) no saca a nadie, porque el chat se reconecta solo.
// host y port: dónde escucha. proxied: se entra solo por el túnel de Cloudflare (con https, y la IP de quien entra viene
// en un encabezado); sin túnel, ese encabezado lo podría inventar cualquiera y la conexión es http, sin cifrar.
async function serveRoom({ max, password = '', onViewer, onLeave, onEvent = () => {}, grace = 10000, host = '127.0.0.1', port = 0, proxied = false }) {
  const code = randomCode(12), page = loadPage('sala.html');
  const members = new Map(); // clave de la cookie → { name, streams, video, gone, last }
  const watching = new Map(); // número de imagen → quién la mira
  const history = [];
  const tries = new Map(); // IP → contraseñas equivocadas
  let open = true;
  // por internet, 8 MB (unos 16 s) sin salir es una conexión trabada
  const viewers = createViewers({ onViewer, piece: 333, limit: 8e6, onLeave(id, left) {
    const m = watching.get(id);
    watching.delete(id);
    if (m?.video?.id === id) m.video = null;
    onLeave(id, left);
  } });

  const people = () => [...members.values()].map((m) => m.name);
  const event = (res, data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
  function broadcast(data) {
    for (const m of members.values()) for (const res of m.streams) event(res, data);
    onEvent(data);
  }
  function post(msg) {
    const full = { tipo: 'mensaje', hora: Date.now(), ...msg };
    history.push(full);
    if (history.length > LIMITS.history) history.shift();
    broadcast(full);
  }
  const announce = (texto) => { post({ texto, sistema: true }); broadcast({ tipo: 'gente', gente: people(), max }); };
  function leave(token) {
    const m = members.get(token);
    if (!m) return;
    members.delete(token);
    clearTimeout(m.gone);
    m.video?.stop();
    for (const res of m.streams) res.end();
    announce(`${m.name} salió`);
  }
  const leaveLater = (token, m) => { clearTimeout(m.gone); m.gone = setTimeout(() => leave(token), grace); };
  // Cloudflare corta a los 100 s una conexión que no manda nada
  const beat = setInterval(() => { for (const m of members.values()) for (const res of m.streams) res.write(':\n\n'); }, 20000);

  async function join(req, res, me) {
    if (me) return send(res, 200, { nombre: me.name }); // recargó la página: sigue con su lugar
    const ip = (proxied && req.headers['cf-connecting-ip']) || req.socket.remoteAddress;
    if (tries.get(ip)?.until > Date.now()) return send(res, 429, { error: 'Demasiados intentos. Espera un minuto y vuelve a probar.' });
    const body = await readJson(req);
    const name = clean(body.nombre, LIMITS.name);
    if (!name) return send(res, 400, { error: `Escribe tu nombre (hasta ${LIMITS.name} letras).` });
    if (/^anfitri[oó]n$/i.test(name)) return send(res, 400, { error: 'Ese nombre es del anfitrión: elige otro.' });
    if (password && !samePassword(body.clave ?? '', password)) {
      const n = (tries.get(ip)?.n ?? 0) + 1;
      if (tries.size > 1000) tries.clear(); // no crece sin límite si prueban desde muchas IP
      tries.set(ip, n >= TRIES ? { n: 0, until: Date.now() + 60000 } : { n });
      return send(res, 403, { error: 'Contraseña incorrecta.' });
    }
    tries.delete(ip);
    if (members.size >= max) return send(res, 403, { error: 'La sala está llena.' });
    const token = crypto.randomBytes(24).toString('base64url');
    const m = { name, streams: new Set(), video: null, gone: null, last: 0 };
    members.set(token, m);
    leaveLater(token, m); // si nunca llega a abrir el chat, el lugar se libera solo
    // con «Secure», un navegador no guarda la cookie que llega por http: solo se pone cuando la sala va por https
    res.setHeader('Set-Cookie', `sala=${token}; Path=/${code}; HttpOnly; SameSite=Strict${proxied ? '; Secure' : ''}`);
    send(res, 200, { nombre: name });
    announce(`${name} entró`);
  }

  function chat(res, token, m) {
    res.writeHead(200, { ...BASE, 'Content-Type': 'text/event-stream' });
    clearTimeout(m.gone);
    m.streams.add(res);
    const { n, t } = m.video ?? {};
    event(res, { tipo: 'hola', yo: m.name, gente: people(), max, mensajes: history, inicio: t ? { t, n } : null });
    res.on('close', () => {
      m.streams.delete(res);
      if (!m.streams.size && members.get(token) === m) leaveLater(token, m);
    });
  }

  async function say(req, res, m) {
    if (Date.now() - m.last < 400) return send(res, 429, { error: 'Más despacio.' });
    m.last = Date.now(); // antes de leer: dos mensajes a la vez tampoco pasan
    const texto = clean((await readJson(req)).texto, LIMITS.text);
    if (!texto) return send(res, 400, { error: `El mensaje tiene que tener entre 1 y ${LIMITS.text} letras.` });
    post({ de: m.name, texto });
    send(res, 204);
  }

  // una imagen por persona: la nueva (otra pestaña o «Resincronizar») reemplaza a la anterior.
  // n (lo primero del nombre) lo elige la página y vuelve con la hora de inicio, para no confundirla con la de una imagen anterior
  function video(res, m, name) {
    const [n] = name.split(/[./]/);
    if (m.video && m.video.n !== n) m.video.stop();
    const v = viewers.serve(res, name);
    if (!v) return; // un archivo más de la que ya mira, en HLS
    m.video = { ...v, n, t: null };
    watching.set(v.id, m);
  }

  const server = http.createServer(async (req, res) => {
    const [, room, action = '', file] = req.url.split('?')[0].match(/^\/(\w+)(?:\/(\w+)(?:\/([\w./]+))?)?$/) ?? [];
    if (!open || room !== code || (file && action !== 'tv')) return send(res, 404);
    const token = req.headers.cookie?.match(/(?:^|;\s*)sala=([\w-]+)/)?.[1];
    const me = token ? members.get(token) : undefined;
    try {
      switch (`${req.method} ${action}`) {
        case 'GET ': return page(res);
        case 'GET info': return send(res, 200, { clave: Boolean(password), max, gente: members.size, yo: me?.name ?? null });
        case 'GET hora': return send(res, 200, { ahora: Date.now() });
        case 'POST entrar': return await join(req, res, me);
        case 'GET chat': return me ? chat(res, token, me) : send(res, 401, { error: 'Entra a la sala primero.' });
        case 'POST chat': return me ? await say(req, res, me) : send(res, 401, { error: 'Ya no estás en la sala: vuelve a entrar.' });
        case 'GET tv': return me && file ? video(res, me, file) : send(res, me ? 404 : 401);
        default: return send(res, 404);
      }
    } catch (error) {
      if (!res.headersSent && !res.destroyed) send(res, 400, { error: error.message });
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, host, resolve)).catch((error) => {
    clearInterval(beat);
    throw error.code === 'EADDRINUSE' ? new Error(`Otro programa está usando el puerto ${port}: ciérralo y vuelve a abrir la sala.`) : error;
  });

  return {
    code,
    port: server.address().port,
    write: viewers.write,
    // La grabación de esta imagen empezó a las t (hora del PC): con eso la página calcula cuánto va detrás. La imagen va
    // atrasada para calzar con el sonido: su segundo 0 es de un poco antes.
    started(id, t) {
      const m = watching.get(id);
      if (m?.video?.id !== id) return;
      m.video.t = t - VIDEO_DELAY * 1000;
      for (const res of m.streams) event(res, { tipo: 'inicio', t: m.video.t, n: m.video.n });
    },
    say(text) {
      const texto = clean(text, LIMITS.text);
      if (texto) post({ de: 'Anfitrión', texto, anfitrion: true });
    },
    // avisa a todos y les da medio segundo para que les llegue antes de cortar
    close() {
      if (!open) return;
      open = false;
      clearInterval(beat);
      for (const m of members.values()) {
        clearTimeout(m.gone);
        for (const res of m.streams) { event(res, { tipo: 'cerrada' }); res.end(); }
        m.video?.stop();
      }
      members.clear();
      viewers.close();
      server.close();
      setTimeout(() => server.closeAllConnections(), 500);
    },
  };
}

module.exports = { MAX_PEOPLE, LIMITS, clean, serveRoom };
