// Transmitir la TV a otro aparato de la red: busca receptores Google Cast (Chromecast, Google TV y teles que lo traen),
// les pide abrir el video en vivo y se lo entrega por HTTP. El mismo enlace, en cualquier navegador, abre una página para
// verla y manejarla (tv.html).
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const http = require('node:http');
const os = require('node:os');
const tls = require('node:tls');
const { loadPage, send, readJson, createViewers } = require('./navegador');
const { num, bytes, parse } = require('./proto');

// ---- Buscar receptores ----

// Se pregunta de las dos formas que existen, porque algunos aparatos solo contestan una: mDNS y SSDP (DIAL).
const label = (text) => Buffer.from([text.length, ...Buffer.from(text)]);
const MDNS = Buffer.concat([Buffer.from('000000000001000000000000', 'hex'),
  ...['_googlecast', '_tcp', 'local'].map(label), Buffer.from('00000c8001', 'hex')]);
const SSDP = Buffer.from(['M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900', 'MAN: "ssdp:discover"', 'MX: 1',
  'ST: urn:dial-multiscreen-org:service:dial:1', '', ''].join('\r\n'));

// Confirma que es un receptor Cast con pantalla (no un parlante) y trae el nombre que le puso su dueño.
async function deviceInfo(host) {
  try {
    const res = await fetch(`http://${host}:8008/setup/eureka_info?params=name,device_info`, { signal: AbortSignal.timeout(2500) });
    const info = await res.json();
    return info.device_info?.capabilities?.display_supported === false ? null : { host, name: info.name || host };
  } catch { return null; }
}

async function findDevices() {
  const found = new Map(); // se le pregunta a cada uno apenas aparece
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i.family === 'IPv4' && !i.internal);
  const sockets = ips.map(({ address }) => {
    const s = dgram.createSocket('udp4');
    s.on('error', () => {}).on('message', (_msg, { address: host }) => { if (!found.has(host)) found.set(host, deviceInfo(host)); });
    s.bind(0, address, () => {
      const ask = () => { s.send(MDNS, 5353, '224.0.0.251'); s.send(SSDP, 1900, '239.255.255.250'); };
      try { s.setMulticastInterface(address); ask(); } catch { /* red virtual sin multidifusión */ }
    });
    return s;
  });
  await new Promise((resolve) => setTimeout(resolve, 2500));
  for (const s of sockets) s.close();
  return (await Promise.all(found.values())).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
}

// ---- Hablar con el receptor (protocolo CASTV2) ----

const NS = 'urn:x-cast:com.google.cast.';
const PLAYER = 'CC1AD845'; // el reproductor estándar de Google: viene en todos los receptores

function castMessage(to, ns, data) {
  const msg = Buffer.concat([num(1, 0), bytes(2, 'mi-smart-tv'), bytes(3, to), bytes(4, NS + ns), num(5, 0), bytes(6, JSON.stringify(data))]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(msg.length);
  return Buffer.concat([size, msg]);
}
function castReader(onMessage) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32BE(0)) {
      const end = 4 + buf.readUInt32BE(0);
      const msg = parse(buf.subarray(4, end));
      buf = buf.subarray(end);
      if (msg[6]) onMessage(String(msg[2]), JSON.parse(String(msg[6])));
    }
  };
}

// mediaUrl recibe la IP con que este PC llega al aparato. Se cumple cuando el video ya se ve allá y devuelve cómo detenerlo;
// onEnd avisa si después se cortó desde el otro lado.
function castTo({ host, port = 8009 }, mediaUrl, onEnd) {
  return new Promise((resolve, reject) => {
    let session = null, playing = false, done = false, requestId = 0;
    const socket = tls.connect({ host, port, rejectUnauthorized: false }); // cada aparato firma su propio certificado
    const send = (to, ns, data) => socket.write(castMessage(to, ns, { requestId: ++requestId, ...data }));
    const beat = setInterval(() => send('receiver-0', 'tp.heartbeat', { type: 'PING' }), 5000);
    const finish = (why) => {
      if (done) return;
      done = true;
      clearInterval(beat);
      clearTimeout(limit);
      if (session && !socket.destroyed) send('receiver-0', 'receiver', { type: 'STOP', sessionId: session.sessionId });
      socket.end();
      if (playing) onEnd(why);
      else reject(new Error(why));
    };
    const limit = setTimeout(() => finish('no empezó a reproducir. Si Windows pidió permiso de red, acéptalo y prueba otra vez.'), 30000);
    // contesta cada latido: 15 s de silencio es que se apagó o se fue de la red
    socket.setTimeout(15000, () => finish('dejó de responder.'));
    socket.on('error', (e) => finish(`no se pudo conectar (${e.code || e.message}).`)).on('close', () => finish('se cortó la conexión.'));
    socket.on('secureConnect', () => {
      send('receiver-0', 'tp.connection', { type: 'CONNECT' });
      send('receiver-0', 'receiver', { type: 'LAUNCH', appId: PLAYER });
    });
    socket.on('data', castReader((from, msg) => {
      if (msg.type === 'PING') return send(from, 'tp.heartbeat', { type: 'PONG' });
      if (/^(LAUNCH_ERROR|LOAD_FAILED|LOAD_CANCELLED|INVALID_REQUEST)$/.test(msg.type)) return finish('no pudo abrir el video.');
      if (msg.type === 'RECEIVER_STATUS') {
        const app = msg.status?.applications?.find((a) => a.appId === PLAYER);
        if (session && app?.sessionId !== session.sessionId) { session = null; return finish('se detuvo desde el aparato.'); }
        if (session || !app?.transportId) return;
        session = app;
        send(app.transportId, 'tp.connection', { type: 'CONNECT' });
        send(app.transportId, 'media', { type: 'LOAD', sessionId: app.sessionId, autoplay: true, media: {
          contentId: mediaUrl(socket.localAddress), contentType: 'video/x-matroska', streamType: 'LIVE',
          metadata: { metadataType: 0, title: 'Mi Smart TV' },
        } });
      }
      if (msg.type === 'MEDIA_STATUS') {
        const state = msg.status?.[0];
        if (state?.playerState === 'PLAYING' && !playing) {
          playing = true;
          clearTimeout(limit);
          resolve({ stop: () => finish('') });
        } else if (state?.playerState === 'IDLE' && state.idleReason) finish(playing ? 'se detuvo desde el aparato.' : 'no pudo abrir el video.');
      }
    }));
  });
}

