const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mi-smart-tv-'));
process.env.LOCALAPPDATA = tmp; // las pruebas de instalación no tocan el Android de verdad
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { TAR, PARTS, fromCatalog, install, hardwareOptions, recommended, validHardware, setIni, emulatorArgs, emulatorEnv, parseRunning } = require('./componentes');

const PC = (gb, threads) => ({ ram: gb * 1024, threads });

test('lo recomendado deja al PC la mayor parte de su memoria y de su procesador', () => {
  assert.deepEqual(recommended(PC(64, 24)), { ram: 8192, cores: 6, gpu: 'host', height: 1080 });
  assert.deepEqual(recommended(PC(16, 8)), { ram: 4096, cores: 4, gpu: 'host', height: 1080 });
  assert.deepEqual(recommended(PC(4, 2)), { ram: 2048, cores: 2, gpu: 'host', height: 1080 });
  for (const pc of [PC(4, 2), PC(8, 4), PC(16, 8), PC(32, 16), PC(64, 24)]) {
    const options = hardwareOptions(pc), best = recommended(pc);
    for (const key of Object.keys(best)) assert.ok(options[key].includes(best[key]), `${key} ${best[key]}`);
    assert.ok(Math.max(...options.cores) <= 6);
  }
});

test('lo guardado se respeta y lo inválido vuelve a lo recomendado', () => {
  const pc = PC(16, 8);
  assert.deepEqual(validHardware({ ram: 6144, cores: 2, gpu: 'swiftshader', height: 720 }, pc), { ram: 6144, cores: 2, gpu: 'swiftshader', height: 720 });
  // de un PC más grande, o dañado
  assert.deepEqual(validHardware({ ram: 16384, cores: 64, gpu: '-evil', height: '720' }, pc), recommended(pc));
  assert.deepEqual(validHardware(null, pc), recommended(pc));
});

test('cambia la configuración de la TV virtual sin tocar el resto', () => {
  const before = 'hw.lcd.width=1920\r\nhwxlcd.width=1\r\nhw.ramSize = 2\r\nimage.sysdir.1=a\\b\\\r\n';
  const after = setIni(before, { 'hw.lcd.width': 1280, 'hw.ramSize': '$&', 'hw.nuevo': 'sí' });
  assert.equal(after, 'hw.lcd.width=1280\r\nhwxlcd.width=1\r\nhw.ramSize=$&\r\nimage.sysdir.1=a\\b\\\nhw.nuevo=sí\n');
});

test('Android enciende siempre en frío, con la imagen protegida por clave', () => {
  const hw = recommended(PC(16, 8)), args = emulatorArgs(hw);
  for (const flag of ['-no-snapshot', '-no-window', '-grpc-use-token']) assert.ok(args.includes(flag), flag);
  assert.deepEqual(['-memory', '-cores', '-gpu'].map((flag) => args[args.indexOf(flag) + 1]), ['4096', '4', 'host']);
  assert.ok(args.every((a) => typeof a === 'string'));
  assert.equal(emulatorEnv(hw).ANDROID_EMU_MEDIA_DECODER_CUDA, '1');
  assert.equal(emulatorEnv({ ...hw, gpu: 'swiftshader' }).ANDROID_EMU_MEDIA_DECODER_CUDA, process.env.ANDROID_EMU_MEDIA_DECODER_CUDA);
});

test('reconoce solo el emulador de la TV entre los que estén abiertos', () => {
  const text = (name) => `avd.id=${name}\r\navd.name=${name}\r\ngrpc.token=abc/+9=\r\ngrpc.port=8580\r\n`;
  assert.deepEqual(parseRunning(text('MiSmartTV')), { port: 8580, token: 'abc/+9=' });
  assert.equal(parseRunning(text('Pixel_10_Pro_XL')), null);
  assert.equal(parseRunning(''), null);
});

// ---- Instalar Android: con paquetes de mentira y sin salir a internet ----

const OWN = path.join(tmp, 'MiSmartTV', 'android');
const installed = () => fs.readFileSync(path.join(OWN, 'platform-tools', 'adb.exe'), 'utf8');
// deja en `folder` un paquete con la forma de los de Google y devuelve su ficha
function fakePart(folder, file, content) {
  const src = path.join(tmp, 'armar', 'platform-tools'), zip = path.join(folder, file);
  for (const dir of [src, folder]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(src, 'adb.exe'), content);
  execFileSync(TAR, ['-a', '-cf', zip, '-C', path.dirname(src), 'platform-tools']);
  const data = fs.readFileSync(zip), hash = (algorithm) => crypto.createHash(algorithm).update(data).digest('hex');
  return { zip, data, sha1: hash('sha1'), part: { ...PARTS[0], url: new URL(file, PARTS[0].url).href, size: data.length, sha256: hash('sha256') } };
}
// Google de mentira: sirve esos archivos, también por partes, y 404 para lo demás
function fakeGoogle(t, files) {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url, { headers } = {}) => {
    const data = files[path.basename(String(url))], from = Number(headers?.Range.match(/\d+/)[0] ?? 0);
    asked.push(`${path.basename(String(url))}${from ? ` desde ${from}` : ''}`);
    return data ? new Response(data.slice(from), { status: from ? 206 : 200 }) : new Response('', { status: 404 });
  });
  return asked;
}

