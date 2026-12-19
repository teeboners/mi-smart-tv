// Lo que corre en la ventana (lo usa preload.js): dibuja la imagen de Android y la graba en vivo para transmitirla.
// El emulador deja cada cuadro sin comprimir (RGBA) en un archivo mapeado en memoria y avisa por gRPC. Antes Android lo
// comprimía en H.264 por software para scrcpy: gastaba un núcleo entero (245 % de CPU contra 120 %) y perdía calidad.
const http2 = require('node:http2');
const fs = require('node:fs');
const { num, bytes, parse } = require('./proto');

// gRPC: cada mensaje lleva delante un 0 (sin comprimir) y su largo en 4 bytes
function grpcFrame(msg) {
  const head = Buffer.alloc(5);
  head.writeUInt32BE(msg.length, 1);
  return Buffer.concat([head, msg]);
}
// si llegaron varios avisos juntos, solo importa el último: el cuadro anterior ya se pisó en el archivo
function grpcReader(onLast) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    let last = null;
    while (buf.length >= 5 && buf.length >= 5 + buf.readUInt32BE(1)) {
      const end = 5 + buf.readUInt32BE(1);
      last = buf.subarray(5, end);
      buf = buf.subarray(end);
    }
    if (last) onLast(last);
  };
}

// Pide los cuadros en RGBA por memoria compartida (ImageFormat: formato 1, medidas en 3 y 4, transporte MMAP en 6).
// Las medidas son obligatorias: sin ellas el emulador avisa los cuadros, pero no los escribe.
const imageRequest = ({ file, height }) => Buffer.concat([
  num(1, 1), num(3, height * 16 / 9), num(4, height),
  bytes(6, Buffer.concat([num(1, 1), bytes(2, `file:///${file.replace(/\\/g, '/')}`)])),
]);

// conn: { port, token, file, height }. Devuelve la función para cortar; onEnd avisa si se cortó sola.
let turn = 0;
function openImage({ port, token, file: base, height }, onFrame, onEnd) {
  // al cortar, el emulador borra su archivo unos milisegundos después: con dos nombres que se turnan no borra el de la conexión siguiente
  const file = `${base}.${turn ^= 1}`, width = height * 16 / 9, size = width * height * 4;
  fs.writeFileSync(file, Buffer.alloc(size));
  let fd = fs.openSync(file, 'r'), id = fs.fstatSync(fd, { bigint: true }).ino;
  // Cerca del primer cuadro el emulador borra el archivo y crea otro con el mismo nombre, donde sigue escribiendo:
  // hay que cambiarse a ese, o la imagen queda congelada.
  function follow() {
    const now = fs.statSync(file, { bigint: true, throwIfNoEntry: false })?.ino;
    if (!now || now === id) return;
    const old = fd;
    fd = fs.openSync(file, 'r');
    id = now;
    fs.closeSync(old);
  }
  const client = http2.connect(`http://127.0.0.1:${port}`);
  const pixels = new Uint8ClampedArray(size), image = new ImageData(pixels, width, height);
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    client.destroy();
    fs.closeSync(fd);
  };
  const end = (why) => { if (!stopped) { stop(); onEnd(why || 'Android dejó de enviar la imagen'); } };
  client.on('error', (e) => end(e.message)).on('close', () => end());
  const stream = client.request({
    ':method': 'POST', ':path': '/android.emulation.control.EmulatorController/streamScreenshot',
    'content-type': 'application/grpc', te: 'trailers', authorization: `Bearer ${token}`,
  });
  const status = (h) => { if (h['grpc-status'] > 0) end(h['grpc-message']); };
  stream.on('response', status).on('trailers', status).on('error', (e) => end(e.message)).on('close', () => end());
  stream.on('data', grpcReader((msg) => {
    const { 3: w, 4: h } = parse(parse(msg)[1] ?? Buffer.alloc(0));
    if (stopped || w !== width || h !== height) return; // sin medidas: la pantalla de Android está apagada
    try { follow(); } catch { return; } // justo lo estaba reemplazando: llega otro cuadro enseguida
    fs.readSync(fd, pixels, 0, size, 0);
    onFrame(image);
  }));
  stream.end(grpcFrame(imageRequest({ file, height })));
  return stop;
}

// H.264 hasta 1080p30 (nivel 4.1): lo reproducen todos los Chromecast, también los primeros. Los navegadores piden MP4
// (navegador.js).
const CAST_TYPE = 'video/x-matroska;codecs=avc1.640029,opus';

