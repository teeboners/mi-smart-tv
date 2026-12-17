// Cliente mínimo del servidor de scrcpy (doc/develop.md): mouse y teclado hacia Android, y su sonido al transmitir.
// La imagen no pasa por aquí: la entrega el emulador (pantalla.js).
const net = require('node:net');
const path = require('node:path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// El servidor va incluido (android/scrcpy-server) y exige su versión exacta: al cambiarlo, cambiar también este número.
const VERSION = '4.1';
const SERVER = path.join(__dirname, 'android', 'scrcpy-server').replace('app.asar', 'app.asar.unpacked');

// ---- Mensajes de control (de la TV a Android), big-endian ----

function keyMsg(action, keycode, repeat = 0) {
  const b = Buffer.alloc(14);
  b.writeUInt8(0, 0);
  b.writeUInt8(action, 1);
  b.writeInt32BE(keycode, 2);
  b.writeUInt32BE(repeat, 6);
  b.writeInt32BE(0, 10); // modificadores
  return b;
}

// El servidor acepta hasta 300 bytes por mensaje: lo largo (pegar) va en varios, sin cortar un carácter.
function textMsgs(text) {
  const parts = [];
  let cur = '';
  for (const ch of text) {
    if (cur && Buffer.byteLength(cur + ch) > 300) { parts.push(cur); cur = ''; }
    cur += ch;
  }
  if (cur) parts.push(cur);
  return parts.map((part) => {
    const t = Buffer.from(part, 'utf8');
    const b = Buffer.alloc(5 + t.length);
    b.writeUInt8(1, 0);
    b.writeUInt32BE(t.length, 1);
    t.copy(b, 5);
    return b;
  });
}

// action: 0 bajar, 1 subir, 2 mover. El mouse (id -1) con solo el botón principal llega a Android como un dedo.
function touchMsg(action, x, y, w, h) {
  const b = Buffer.alloc(32);
  b.writeUInt8(2, 0);
  b.writeUInt8(action, 1);
  b.writeBigInt64BE(-1n, 2);
  b.writeInt32BE(x, 10);
  b.writeInt32BE(y, 14);
  b.writeUInt16BE(w, 18);
  b.writeUInt16BE(h, 20);
  b.writeUInt16BE(action === 1 ? 0 : 0xffff, 22); // presión
  b.writeInt32BE(action === 2 ? 0 : 1, 24); // botón que cambia: el principal al bajar y al subir
  b.writeInt32BE(action === 1 ? 0 : 1, 28); // botones apretados
  return b;
}

// La rueda va en «muescas»; en el cable va dividida por 16, como punto fijo de 16 bits.
const scrollFixed = (v) => Math.min(Math.trunc(Math.max(-1, Math.min(1, v / 16)) * 0x8000), 0x7fff);
function scrollMsg(x, y, w, h, hscroll, vscroll) {
  const b = Buffer.alloc(21);
  b.writeUInt8(3, 0);
  b.writeInt32BE(x, 1);
  b.writeInt32BE(y, 5);
  b.writeUInt16BE(w, 9);
  b.writeUInt16BE(h, 11);
  b.writeInt16BE(scrollFixed(hscroll), 13);
  b.writeInt16BE(scrollFixed(vscroll), 15);
  b.writeInt32BE(0, 17); // botones
  return b;
}

// Eventos que manda la ventana: la posición llega como fracción de la imagen (0 a 1). Lo inválido se ignora.
const ACTIONS = { down: 0, up: 1, move: 2 };
const fraction = (v) => (Number.isFinite(v) ? Math.min(Math.max(v, 0), 1) : null);
function inputMsgs(ev, size) {
  if (!ev || typeof ev !== 'object') return [];
  if (ev.t === 'text') return typeof ev.text === 'string' ? textMsgs(ev.text) : [];
  if (ev.t === 'key') {
    return Number.isInteger(ev.code) && ev.code > 0 && ev.code < 400 ? [keyMsg(ev.up ? 1 : 0, ev.code, ev.repeat ? 1 : 0)] : [];
  }
  const fx = fraction(ev.x), fy = fraction(ev.y);
  if (fx === null || fy === null || !size.w || !size.h) return [];
  const x = Math.round(fx * (size.w - 1)), y = Math.round(fy * (size.h - 1));
  if (ev.t === 'touch' && Object.hasOwn(ACTIONS, ev.action)) return [touchMsg(ACTIONS[ev.action], x, y, size.w, size.h)];
  if (ev.t === 'scroll') return [scrollMsg(x, y, size.w, size.h, Number(ev.h) || 0, Number(ev.v) || 0)];
  return [];
}

// ---- Conexión ----

// Con el túnel «forward», adb acepta la conexión aunque el servidor aún no escuche: vale cuando llega su byte de prueba.
function connectAndReadByte(port) {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1');
    const fail = () => { s.destroy(); reject(new Error('sin respuesta')); };
    s.on('error', fail).on('close', fail);
    s.once('data', (chunk) => {
      s.pause();
      s.off('error', fail).off('close', fail);
      s.on('error', () => {});
      resolve({ socket: s, rest: chunk.subarray(1) });
    });
  });
}

