// Lo que comparten las dos páginas que abre un navegador para ver la TV: la del enlace (cast.js) y la de la sala (sala.js).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// ---- Páginas y pedidos ----

const BASE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

// La página con el reproductor adentro. Solo corren sus scripts tal cual son: un texto con HTML adentro no podría
// ejecutar nada. El navegador saca la firma con los saltos de línea como \n, aunque el archivo los tenga como \r\n.
function loadPage(file) {
  const read = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8').replace(/\r\n?/g, '\n');
  const html = read(file).replace('<script src="reproductor.js"></script>', () => `<script>\n${read('reproductor.js')}</script>`);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(([, code]) => `'sha256-${crypto.createHash('sha256').update(code).digest('base64')}'`);
  const headers = { ...BASE, 'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; script-src ${scripts.join(' ')}; style-src 'unsafe-inline'; connect-src 'self'; `
      + "media-src 'self' blob:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" };
  return (res) => res.writeHead(200, headers).end(html);
}

function send(res, status, data) {
  res.writeHead(status, { ...BASE, ...(data && { 'Content-Type': 'application/json' }) });
  res.end(data && JSON.stringify(data));
}
// solo JSON: un formulario de otra página no puede mandarlo sin que el navegador pregunte antes
function readJson(req, max = 4096) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return reject(new Error('Pedido inválido.'));
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > max) { reject(new Error('Pedido demasiado largo.')); req.destroy(); } else chunks.push(chunk);
    });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks)) ?? {}); } catch { reject(new Error('Pedido inválido.')); } });
    req.on('error', reject);
  });
}

// ---- Video en MP4 ----

// H.264 y AAC en MP4 es lo único que reproducen todos los navegadores: Safari no lee el Matroska del Chromecast. El
// grabador entrega el MP4 en trozos que parten con un cuadro completo, y cada trozo recién cuando termina: lo que duran
// (ms) es lo que más atrasa la imagen.
const recording = (ms) => ({ mimeType: 'video/mp4;codecs=avc1.640029,mp4a.40.2', videoKeyFrameIntervalDuration: ms });

// El sonido demora en salir de Android, y en el MP4 las dos pistas parten de 0: se atrasa la imagen para que calcen.
// (En Matroska son 120 ms; medido con los dos formatos a la vez, en MP4 el sonido sale 30 ms antes.)
const VIDEO_DELAY = 0.09;

// cajas MP4 completas entre at y end: 4 bytes de largo, 4 de tipo y el contenido
function* boxes(buf, at = 0, end = buf.length) {
  while (at + 8 <= end) {
    const next = at + buf.readUInt32BE(at);
    if (next < at + 8 || next > end) return;
    yield { type: buf.toString('latin1', at + 4, at + 8), body: at + 8, end: next };
    at = next;
  }
}
const inside = (buf, parent, type) => [...boxes(buf, parent.body, parent.end)].filter((box) => box.type === type);

// Junta lo que manda el grabador y lo entrega por partes enteras: primero la cabecera (seconds = 0) y después cada trozo,
// con lo que dura y la imagen ya calzada con el sonido.
function mp4Parts(onPart) {
  let pending = Buffer.alloc(0), video = null;
  function header(part, moov) {
    const field = (box) => part.readUInt32BE(box.body + (part[box.body] ? 20 : 12)); // después de dos fechas, de 8 o 4 bytes
    for (const trak of inside(part, moov, 'trak')) {
      const [tkhd] = inside(part, trak, 'tkhd'), [mdia] = inside(part, trak, 'mdia');
      const [mdhd] = inside(part, mdia, 'mdhd'), [hdlr] = inside(part, mdia, 'hdlr');
      if (part.toString('latin1', hdlr.body + 8, hdlr.body + 12) === 'vide') video = { id: field(tkhd), timescale: field(mdhd) };
    }
  }
  function fragment(part, moof) {
    for (const traf of inside(part, moof, 'traf')) {
      const [tfhd] = inside(part, traf, 'tfhd'), [tfdt] = inside(part, traf, 'tfdt');
      if (part.readUInt32BE(tfhd.body + 4) !== video?.id) continue;
      const at = tfdt.body + 4, delay = Math.round(VIDEO_DELAY * video.timescale);
      if (part[tfdt.body]) part.writeBigUInt64BE(part.readBigUInt64BE(at) + BigInt(delay), at);
      else part.writeUInt32BE(part.readUInt32BE(at) + delay, at);
      // cada cuadro trae su duración y su tamaño, después de la posición de los datos y las marcas del primero
      let ticks = 0;
      for (const { body, end } of inside(part, traf, 'trun')) for (let i = end - 8 * part.readUInt32BE(body + 4); i < end; i += 8) ticks += part.readUInt32BE(i);
      return ticks / video.timescale;
    }
    return 0;
  }
  return (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    let start = 0, moof = null;
    for (const box of boxes(pending)) {
      if (box.type === 'moof') moof = box;
      if (box.type === 'moov') header(pending, box);
      if (box.type !== 'moov' && box.type !== 'mdat') continue;
      const seconds = moof ? fragment(pending, moof) : 0;
      onPart(pending.subarray(start, box.end), seconds);
      start = box.end;
      moof = null;
    }
    pending = pending.subarray(start);
  };
}