// Sonido que llega de Android en crudo (48 kHz, estéreo, 16 bits), convertido en una pista para grabar.
function audioTrack() {
  const ctx = new AudioContext({ sampleRate: 48000 });
  const out = ctx.createMediaStreamDestination();
  // Silencio de fondo: el grabador no entrega nada (tampoco la imagen) hasta tener sonido, y Android tarda en mandarlo
  // o puede no mandarlo nunca si falla su captura.
  const silence = new ConstantSourceNode(ctx, { offset: 0 });
  silence.connect(out);
  silence.start();
  let next = 0;
  return {
    tracks: out.stream.getAudioTracks(),
    push(pcm) {
      const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength), n = pcm.byteLength >> 2;
      if (!n) return;
      const buffer = ctx.createBuffer(2, n, 48000), left = buffer.getChannelData(0), right = buffer.getChannelData(1);
      for (let i = 0; i < n; i++) { left[i] = view.getInt16(4 * i, true) / 32768; right[i] = view.getInt16(4 * i + 2, true) / 32768; }
      const node = new AudioBufferSourceNode(ctx, { buffer });
      node.connect(out);
      // 60 ms de margen para que un paquete atrasado no deje un hueco
      if (next < ctx.currentTime) next = ctx.currentTime + 0.06;
      node.start(next);
      next += n / 48000;
    },
    close: () => ctx.close(),
  };
}

// Une todo con el proceso principal: mostrar u ocultar Android, y una grabación en vivo por cada aparato que mira.
function attachScreen(ipc, getCanvas) {
  let conn = null, stopImage = null, visible = false, last = null, audio = null, repaint = null;
  let waiting = []; // grabaciones que esperan el primer cuadro
  const recorders = new Map();

  function draw(image) {
    const canvas = getCanvas();
    if (canvas.width !== image.width || canvas.height !== image.height) { canvas.width = image.width; canvas.height = image.height; }
    canvas.getContext('2d', { alpha: false }).putImageData(image, 0, 0);
    last = image;
    const ready = waiting;
    waiting = [];
    ready.forEach((begin) => begin());
  }
  // la imagen se recibe mientras alguien mira, aquí o en otro aparato
  function sync() {
    const wanted = visible || recorders.size > 0;
    if (wanted && !stopImage && conn) stopImage = openImage(conn, draw, (why) => { stopImage = null; ipc.send('android:lost', why); });
    if (!wanted && stopImage) { stopImage(); stopImage = null; last = null; }
  }

  ipc.on('android:show', (_e, c) => { conn = c; visible = true; sync(); });
  ipc.on('android:hide', () => {
    visible = false;
    sync();
    if (!stopImage) { const canvas = getCanvas(); canvas.width = canvas.width; } // que la próxima app no parta con el último cuadro de esta
  });

  // options: lo que cambia del grabador para este aparato (el formato y cada cuánto va un cuadro completo; en la sala, también el bitrate)
  ipc.on('cast:viewer', (_e, id, c, options) => {
    conn = c;
    audio ??= audioTrack();
    const canvas = getCanvas();
    const rec = new MediaRecorder(new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...audio.tracks]),
      { mimeType: CAST_TYPE, videoBitsPerSecond: 8e6, audioBitsPerSecond: 160e3, ...options });
    let queue = Promise.resolve(); // en orden: cada trozo se lee por separado
    rec.ondataavailable = (e) => { queue = queue.then(async () => ipc.send('cast:chunk', id, new Uint8Array(await e.data.arrayBuffer()))); };
    recorders.set(id, rec);
    sync();
    // Parte con un cuadro a mano: en el MP4 la imagen y el sonido empiezan los dos de 0, y si el primero demorara quedarían corridos.
    const begin = () => {
      if (recorders.get(id) !== rec) return; // se fue antes de empezar
      // El segundo 0 de esta imagen, en la hora del PC: la sala calcula con eso cuánto va detrás cada uno. Se toma al
      // pedir la grabación y no en «start», que Chromium dispara recién con el primer trozo ya comprimido.
      const startedAt = Date.now();
      rec.start(100);
      ipc.send('cast:started', id, startedAt);
      draw(last);
    };
    if (last) begin();
    else waiting.push(begin);
    // con la pantalla quieta Android no manda cuadros y el otro aparato se quedaría cargando: se repite el último
    repaint ??= setInterval(() => last && draw(last), 100);
  });
  ipc.on('cast:viewer-left', (_e, id) => {
    const rec = recorders.get(id);
    if (!rec) return;
    recorders.delete(id);
    if (rec.state !== 'inactive') rec.stop();
    if (!recorders.size) {
      clearInterval(repaint);
      repaint = null;
      audio.close();
      audio = null;
    }
    sync();
  });
  ipc.on('cast:audio', (_e, pcm) => audio?.push(pcm));
}

module.exports = { grpcFrame, grpcReader, imageRequest, attachScreen };
