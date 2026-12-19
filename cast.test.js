const test = require('node:test');
const assert = require('node:assert/strict');
const { castMessage, castReader, fixHeader, serveTv } = require('./cast');
const { parse } = require('./proto');

test('mensajes de Google Cast: ida y vuelta, aunque lleguen partidos o pegados', () => {
  const got = [];
  const read = castReader((from, data) => got.push([from, data]));
  const bytes = Buffer.concat([castMessage('receiver-0', 'receiver', { type: 'LAUNCH', appId: 'CC1AD845' }), castMessage('app-1', 'media', { título: 'ñ' })]);
  read(bytes.subarray(0, 7));
  read(bytes.subarray(7));
  assert.deepEqual(got, [['mi-smart-tv', { type: 'LAUNCH', appId: 'CC1AD845' }], ['mi-smart-tv', { título: 'ñ' }]]);
  const first = parse(bytes.subarray(4, 4 + bytes.readUInt32BE(0)));
  assert.deepEqual([first[1], String(first[3]), String(first[4]), first[5]], [0, 'receiver-0', 'urn:x-cast:com.google.cast.receiver', 0]);
});

// cabecera real del grabador de Electron 44: Segment, Info, Tracks (video H.264 y audio Opus) y el primer Cluster
const HEADER = Buffer.from('1853806701ffffffffffffff1549a966992ad7b1830f42404d80864368726f6d655741864368726f6d65'
  + '1654ae6b407faebed7810173c5877abfeed67385e0838101868f565f4d504547342f49534f2f415643e09bb0820780ba82043855b09055b1810155b9810155ba810155bb8101'
  + 'aebdd7810273c587406c1840192a6983810286' + '86415f4f50555363a2934f707573486561640102000080bb0000000000e18db584473b80009f8102626481201f43b67501ffffffffffffff', 'hex');

test('la cabecera del video en vivo declara los cuadros por segundo y el atraso del sonido, cada uno en su pista', () => {
  const fixed = fixHeader(HEADER);
  // lee las pistas de vuelta: { tipo: contiene… }
  const size = (b, at) => { const n = Math.clz32(b[at]) - 23; return [at + n, b.readUIntBE(at, n) - 2 ** (7 * n)]; };
  const [start, length] = size(fixed, fixed.indexOf('1654ae6b', 'hex') + 4);
  const tracks = [];
  for (let at = start; at < start + length;) { const [body, n] = size(fixed, at + 1); tracks.push(fixed.subarray(body, body + n)); at = body + n; }
  const [video, audio] = tracks;
  assert.equal(tracks.length, 2);
  assert.ok(video.includes('838101', 'hex') && video.includes('23e383', 'hex') && !video.includes('56aa', 'hex'));
  assert.ok(audio.includes('838102', 'hex') && audio.includes('56aa84', 'hex') && !audio.includes('23e383', 'hex'));
  assert.equal(fixed.subarray(start + length, start + length + 4).toString('hex'), '1f43b675'); // sigue el video, intacto
  assert.deepEqual(fixHeader(Buffer.from('otra cosa')), Buffer.from('otra cosa'));
});

test('desde el enlace se maneja la TV: solo con el código, en JSON y avisando lo que falla', async () => {
  const got = [];
  const tv = await serveTv({ onViewer() {}, onLeave() {}, remote: {
    input: (events) => got.push(events), apps: async () => ({ apps: [{ pkg: 'a.b' }], open: false }),
    async open(pkg) { if (pkg !== 'a.b') throw new Error('Paquete inválido'); got.push(pkg); },
  } });
  const post = (path, body, type = 'application/json') => fetch(`http://127.0.0.1${path}`, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body) });
  const key = [{ t: 'key', code: 4 }];
  try {
    assert.equal((await post(`${tv.path}/mando`, key)).status, 204);
    assert.equal((await post(`${tv.path}/abrir`, { pkg: 'a.b' })).status, 204);
    assert.deepEqual(got, [key, 'a.b']);
    assert.deepEqual(await (await fetch(`http://127.0.0.1${tv.path}/apps`)).json(), { apps: [{ pkg: 'a.b' }], open: false });
    const failed = await post(`${tv.path}/abrir`, { pkg: 'x' });
    assert.deepEqual([failed.status, await failed.json()], [400, { error: 'Paquete inválido' }]);
    assert.equal((await post(`${tv.path}/mando`, { t: 'key' })).status, 400); // va en una lista
    assert.equal((await post(`${tv.path}/mando`, key, 'text/plain')).status, 400); // lo que podría mandar otra página sin permiso
    for (const path of [tv.path.replace(/\w+$/, 'otro12/mando'), `${tv.path}x/mando`, `${tv.path}/otra`]) assert.equal((await post(path, key)).status, 404, path);
    assert.equal(got.length, 2);
  } finally { tv.close(); }
});

test('el video solo se entrega con el código del enlace, y avisa quién llega y quién se va', async () => {
  const events = [];
  const tv = await serveTv({ onViewer: (id) => events.push(`llega ${id}`), onLeave: (id, left) => events.push(`se va ${id}, quedan ${left}`) });
  const base = `http://127.0.0.1${tv.path.match(/^:\d+/)[0]}`;
  try {
    for (const url of ['/', '//', '/tv', '/otro1/tv', `${tv.path.replace(/^:\d+/, '')}/otra`]) assert.equal((await fetch(base + url)).status, 404, url);
    assert.match(await (await fetch(`http://127.0.0.1${tv.path}`)).text(), /Ver Mi Smart TV/);
    assert.deepEqual(events, []);
    const abort = new AbortController();
    const pending = fetch(`http://127.0.0.1${tv.path}/tv`, { signal: abort.signal });
    while (!events.length) await new Promise((r) => setTimeout(r, 5));
    tv.write(1, HEADER); // la cabecera sola no alcanza: se espera a tener más
    tv.write(1, Buffer.alloc(2000, 7));
    tv.write(99, Buffer.from('a nadie'));
    const res = await pending;
    assert.equal(res.headers.get('content-type'), 'video/x-matroska');
    const { value } = await res.body.getReader().read();
    assert.ok(Buffer.from(value).includes('23e383', 'hex'));
    abort.abort();
    while (events.length < 2) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(events, ['llega 1', 'se va 1, quedan 0']);
  } finally { tv.close(); }
});
