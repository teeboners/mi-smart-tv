const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { locationOf, gateway, openPort } = require('./router');

// descripción real recortada: varios servicios, y el de la conexión con su dirección relativa y espacios
const DESCRIPTION = `<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><device><deviceList><device><deviceList><device><serviceList>
<service><serviceType>urn:schemas-upnp-org:service:WANCommonInterfaceConfig:1</serviceType><controlURL>/ctl/CmnIfCfg</controlURL></service>
<service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL> /ctl/IPConn </controlURL></service>
</serviceList></device></deviceList></device></deviceList></device></root>`;

// Un router de mentira: anota cada orden; answer(acción, n.º de vez) devuelve { fault } o { body } para cambiar su respuesta.
async function fakeRouter(answer = () => null, description = DESCRIPTION) {
  const calls = [], count = {};
  const server = http.createServer((req, res) => {
    if (req.url === '/desc.xml') return res.end(description);
    let body = '';
    req.on('data', (chunk) => { body += chunk; }).on('end', () => {
      const action = req.headers.soapaction.match(/#(\w+)"$/)[1];
      count[action] = (count[action] ?? 0) + 1;
      calls.push({ action, url: req.url, params: Object.fromEntries([...body.matchAll(/<(New\w+)>([^<]*)</g)].map((m) => [m[1], m[2]])) });
      const { fault, body: reply } = answer(action, count[action]) ?? {};
      if (fault) {
        res.writeHead(500);
        return res.end(`<s:Envelope><s:Body><s:Fault><detail><UPnPError><errorCode>${fault[0]}</errorCode><errorDescription>${fault[1]}</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>`);
      }
      res.end(reply ?? (action === 'GetExternalIPAddress' ? '<NewExternalIPAddress> 203.0.113.7 </NewExternalIPAddress>' : '<ok/>'));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const location = `http://127.0.0.1:${server.address().port}/desc.xml`;
  return { calls, location, found: { location, local: '192.168.1.20' }, close: () => server.close() };
}

test('lee dónde está la descripción del router en su respuesta UPnP', () => {
  assert.equal(locationOf('HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=120\r\nLocation: http://192.168.1.1:1900/igd.xml\r\nST: x\r\n\r\n'), 'http://192.168.1.1:1900/igd.xml');
  assert.equal(locationOf('HTTP/1.1 200 OK\r\nST: x\r\n\r\n'), null);
});

test('abre el puerto hacia este PC por 2 h, dice la IP del router y al cerrar lo vuelve a cerrar', async () => {
  const router = await fakeRouter();
  try {
    assert.deepEqual(await gateway(router.location), { type: 'urn:schemas-upnp-org:service:WANIPConnection:1', control: router.location.replace('desc.xml', 'ctl/IPConn') });
    const open = await openPort(8098, router.found);
    assert.equal(open.external, '203.0.113.7');
    assert.deepEqual(router.calls[0], { action: 'AddPortMapping', url: '/ctl/IPConn', params: {
      NewRemoteHost: '', NewExternalPort: '8098', NewProtocol: 'TCP', NewInternalPort: '8098', NewInternalClient: '192.168.1.20',
      NewEnabled: '1', NewPortMappingDescription: 'Mi Smart TV', NewLeaseDuration: '7200' } });
    await open.close();
    assert.deepEqual(router.calls.map((c) => c.action), ['AddPortMapping', 'GetExternalIPAddress', 'DeletePortMapping']);
    assert.deepEqual(router.calls[2].params, { NewRemoteHost: '', NewExternalPort: '8098', NewProtocol: 'TCP' });
  } finally { router.close(); }
});

test('si el router solo acepta puertos sin plazo, lo abre sin plazo', async () => {
  const router = await fakeRouter((action, n) => (action === 'AddPortMapping' && n === 1 ? { fault: [725, 'OnlyPermanentLeasesSupported'] } : null));
  try {
    const open = await openPort(8098, router.found);
    await open.close();
    assert.deepEqual(router.calls.filter((c) => c.action === 'AddPortMapping').map((c) => c.params.NewLeaseDuration), ['7200', '0']);
  } finally { router.close(); }
});

test('si el puerto ya está abierto por una sala anterior de esta TV lo reemplaza; si es de otro aparato no lo toca', async () => {
  const conflict = (owner) => (action, n) => (action === 'AddPortMapping' && n === 1 ? { fault: [718, 'ConflictInMappingEntry'] }
    : action === 'GetSpecificPortMappingEntry' ? { body: `<NewInternalClient>192.168.1.50</NewInternalClient><NewPortMappingDescription>${owner}</NewPortMappingDescription>` } : null);
  const ours = await fakeRouter(conflict('Mi Smart TV'));
  try {
    await (await openPort(8098, ours.found)).close();
    assert.deepEqual(ours.calls.map((c) => c.action), ['AddPortMapping', 'GetSpecificPortMappingEntry', 'DeletePortMapping', 'AddPortMapping', 'GetExternalIPAddress', 'DeletePortMapping']);
  } finally { ours.close(); }
  const other = await fakeRouter(conflict('Consola de juegos'));
  try {
    await assert.rejects(openPort(8098, other.found), /El puerto 8098 del router ya lo usa otro aparato de la casa\./);
    assert.ok(!other.calls.some((c) => c.action === 'DeletePortMapping'));
  } finally { other.close(); }
});

test('sin UPnP, o sin el servicio de la conexión, no hay nada que abrir', async () => {
  assert.equal(await openPort(8098, Promise.resolve(null)), null);
  const router = await fakeRouter(undefined, DESCRIPTION.replace(/WANIPConnection/g, 'Layer3Forwarding'));
  try { assert.equal(await openPort(8098, router.found), null); } finally { router.close(); }
});

test('un error del router se explica con lo que dijo', async () => {
  const router = await fakeRouter((action) => (action === 'AddPortMapping' ? { fault: [606, 'Action not authorized'] } : null));
  try { await assert.rejects(openPort(8098, router.found), /^Error: El router no abrió el puerto \(Action not authorized\)\.$/); } finally { router.close(); }
});