// HLS, para los iPhone con iOS 17.0 o menos: no leen otra cosa en vivo. El teléfono pide una y otra vez la lista de los
// últimos trozos y baja los nuevos; como no deja una conexión abierta, se fue cuando pasa un rato sin pedir nada.
const HLS_KEEP = 8;
function hlsFeed(onGone, idle = 12000) {
  const parts = new Map(); // número → { part, seconds }, con trozos de un segundo
  let header = null, next = 0, timer = null, ready = null;
  const started = new Promise((resolve) => { ready = resolve; });
  const alive = () => { clearTimeout(timer); timer = setTimeout(onGone, idle); };
  alive();
  return {
    write: mp4Parts((part, seconds) => {
      if (!seconds) { header = part; return; }
      parts.set(next++, { part, seconds });
      parts.delete(next - 1 - HLS_KEEP);
      if (next === 3) ready(); // con menos de tres trozos, Safari no parte
    }),
    async serve(res, name) {
      alive();
      if (name === 'tv.m3u8') {
        await started;
        if (!parts.size) return send(res, 404); // se cerró antes de empezar
        const list = ['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:2', `#EXT-X-MEDIA-SEQUENCE:${[...parts.keys()][0]}`,
          '#EXT-X-INDEPENDENT-SEGMENTS', '#EXT-X-MAP:URI="inicio.mp4"', ...[...parts].flatMap(([n, p]) => [`#EXTINF:${p.seconds.toFixed(3)},`, `${n}.m4s`]), ''];
        res.writeHead(200, { ...BASE, 'Content-Type': 'application/vnd.apple.mpegurl' });
        return res.end(list.join('\n'));
      }
      const data = name === 'inicio.mp4' ? header : parts.get(Number(name.match(/^(\d+)\.m4s$/)?.[1]))?.part;
      if (!data) return send(res, 404);
      res.writeHead(200, { ...BASE, 'Content-Type': 'video/mp4', 'Content-Length': data.length });
      res.end(data);
    },
    close() { clearTimeout(timer); ready(); },
  };
}

// Los que miran una transmisión, cada uno con su número y su propia grabación, así parte al día. onViewer(id, options) pide
// grabar para ese número, con lo que cambia del grabador; onLeave(id, left) avisa que se fue y cuántos quedan.
// piece: cuánto dura cada trozo (ms). Al que se quedó pegado se le corta en vez de juntar video en memoria sin límite
// (limit, en bytes): la página pide otra imagen, ya al día.
function createViewers({ onViewer, onLeave, piece, limit }) {
  const viewers = new Map(), feeds = new Map(); // número → { write, end }, y en HLS también nombre → sus trozos
  let next = 1;
  function add(write, end, options) {
    const id = next++;
    viewers.set(id, { write, end });
    onViewer(id, options);
    return id;
  }
  const leave = (id) => { if (viewers.delete(id)) onLeave(id, viewers.size); };
  function stream(res, headers, write, options, max = limit) {
    res.writeHead(200, { ...BASE, ...headers });
    res.flushHeaders(); // sin esperar el primer trozo: el navegador y Cloudflare saben enseguida que el video va a llegar
    const id = add((chunk) => { write(chunk); if (res.writableLength > max) res.destroy(); }, () => res.end(), options);
    res.on('close', () => leave(id));
    return { id, stop: () => res.destroy() };
  }
  return {
    stream,
    write: (id, chunk) => viewers.get(id)?.write(chunk),
    // Lo que pide reproductor.js: «n.mp4» (una conexión abierta) o, en HLS, «n/archivo». n lo elige la página, y es uno por
    // cada vez que empieza a mirar. Devuelve { id, stop } si recién llega.
    serve(res, name) {
      const [, n, file] = name.match(/^(\w{1,32})(?:\.mp4|\/([\w.]+))$/) ?? [];
      if (!n) return void send(res, 404);
      if (!file) return stream(res, { 'Content-Type': 'video/mp4' }, mp4Parts((part) => res.write(part)), recording(piece));
      let feed = feeds.get(n);
      if (feed) return void feed.serve(res, file);
      if (file !== 'tv.m3u8') return void send(res, 404);
      const stop = () => { feeds.delete(n); feed.close(); leave(id); };
      feed = hlsFeed(stop);
      feeds.set(n, feed);
      const id = add(feed.write, feed.close, recording(1000));
      feed.serve(res, file);
      return { id, stop };
    },
    // el video termina bien, no cortado: así la página sabe que la TV dejó de transmitir y no que falló la red
    close() { for (const [id, { end }] of [...viewers]) { end(); leave(id); } },
  };
}

module.exports = { BASE, loadPage, send, readJson, VIDEO_DELAY, mp4Parts, hlsFeed, createViewers };
