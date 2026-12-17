const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { openTunnel } = require('./tunel');

// Un cloudflared de mentira que escribe lo mismo que el de verdad (en stderr, por trozos) y después hace `then`.
function fake(chunks, then = 'setInterval(() => {}, 1000)') {
  const script = `const c = ${JSON.stringify(chunks)}; let i = 0;
    const next = () => { if (i < c.length) { process.stderr.write(c[i++]); setTimeout(next, 20); } else { ${then} } }; next();`;
  return () => spawn(process.execPath, ['-e', script]);
}
const BANNER = [
  '2026-12-17T20:00:00Z INF Requesting new quick Tunnel on trycloudflare.com...\n',
  '2026-12-17T20:00:01Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |\n',
  '2026-12-17T20:00:01Z INF |  https://lazy-tig', 'er-example-words.trycloudflare.com                                       |\n',
  '2026-12-17T20:00:02Z INF Registered tunnel connection connIndex=0 connection=0a1b event=0 ip=198.41.192.7 location=scl01 protocol=quic\n',
];

test('el enlace se entrega cuando ya recibe visitas, aunque las líneas lleguen partidas; cerrarlo no avisa de un corte', async () => {
  const ends = [];
  const link = await openTunnel(8099, (why) => ends.push(why), fake(BANNER));
  assert.equal(link.url, 'https://lazy-tiger-example-words.trycloudflare.com');
  link.close();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(ends, []);
});

test('si cloudflared se cierra antes de abrir, explica el último error que escribió', async () => {
  const failed = fake([BANNER[0], '2026-12-17T20:00:01Z ERR Error unmarshaling QuickTunnel response: status_code="429 Too Many Requests"\n'], 'process.exit(1)');
  await assert.rejects(openTunnel(8099, () => {}, failed), /^Error: No se pudo crear el enlace público: Error unmarshaling QuickTunnel response: status_code="429 Too Many Requests"$/);
});

test('si el enlace se corta solo después de abierto, avisa', async () => {
  let ended;
  const gone = new Promise((resolve) => { ended = resolve; });
  await openTunnel(8099, ended, fake([...BANNER, '2026-12-17T20:00:09Z ERR failed to serve tunnel connection error="no internet"\n'], 'process.exit(1)'));
  assert.match(await gone, /failed to serve tunnel connection/);
});
