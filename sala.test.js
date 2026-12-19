const test = require('node:test');
const assert = require('node:assert/strict');
const { clean, serveRoom } = require('./sala');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// una sala de prueba y lo que haría un navegador con ella
async function openRoom(options) {
  const events = [], viewers = [], left = [];
  const room = await serveRoom({ max: 2, grace: 50, onViewer: (id) => viewers.push(id), onLeave: (id) => left.push(id), onEvent: (e) => events.push(e), ...options });
  const base = `http://127.0.0.1:${room.port}/${room.code}`;
  const call = (path, { body, cookie, ip, signal } = {}) => fetch(base + path, {
    method: body ? 'POST' : 'GET', signal, body: body && JSON.stringify(body),
    headers: { ...(body && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }), ...(ip && { 'CF-Connecting-IP': ip }) },
  });
  const join = async (nombre, clave, ip) => {
    const res = await call('/entrar', { body: { nombre, clave }, ip });
    return { status: res.status, data: await res.json(), setCookie: res.headers.get('set-cookie'), cookie: res.headers.get('set-cookie')?.split(';')[0] };
  };
  return { room, base, call, join, events, viewers, left };
}

// lee de a un evento del chat (Server-Sent Events)
function listen(res) {
  const reader = res.body.getReader(), decoder = new TextDecoder();
  let buffer = '';
  return async function next() {
    for (;;) {
      const at = buffer.indexOf('\n\n');
      if (at >= 0) {
        const line = buffer.slice(0, at).split('\n').find((l) => l.startsWith('data: '));
        buffer = buffer.slice(at + 2);
        if (line) return JSON.parse(line.slice(6));
        continue;
      }
      const { value, done } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
    }
  };
}

test('el texto del chat y los nombres llegan limpios: sin caracteres de control ni texto dado vuelta', () => {
  assert.equal(clean('  hola\n\tmundo  ', 50), 'hola mundo');
  assert.equal(clean('a\u202eb\u0000c', 50), 'a b c');
  assert.equal(clean('👨‍👩‍👧 ñandú', 50), '👨‍👩‍👧 ñandú'); // los emojis compuestos siguen enteros
  assert.equal(clean('<b>x</b>', 50), '<b>x</b>'); // tal cual: la página lo muestra como texto
  for (const bad of ['', '   ', 'x'.repeat(51), 7, null, {}]) assert.equal(clean(bad, 50), null);
});

