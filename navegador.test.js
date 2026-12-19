const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { loadPage, mp4Parts, hlsFeed, createViewers, VIDEO_DELAY } = require('./navegador');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// un MP4 en vivo como el del grabador: cabecera con una pista de sonido (1) y una de imagen (2), y trozos con las dos
const u32 = (...n) => { const b = Buffer.alloc(4 * n.length); n.forEach((v, i) => b.writeUInt32BE(v, 4 * i)); return b; };
const box = (type, ...content) => { const body = Buffer.concat(content); return Buffer.concat([u32(body.length + 8), Buffer.from(type), body]); };
const track = (id, kind, scale) => box('trak', box('tkhd', u32(0, 0, 0, id)), box('mdia', box('mdhd', u32(0x01000000, 0, 0, 0, 0, scale)), box('hdlr', u32(0, 0), Buffer.from(kind))));
const HEADER = Buffer.concat([box('ftyp', Buffer.from('iso5')), box('moov', track(1, 'soun', 48000), track(2, 'vide', 30000))]);
const run = (...ticks) => box('trun', u32(0x01000301, ticks.length, 0), ...ticks.map((t) => u32(t, 99))); // cada cuadro: duración y tamaño
const piece = (n) => Buffer.concat([
  box('moof', box('traf', box('tfhd', u32(0x20020, 1)), box('tfdt', u32(0, 48000 * n)), run(1024, 1024)), box('traf', box('tfhd', u32(0x20020, 2)), box('tfdt', u32(0x01000000, 0, 30000 * n)), run(15000, 14400))),
  box('mdat', Buffer.alloc(50, n))]);
// a qué hora parte cada pista de un trozo
const starts = (part) => { const at = (i) => part.indexOf('tfdt', i) + 4, a = at(0), v = at(a); return [part.readUInt32BE(a + 4), part.readUInt32BE(v + 8)]; };

test('el MP4 sale por partes enteras aunque llegue byte a byte, con lo que dura y la imagen calzada con el sonido', () => {
  for (const size of [1, 70, 1e6]) {
    const got = [], write = mp4Parts((part, seconds) => got.push([Buffer.from(part), seconds])), all = Buffer.concat([HEADER, piece(0), piece(1)]);
    for (let i = 0; i < all.length; i += size) write(all.subarray(i, i + size));
    assert.deepEqual(got.map(([, seconds]) => seconds), [0, 0.98, 0.98]);
    assert.deepEqual(got[0][0], HEADER);
    assert.deepEqual(got.slice(1).map(([part]) => starts(part)), [[0, 30000 * VIDEO_DELAY], [48000, 30000 + 30000 * VIDEO_DELAY]]); // solo se mueve la imagen
    assert.equal(got[2][0].length, piece(1).length);
  }
});

test('HLS: la lista espera tres trozos, guarda los últimos y cada uno se baja por su nombre', async () => {
  const feed = hlsFeed(() => {});
  const ask = async (name) => { const r = { writeHead(status, headers) { Object.assign(r, { status, type: headers['Content-Type'] }); return r; }, end(body) { r.body = body; } }; await feed.serve(r, name); return r; };
  try {
    feed.write(Buffer.concat([HEADER, piece(0), piece(1)]));
    const list = ask('tv.m3u8');
    assert.equal(await Promise.race([list, wait(30)]), undefined);
    feed.write(piece(2));
    const { status, type, body } = await list;
    assert.deepEqual([status, type], [200, 'application/vnd.apple.mpegurl']);
    assert.match(body, /^#EXTM3U\n[\s\S]*#EXT-X-MEDIA-SEQUENCE:0\n[\s\S]*#EXT-X-MAP:URI="inicio\.mp4"\n#EXTINF:0\.980,\n0\.m4s\n#EXTINF:0\.980,\n1\.m4s\n#EXTINF:0\.980,\n2\.m4s\n$/);
    assert.deepEqual((await ask('inicio.mp4')).body, HEADER);
    for (let n = 3; n < 12; n++) feed.write(piece(n));
    assert.match((await ask('tv.m3u8')).body, /SEQUENCE:4\n/);
    assert.equal(starts((await ask('11.m4s')).body)[0], 48000 * 11);
    for (const name of ['3.m4s', '12.m4s', 'm4s', '-1.m4s', 'otro']) assert.equal((await ask(name)).status, 404, name);
  } finally { feed.close(); }
});

test('en HLS no hay conexión abierta: quien deja de pedir se va solo, y cada nombre es una sola grabación', async () => {
  let gone = 0;
  hlsFeed(() => { gone++; }, 30);
  await wait(80);
  assert.equal(gone, 1);
  const come = [], left = [], viewers = createViewers({ onViewer: (id, options) => come.push([id, options.videoKeyFrameIntervalDuration]), onLeave: (id, n) => left.push([id, n]), piece: 250, limit: 1e6 });
  const res = () => ({ writeHead() { return this; }, end() {}, flushHeaders() {}, on() {} });
  assert.equal(viewers.serve(res(), 'abc/0.m4s'), undefined); // sin haber pedido la lista
  assert.equal(viewers.serve(res(), 'abc/tv.m3u8').id, 1);
  assert.equal(viewers.serve(res(), 'abc/tv.m3u8'), undefined);
  assert.equal(viewers.serve(res(), 'def.mp4').id, 2);
  for (const bad of ['', 'a b.mp4', '../x.mp4', 'abc.mkv', `${'x'.repeat(33)}.mp4`]) assert.equal(viewers.serve(res(), bad), undefined, bad);
  assert.deepEqual(come, [[1, 1000], [2, 250]]);
  viewers.close();
  assert.deepEqual(left, [[1, 1], [2, 0]]);
});

test('las páginas corren solo sus scripts y los entienden navegadores de 2018', () => {
  for (const file of ['tv.html', 'sala.html']) {
    let csp, html;
    loadPage(file)({ writeHead(_status, headers) { csp = headers['Content-Security-Policy']; return this; }, end(body) { html = body; } });
    const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.equal(scripts.length, 2, file);
    assert.match(scripts[0], /function livePlayer/); // el reproductor va adentro
    for (const code of scripts) {
      assert.ok(csp.includes(`'sha256-${createHash('sha256').update(code).digest('base64')}'`), file);
      const bare = code.replace(/\/\/.*$/gm, '');
      assert.equal(/\?\.(?!\d)|\?\?|\|\|=|&&=|\.at\(|\.flat|replaceChildren|replaceAll|fromEntries/.exec(bare)?.[0], undefined, file);
    }
  }
});
