// Sala por tu propio internet: la IP pública de la casa y el puerto abierto en el router con UPnP, si el router deja.
// Sin UPnP (apagado o no lo tiene), el puerto se abre a mano en la configuración del router y la TV dice cuál.
const dgram = require('node:dgram');
const os = require('node:os');
const { execFile } = require('node:child_process');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const DESCRIPTION = 'Mi Smart TV';
const LEASE = 7200; // s: si la TV se cierra de golpe, el router lo cierra solo en 2 h

// La IP de la casa en internet, según un servicio que la devuelve tal cual: el router no siempre la dice.
async function publicIp() {
  const text = await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(6000) }).then((r) => r.text(), () => '');
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(text.trim())) throw new Error('No se pudo averiguar la IP pública de tu internet. Revisa la conexión.');
  return text.trim();
}

// El router de la casa, para las instrucciones de abrir el puerto a mano
const defaultGateway = () => new Promise((resolve) => execFile('powershell', ['-NoProfile', '-Command',
  '(Get-NetRoute -DestinationPrefix 0.0.0.0/0 | Sort-Object RouteMetric | Select-Object -First 1).NextHop'],
{ windowsHide: true }, (error, out) => resolve(error ? null : String(out).trim() || null)));

// ---- UPnP ----

const SEARCH = Buffer.from(['M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900', 'MAN: "ssdp:discover"', 'MX: 2',
  'ST: urn:schemas-upnp-org:device:InternetGatewayDevice:1', '', ''].join('\r\n'));
const locationOf = (msg) => String(msg).match(/^location:\s*(\S+)/im)?.[1] ?? null;

// Pregunta por el router en cada red del PC. Devuelve dónde está su descripción y la IP de este PC en esa red, o null.
async function findRouter(wait = 2500) {
  let found = null;
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i.family === 'IPv4' && !i.internal);
  const sockets = ips.map(({ address }) => {
    const s = dgram.createSocket('udp4');
    s.on('error', () => {}).on('message', (msg) => { if (!found && locationOf(msg)) found = { location: locationOf(msg), local: address }; });
    s.bind(0, address, () => {
      try { s.setMulticastInterface(address); s.send(SEARCH, 1900, '239.255.255.250'); } catch { /* red virtual sin multidifusión */ }
    });
    return s;
  });
  for (let waited = 0; !found && waited < wait; waited += 100) await sleep(100);
  for (const s of sockets) s.close();
  return found;
}

// En la descripción del router, el servicio que maneja la conexión a internet y la dirección donde se le habla
async function gateway(location) {
  const xml = await fetch(location, { signal: AbortSignal.timeout(4000) }).then((r) => r.text());
  const service = [...xml.matchAll(/<service>([\s\S]*?)<\/service>/g)].map((m) => m[1]).find((s) => /:WAN(IP|PPP)Connection:\d/.test(s));
  const tag = (text, name) => text?.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`))?.[1];
  if (!tag(service, 'controlURL')) return null;
  return { type: tag(service, 'serviceType'), control: new URL(tag(service, 'controlURL'), tag(xml, 'URLBase') || location).href };
}

async function soap({ type, control }, action, args = {}) {
  const params = Object.entries(args).map(([key, value]) => `<${key}>${value}</${key}>`).join('');
  const res = await fetch(control, {
    method: 'POST', signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${type}#${action}"` },
    body: '<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">'
      + `<s:Body><u:${action} xmlns:u="${type}">${params}</u:${action}></s:Body></s:Envelope>`,
  });
  const text = await res.text();
  if (res.ok) return text;
  const code = Number(text.match(/<errorCode>\s*(\d+)/)?.[1]);
  throw Object.assign(new Error(`El router no abrió el puerto (${text.match(/<errorDescription>\s*([^<]*)/)?.[1] ?? res.status}).`), { code });
}

// Abre el puerto TCP del router hacia este PC. null si el router no tiene UPnP; si lo tiene y se niega, lanza el motivo.
// Devuelve { external: la IP que el router cree tener en internet, close() }.
async function openPort(port, found = findRouter()) {
  const router = await found;
  const service = router && await gateway(router.location).catch(() => null);
  if (!service) return null;
  const mapping = { NewRemoteHost: '', NewExternalPort: port, NewProtocol: 'TCP' };
  let lease = LEASE;
  const add = () => soap(service, 'AddPortMapping', { ...mapping, NewInternalPort: port, NewInternalClient: router.local,
    NewEnabled: 1, NewPortMappingDescription: DESCRIPTION, NewLeaseDuration: lease });
  try {
    await add();
  } catch (error) {
    if (error.code === 725) { // este router solo deja abrirlo sin plazo
      lease = 0;
      await add();
    } else if (error.code === 718) { // ya estaba abierto: si es de una sala anterior de esta TV (con otra IP), se reemplaza
      const entry = await soap(service, 'GetSpecificPortMappingEntry', mapping).catch(() => '');
      if (!entry.includes(`<NewPortMappingDescription>${DESCRIPTION}<`)) throw new Error(`El puerto ${port} del router ya lo usa otro aparato de la casa.`);
      await soap(service, 'DeletePortMapping', mapping);
      await add();
    } else throw error;
  }
  const external = (await soap(service, 'GetExternalIPAddress').catch(() => '')).match(/<NewExternalIPAddress>\s*([\d.]+)/)?.[1] ?? null;
  const renew = lease && setInterval(() => add().catch(() => {}), lease * 500); // a la mitad del plazo
  return { external, close() { clearInterval(renew); return soap(service, 'DeletePortMapping', mapping).catch(() => {}); } };
}

module.exports = { publicIp, defaultGateway, locationOf, gateway, openPort };