// Sube el servidor, abre el túnel, lo arranca y se conecta. Un servidor por uso: uno de control y otro de sonido.
async function connectServer({ adb, adbSpawn, onEnd }, options) {
  const scid = Math.floor(Math.random() * 0x7fffffff).toString(16).padStart(8, '0');
  await adb(['push', SERVER, '/data/local/tmp/scrcpy-server.jar']);
  const port = Number(await adb(['forward', 'tcp:0', `localabstract:scrcpy_${scid}`]));
  const log = [];
  const proc = adbSpawn(['shell', 'CLASSPATH=/data/local/tmp/scrcpy-server.jar', 'app_process', '/',
    'com.genymobile.scrcpy.Server', VERSION, `scid=${scid}`, 'log_level=warn', 'tunnel_forward=true',
    'video=false', 'send_device_meta=false', ...options]);
  for (const out of [proc.stdout, proc.stderr]) out.on('data', (d) => log.push(...String(d).split(/\r?\n/).filter(Boolean)));
  const lastLog = () => log.slice(-3).join('\n');

  let first = null, stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    first?.socket.destroy();
    proc.kill();
    adb(['forward', '--remove', `tcp:${port}`]).catch(() => {});
  };
  for (let i = 0; i < 100 && !first && proc.exitCode === null; i++) {
    first = await connectAndReadByte(port).catch(() => null);
    if (!first) await sleep(100);
  }
  if (!first) {
    stop();
    throw new Error(['Android no respondió al conectar el control.', lastLog()].filter(Boolean).join('\n'));
  }
  const end = () => { if (!stopped) { stop(); onEnd?.(lastLog()); } };
  first.socket.on('close', end);
  proc.on('exit', end);
  return { ...first, stop, write: (b) => { if (!stopped) first.socket.write(b); } };
}

// opts: { adb, adbSpawn, onEnd }
async function startControl(opts) {
  const [server, wm] = await Promise.all([
    connectServer(opts, ['audio=false', 'clipboard_autosync=false']),
    opts.adb(['shell', 'wm', 'size']),
  ]);
  const [w, h] = wm.match(/(\d+)x(\d+)\s*$/).slice(1).map(Number);
  server.socket.on('data', () => {}).resume(); // lo que manda Android (portapapeles) se descarta
  const send = (msgs) => msgs.forEach(server.write);
  return {
    input: (ev) => send(inputMsgs(ev, { w, h })),
    key: (code) => send([keyMsg(0, code), keyMsg(1, code)]),
    text: (text) => send(textMsgs(String(text))),
    stop: server.stop,
  };
}

// Sonido en crudo: 4 bytes de códec y paquetes con cabecera de 12 bytes (hora y tamaño).
function audioReader(onPcm) {
  let buf = Buffer.alloc(0), started = false;
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    if (!started) {
      if (buf.length < 4) return;
      started = true;
      buf = buf.subarray(4);
    }
    while (buf.length >= 12 && buf.length >= 12 + buf.readUInt32BE(8)) {
      const end = 12 + buf.readUInt32BE(8);
      onPcm(buf.subarray(12, end));
      buf = buf.subarray(end);
    }
  };
}

// Mientras se captura, Android manda el sonido aquí y deja de sonar en el PC, como en un Cast de verdad. 48 kHz, estéreo, 16 bits.
// dup: sigue sonando también en el PC (en la sala, el anfitrión mira con los demás). scrcpy solo lo hace con la captura
// «playback» (Android 13 o más), en la que una app puede no dejar grabar su sonido: ahí la sala la ve sin sonido.
const audioSource = (dup) => (dup ? ['audio_source=playback', 'audio_dup=true'] : ['audio_source=output']);
async function startAudio({ onPcm, dup, ...opts }) {
  const server = await connectServer(opts, ['control=false', 'audio_codec=raw', ...audioSource(dup)]);
  const read = audioReader(onPcm);
  if (server.rest.length) read(server.rest);
  server.socket.on('data', read).resume();
  return { stop: server.stop };
}

module.exports = { keyMsg, textMsgs, touchMsg, scrollMsg, inputMsgs, audioReader, audioSource, startControl, startAudio };