test('los archivos de Google que vienen junto al instalador se usan sin internet y quedan donde estaban', async (t) => {
  const folder = path.join(tmp, 'Pendrive de Íñigo'), { zip, part } = fakePart(folder, 'herramientas.zip', 'del pendrive');
  fs.mkdirSync(path.dirname(OWN), { recursive: true });
  fs.writeFileSync(path.join(OWN, '..', 'licencia-aceptada.txt'), folder, 'utf16le'); // como FileWriteUTF16LE del instalador
  const asked = fakeGoogle(t, {});
  await install(() => {}, [part]);
  assert.equal(installed(), 'del pendrive');
  assert.deepEqual(asked, []);
  assert.ok(fs.existsSync(zip));
});

test('si el archivo junto al instalador está dañado, se baja de Google', async (t) => {
  const folder = path.join(tmp, 'Pendrive de Íñigo'), { part, data } = fakePart(path.join(tmp, 'google'), 'herramientas.zip', 'de Google');
  fs.writeFileSync(path.join(folder, 'herramientas.zip'), 'a medias');
  const asked = fakeGoogle(t, { 'herramientas.zip': data });
  await install(() => {}, [part]);
  assert.equal(installed(), 'de Google');
  assert.deepEqual(asked, ['herramientas.zip']);
  assert.equal(fs.readFileSync(path.join(folder, 'herramientas.zip'), 'utf8'), 'a medias');
});

test('una descarga cortada lo dice claro y después sigue desde donde quedó', async (t) => {
  const { part, data } = fakePart(path.join(tmp, 'google'), 'cortada.zip', 'completa');
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({ pull: (c) => c.error(new TypeError('terminated')) })), { times: 1 });
  await assert.rejects(install(() => {}, [part]), /Se cortó la conexión/);
  fs.writeFileSync(path.join(OWN, 'cortada.zip'), data.subarray(0, 100));
  const asked = fakeGoogle(t, { 'cortada.zip': data }), seen = [];
  await install(({ step, done }) => seen.push(`${step} ${done}`), [part]);
  assert.equal(installed(), 'completa');
  assert.deepEqual(asked, ['cortada.zip desde 100']);
  assert.deepEqual(seen, [`bajando ${data.length}`, `descomprimiendo ${data.length}`]);
  assert.ok(!fs.existsSync(path.join(OWN, 'cortada.zip')));
});

const CATALOG = (file, { data, sha1 }) => `<remotePackage path="platform-tools"><uses-license ref="android-sdk-preview-license"/><channelRef ref="channel-2"/>
    <archives><archive><complete><size>9</size><checksum type="sha1">be7a</checksum><url>beta-win.zip</url></complete><host-os>windows</host-os></archive></archives></remotePackage>
  <remotePackage path="platform-tools"><channelRef ref="channel-0"/><archives>
    <archive><complete><size>8</size><checksum type="sha1">11</checksum><url>tools-linux.zip</url></complete><host-os>linux</host-os></archive>
    <archive><complete><size>7</size><checksum type="sha1">22</checksum><url>tools-win-arm.zip</url></complete><host-os>windows</host-os><host-arch>aarch64</host-arch></archive>
    <archive><complete><size>${data.length}</size><checksum type="sha1">${sha1}</checksum><url>${file}</url></complete><host-os>windows</host-os></archive>
  </archives></remotePackage>`;

test('si Google retira una versión, se baja la estable vigente de su catálogo', async (t) => {
  const old = fakePart(path.join(tmp, 'google'), 'retirada.zip', 'vieja').part, now = fakePart(path.join(tmp, 'google'), 'vigente.zip', 'vigente');
  const asked = fakeGoogle(t, { 'vigente.zip': now.data, 'repository2-3.xml': Buffer.from(CATALOG('vigente.zip', now)) });
  await install(() => {}, [old]);
  assert.equal(installed(), 'vigente');
  assert.deepEqual(asked, ['retirada.zip', 'repository2-3.xml', 'vigente.zip']);
  assert.throws(() => fromCatalog('<html>', old), /ya no ofrece/);
});

test('el README y el instalador muestran los mismos enlaces directos que se descargan', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8'), readme = read('README.md'), license = read('build/licencia.txt');
  for (const { url, sha256 } of PARTS) {
    assert.ok(readme.includes(url) && readme.includes(sha256), `README: ${url}`);
    assert.ok(license.includes(url), `licencia: ${url}`);
  }
});