// ---- Entregar el video ----

// El grabador de la ventana deja dos datos sin declarar. Se agregan a la cabecera Matroska, cada uno en su pista (por TrackType):
const HEADER_FIXES = {
  838101: Buffer.from('23e3838401fca055', 'hex'), // video: 30 cuadros por segundo; sin esto el receptor tarda 2 s más en empezar
  838102: Buffer.from('56aa8407270e00', 'hex'), // audio: 120 ms que el sonido demora en salir de Android; sin esto va atrás de la imagen
};
function fixHeader(head) {
  // en un tamaño EBML, el primer byte dice cuántos bytes ocupa
  const sizeAt = (at) => { const length = Math.clz32(head[at]) - 23; return { body: at + length, value: head.readUIntBE(at, length) - 2 ** (7 * length) }; };
  const size = (value) => { const b = Buffer.alloc(4); b.writeUInt32BE(value + 2 ** 28); return b; };
  const tracks = head.indexOf('1654ae6b', 'hex');
  if (tracks < 0) return head;
  const { body: start, value: length } = sizeAt(tracks + 4), end = start + length, out = [];
  for (let at = start; at < end;) {
    const { body, value } = sizeAt(at + 1), entry = head.subarray(body, body + value);
    const extra = Object.entries(HEADER_FIXES).find(([type]) => entry.includes(type, 'hex'))?.[1] ?? Buffer.alloc(0);
    out.push(Buffer.from([0xae]), size(value + extra.length), extra, entry);
    at = body + value;
  }
  const fixed = Buffer.concat(out);
  return Buffer.concat([head.subarray(0, tracks + 4), size(fixed.length), fixed, head.subarray(end)]);
}

const randomCode = (length) => Array.from(crypto.randomBytes(length), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

// Para el Chromecast: lo primero se junta hasta tener la cabecera completa (unos 230 bytes) para corregirla.
function matroskaWriter(res) {
  let head = Buffer.alloc(0);
  return (chunk) => {
    if (head) {
      head = Buffer.concat([head, chunk]);
      if (head.length < 1000) return;
      chunk = fixHeader(head);
      head = null;
    }
    res.write(chunk);
  };
}

// El código del enlace evita que cualquiera de la red entre sin que se lo den: quien lo tiene ve la TV y también la maneja.
// remote: { input(events), apps(), open(pkg) }, lo que se puede hacer desde la página.
async function serveTv({ onViewer, onLeave, remote }) {
  const code = randomCode(6), page = loadPage('tv.html');
  const viewers = createViewers({ onViewer, onLeave, piece: 250, limit: 4e6 });
  const server = http.createServer(async (req, res) => {
    const url = req.url.split('?')[0], path = url.slice(code.length + 2);
    if (url !== `/${code}` && !url.startsWith(`/${code}/`)) return send(res, 404);
    try {
      switch (`${req.method} ${path}`) {
        case 'GET ': return page(res);
        case 'GET tv': return void viewers.stream(res, { 'Content-Type': 'video/x-matroska', 'Access-Control-Allow-Origin': '*' }, matroskaWriter(res), undefined, 32e6);
        case 'GET apps': return send(res, 200, await remote.apps());
        case 'POST mando': {
          const events = await readJson(req, 16384);
          if (!Array.isArray(events)) throw new Error('Pedido inválido.');
          remote.input(events);
          return send(res, 204);
        }
        case 'POST abrir':
          await remote.open(String((await readJson(req)).pkg));
          return send(res, 204);
        default: return req.method === 'GET' && path.startsWith('tv/') ? void viewers.serve(res, path.slice(3)) : send(res, 404);
      }
    } catch (error) {
      if (!res.headersSent && !res.destroyed) send(res, 400, { error: error.message });
    }
  });
  await new Promise((resolve, reject) => {
    // puerto fijo para que el enlace sea fácil de escribir; si está ocupado, cualquiera
    server.once('error', () => { server.once('error', reject); server.listen(0, resolve); });
    server.listen(8099, resolve);
  });
  return {
    path: `:${server.address().port}/${code}`,
    write: viewers.write,
    close() { viewers.close(); server.close(); setTimeout(() => server.closeAllConnections(), 500); },
  };
}

// La IP de este PC en la red de la casa: la que usaría para salir a internet (no se manda nada).
const lanAddress = () => new Promise((resolve, reject) => {
  const s = dgram.createSocket('udp4');
  s.on('error', () => { s.close(); reject(new Error('Este PC no está conectado a una red.')); });
  s.connect(53, '8.8.8.8', () => { resolve(s.address().address); s.close(); });
});

module.exports = { findDevices, castMessage, castReader, castTo, fixHeader, randomCode, serveTv, lanAddress };