test('solo se entra con el código, un nombre y la contraseña, y hasta llenar la sala', async () => {
  const { room, base, call, join } = await openRoom({ max: 1, password: 'secreto' });
  try {
    const root = base.replace(/\/\w+$/, '');
    for (const url of [`${root}/`, `${root}/otra`, `${base}x`, `${base}/`, `${base}/chat/x`]) assert.equal((await fetch(url)).status, 404, url);
    const page = await call('');
    assert.match(page.headers.get('content-security-policy'), /script-src 'sha256-[\w+/]+=*'/);
    assert.match(await page.text(), /Resincronizar/);
    assert.deepEqual(await (await call('/info')).json(), { clave: true, max: 1, gente: 0, yo: null });

    assert.equal((await join('', 'secreto')).status, 400);
    assert.equal((await join('anfitrión', 'secreto')).status, 400);
    assert.deepEqual(await join('Ana', 'mala').then((r) => [r.status, r.data.error]), [403, 'Contraseña incorrecta.']);
    const ana = await join('Ana', 'secreto');
    assert.equal(ana.status, 200);
    assert.match(ana.setCookie, new RegExp(`^sala=[\\w-]{32}; Path=/${room.code}; HttpOnly; SameSite=Strict$`)); // por http: sin «Secure»
    assert.deepEqual(await join('Luis', 'secreto').then((r) => [r.status, r.data.error]), [403, 'La sala está llena.']);
    // recargar la página no le quita el lugar ni la hace pasar de nuevo por la puerta
    const again = await call('/entrar', { body: { nombre: 'Otro' }, cookie: ana.cookie });
    assert.deepEqual([again.status, await again.json()], [200, { nombre: 'Ana' }]);
    assert.equal((await (await call('/info', { cookie: ana.cookie })).json()).yo, 'Ana');

    for (const path of ['/chat', '/tv', '/tv/abc.mp4', '/tv/abc/tv.m3u8']) assert.equal((await call(path)).status, 401, path);
    for (const path of ['/tv', '/tv/', '/tv/abc.mkv']) assert.equal((await call(path, { cookie: ana.cookie })).status, 404, path);
    assert.equal((await call('/chat', { body: { texto: 'hola' } })).status, 401);
    // solo JSON: un formulario de otra página no puede mandar mensajes
    const form = await fetch(`${base}/chat`, { method: 'POST', headers: { Cookie: ana.cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'texto=hola' });
    assert.equal(form.status, 400);
    await assert.rejects(call('/entrar', { body: { nombre: 'x'.repeat(5000) } })); // un pedido gigante se corta sin leerlo entero
  } finally { room.close(); }
});

test('cinco contraseñas malas seguidas hacen esperar un minuto a esa conexión, no a las demás', async () => {
  const { room, join } = await openRoom({ password: 'secreto', proxied: true });
  try {
    for (let i = 0; i < 5; i++) assert.equal((await join('Ana', `mala${i}`, '203.0.113.7')).status, 403);
    assert.equal((await join('Ana', 'secreto', '203.0.113.7')).status, 429);
    const luis = await join('Luis', 'secreto', '198.51.100.2');
    assert.equal(luis.status, 200);
    assert.match(luis.setCookie, /; HttpOnly; SameSite=Strict; Secure$/); // por el túnel la sala va con https
  } finally { room.close(); }
});

test('sin túnel, inventar el encabezado de Cloudflare no sirve para seguir probando contraseñas', async () => {
  const { room, join } = await openRoom({ password: 'secreto' });
  try {
    for (let i = 0; i < 5; i++) assert.equal((await join('Ana', `mala${i}`, `203.0.113.${i}`)).status, 403);
    assert.equal((await join('Ana', 'secreto', '198.51.100.2')).status, 429); // cuenta la conexión de verdad
  } finally { room.close(); }
});

test('si otro programa usa el puerto fijo de la sala, lo dice', async () => {
  const first = await serveRoom({ max: 1, onViewer() {}, onLeave() {} });
  try {
    await assert.rejects(serveRoom({ max: 1, onViewer() {}, onLeave() {}, port: first.port }),
      new RegExp(`^Error: Otro programa está usando el puerto ${first.port}: ciérralo y vuelve a abrir la sala\\.$`));
  } finally { first.close(); }
});

test('el chat llega a todos y al anfitrión, y quien entra después ve lo anterior', async () => {
  const { room, call, join, events } = await openRoom({ max: 3 });
  try {
    const ana = await join('Ana');
    const anaChat = listen(await call('/chat', { cookie: ana.cookie }));
    const hello = await anaChat();
    assert.deepEqual([hello.tipo, hello.yo, hello.gente, hello.max, hello.inicio], ['hola', 'Ana', ['Ana'], 3, null]);
    assert.deepEqual(hello.mensajes.map((m) => m.texto), ['Ana entró']);

    assert.equal((await call('/chat', { body: { texto: '  hola <b>todos</b> ' }, cookie: ana.cookie })).status, 204);
    const said = await anaChat();
    assert.deepEqual([said.tipo, said.de, said.texto, said.anfitrion], ['mensaje', 'Ana', 'hola <b>todos</b>', undefined]);
    assert.equal((await call('/chat', { body: { texto: 'otra' }, cookie: ana.cookie })).status, 429); // más despacio
    await wait(450);
    assert.equal((await call('/chat', { body: { texto: 'x'.repeat(501) }, cookie: ana.cookie })).status, 400);
    room.say('bienvenidos');
    assert.deepEqual(await anaChat().then((m) => [m.de, m.texto, m.anfitrion]), ['Anfitrión', 'bienvenidos', true]);

    const luis = await join('Luis');
    assert.deepEqual(await anaChat().then((m) => [m.texto, m.sistema]), ['Luis entró', true]);
    assert.deepEqual((await anaChat()).gente, ['Ana', 'Luis']);
    const luisHello = await listen(await call('/chat', { cookie: luis.cookie }))();
    assert.deepEqual(luisHello.mensajes.map((m) => m.texto), ['Ana entró', 'hola <b>todos</b>', 'bienvenidos', 'Luis entró']);
    // en la TV se ve lo mismo
    assert.deepEqual(events.filter((e) => e.tipo === 'mensaje').map((e) => e.texto), ['Ana entró', 'hola <b>todos</b>', 'bienvenidos', 'Luis entró']);
  } finally { room.close(); }
});

test('cada persona ve una sola imagen: la nueva reemplaza a la anterior y su hora de inicio llega a su chat', async () => {
  const { room, call, join, viewers, left } = await openRoom();
  try {
    const ana = await join('Ana');
    const anaChat = listen(await call('/chat', { cookie: ana.cookie }));
    await anaChat();
    const first = await call('/tv/abc.mp4', { cookie: ana.cookie });
    assert.equal(first.headers.get('content-type'), 'video/mp4');
    assert.deepEqual(viewers, [1]);
    const part = Buffer.concat([Buffer.from('000007d0', 'hex'), Buffer.from('mdat'), Buffer.alloc(1992, 7)]);
    room.write(1, part.subarray(0, 900)); // a medias no se manda
    room.write(1, part.subarray(900));
    room.write(99, Buffer.from('a nadie'));
    const firstReader = first.body.getReader();
    assert.equal((await firstReader.read()).value.length, 2000);
    room.started(1, 1797400000123);
    // la imagen va 90 ms atrasada para calzar con el sonido: su segundo 0 es de antes
    assert.deepEqual(await anaChat(), { tipo: 'inicio', t: 1797400000033, n: 'abc' });

    await call('/tv/def.mp4', { cookie: ana.cookie }); // «Resincronizar»
    await assert.rejects(async () => { while (!(await firstReader.read()).done); }); // la anterior se cortó
    while (!left.length) await wait(5);
    assert.deepEqual([viewers, left], [[1, 2], [1]]);
    room.started(1, 5); // la hora de la imagen vieja ya no cuenta
    room.started(2, 1797400009999);
    assert.deepEqual(await anaChat(), { tipo: 'inicio', t: 1797400009909, n: 'def' });
  } finally { room.close(); }
});

test('quien cierra la página sale al rato y libera su lugar; al cerrar la sala, todos se enteran', async () => {
  const { room, call, join, events } = await openRoom({ max: 1 });
  try {
    const ana = await join('Ana');
    const abort = new AbortController();
    const anaChat = listen(await call('/chat', { cookie: ana.cookie, signal: abort.signal }));
    await anaChat();
    abort.abort();
    while (!events.some((e) => e.texto === 'Ana salió')) await wait(10);
    assert.deepEqual(events.at(-1), { tipo: 'gente', gente: [], max: 1 });
    assert.equal((await call('/chat', { cookie: ana.cookie })).status, 401);

    const luis = await join('Luis'); // el lugar quedó libre
    assert.equal(luis.status, 200);
    const luisChat = listen(await call('/chat', { cookie: luis.cookie }));
    await luisChat();
    room.close();
    assert.deepEqual(await luisChat(), { tipo: 'cerrada' });
    assert.equal(await luisChat(), null);
  } finally { room.close(); }
});
