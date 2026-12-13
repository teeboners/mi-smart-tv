// Android dentro de la ventana de la TV: cliente mínimo del servidor de scrcpy (protocolo de scrcpy 4.1, doc/develop.md).
// shortcut: habla el protocolo de scrcpy 4.1; si winget actualiza scrcpy y el servidor cambia el formato, revisar este archivo.
const net = require('node:net');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const H264 = 0x68323634; // "h264"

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

// ---- Video (de Android a la TV) ----
// Primero el códec (4 bytes). Después, paquetes con cabecera de 12 bytes: de sesión (bit alto en 1: ancho y alto,
// al empezar y al rotar) o de imagen (pts con banderas de configuración y de cuadro clave, tamaño y datos).
const CONFIG = 1n << 62n, KEY = 1n << 61n, PTS = KEY - 1n;
function videoReader({ onCodec, onSession, onPacket }) {
  let buf = Buffer.alloc(0), codec = null;
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    if (codec === null) {
      if (buf.length < 4) return;
      codec = buf.readUInt32BE(0);
      onCodec(codec);
      buf = buf.subarray(4);
    }
    while (buf.length >= 12) {
      if (buf[0] & 0x80) {
        onSession(buf.readInt32BE(4), buf.readInt32BE(8));
        buf = buf.subarray(12);
        continue;
      }
      const size = buf.readUInt32BE(8);
      if (buf.length < 12 + size) return;
      const head = buf.readBigUInt64BE(0);
      onPacket({ config: (head & CONFIG) !== 0n, key: (head & KEY) !== 0n, pts: Number(head & PTS), data: buf.subarray(12, 12 + size) });
      buf = buf.subarray(12 + size);
    }
  };
}

// Códec para WebCodecs ("avc1.PPCCLL"): perfil, restricciones y nivel, leídos del SPS de la configuración.
function avcCodec(config) {
  for (let i = 0; i + 6 < config.length; i++) {
    if (config[i] === 0 && config[i + 1] === 0 && config[i + 2] === 1 && (config[i + 3] & 0x1f) === 7) {
      return 'avc1.' + [...config.subarray(i + 4, i + 7)].map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  }
  return 'avc1.42e01f'; // sin SPS legible: el decodificador igual lee el que viene dentro de los datos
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

function connect(port) {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => { s.off('error', reject); resolve(s); });
    s.once('error', reject);
  });
}

// Sube el servidor, abre el túnel, arranca el servidor y conecta video y control.
// onPacket recibe { codec, key, pts, data }: codec solo viene cuando hay que (re)configurar el decodificador.
async function startMirror({ adb, adbSpawn, server, version, onPacket, onEnd }) {
  const scid = Math.floor(Math.random() * 0x7fffffff).toString(16).padStart(8, '0');
  await adb(['push', server, '/data/local/tmp/scrcpy-server.jar']);
  const port = Number(await adb(['forward', 'tcp:0', `localabstract:scrcpy_${scid}`]));
  const log = [];
  const proc = adbSpawn(['shell', 'CLASSPATH=/data/local/tmp/scrcpy-server.jar', 'app_process', '/',
    'com.genymobile.scrcpy.Server', version, `scid=${scid}`, 'log_level=warn', 'tunnel_forward=true',
    'audio=false', 'video_codec=h264', 'max_fps=60', 'send_device_meta=false', 'clipboard_autosync=false']);
  for (const out of [proc.stdout, proc.stderr]) out.on('data', (d) => log.push(...String(d).split(/\r?\n/).filter(Boolean)));
  const lastLog = () => log.slice(-3).join('\n');

  let video = null, control = null, stopped = false;
  const size = { w: 0, h: 0 };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    video?.destroy();
    control?.destroy();
    proc.kill();
    adb(['forward', '--remove', `tcp:${port}`]).catch(() => {});
  };
  const end = (why) => { if (!stopped) { stop(); onEnd(why || lastLog()); } };

  let first = null;
  try {
    for (let i = 0; i < 100 && !first && proc.exitCode === null; i++) {
      first = await connectAndReadByte(port).catch(() => null);
      if (!first) await sleep(100);
    }
    if (!first) throw new Error('Android no empezó a transmitir la pantalla.');
    video = first.socket;
    control = await connect(port);
  } catch (error) {
    stop();
    throw new Error([error.message, lastLog()].filter(Boolean).join('\n'));
  }

  let pendingConfig = null;
  const read = videoReader({
    onCodec: (id) => { if (id !== H264) end(`Android no pudo transmitir la pantalla (código ${id}).`); },
    onSession: (w, h) => { size.w = w; size.h = h; },
    onPacket: (p) => {
      if (p.config) { pendingConfig = Buffer.from(p.data); return; }
      // como hace scrcpy: la configuración (SPS y PPS) viaja pegada al cuadro siguiente
      const data = pendingConfig ? Buffer.concat([pendingConfig, p.data]) : p.data;
      onPacket({ codec: pendingConfig && avcCodec(pendingConfig), key: p.key, pts: p.pts, data });
      pendingConfig = null;
    },
  });
  video.on('data', read).on('close', () => end());
  control.on('data', () => {}).on('close', () => end()).on('error', () => {}); // lo que manda Android (portapapeles) se descarta
  proc.on('exit', () => end());
  if (first.rest.length) read(first.rest);
  video.resume();

  const send = (msgs) => { if (!stopped) for (const m of msgs) control.write(m); };
  return {
    input: (ev) => send(inputMsgs(ev, size)),
    key: (code) => send([keyMsg(0, code), keyMsg(1, code)]),
    text: (text) => send(textMsgs(String(text))),
    stop,
  };
}

module.exports = { keyMsg, textMsgs, touchMsg, scrollMsg, inputMsgs, videoReader, avcCodec, startMirror };
