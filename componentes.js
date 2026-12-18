// Lo que la TV necesita de Android: lo busca en el PC o lo baja de Google, y prepara la TV virtual con el hardware elegido.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');

const run = promisify(execFile);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- Componentes ----

// Enlaces directos de Google a las versiones exactas con las que se probó. Su licencia no permite repartirlas dentro del
// instalador: cada PC las baja al instalar, después de que el usuario acepta esa licencia.
const GOOGLE = 'https://dl.google.com/android/repository/';
const PARTS = [
  { name: 'Herramientas de Android', dir: 'platform-tools', check: 'adb.exe', url: `${GOOGLE}platform-tools_r37.0.1-win.zip`,
    size: 8044989, sha256: '45f4d63113e895ebde0c90f194099a4676b6ac653bd28d54314a9e022bbc1a99' },
  { name: 'Emulador de Android', dir: 'emulator', check: 'emulator.exe', url: `${GOOGLE}emulator-windows_x64-16428233.zip`,
    size: 455342868, sha256: '3b524b6e0f1f5506d3d81af62ec9ce15b2a6f80f467e99574e167514ca181401' },
  // de 64 bits con páginas de 4 KB: la imagen de 16 KB no carga librerías nativas de apps viejas
  { name: 'Android TV 16', dir: 'system-images/android-36/android-tv/x86_64', check: 'system.img', url: `${GOOGLE}sys-img/android-tv/x86_64-36_r04.zip`,
    size: 990109855, sha256: '4572051a587a35ceb5c72f8bc6b008ef80141a7b4dfbbf4907c886f8b507e097' },
];
const DISK_NEEDED = 16e9; // lo bajado, descomprimido, y lugar para las apps

const OWN_SDK = path.join(process.env.LOCALAPPDATA, 'MiSmartTV', 'android');
const has = (sdk, part) => fs.existsSync(path.join(sdk, part.dir, part.check));
// primero lo propio; si el PC ya tiene el SDK de Android completo, se usa ese y no se baja nada
const SDK = [OWN_SDK, process.env.ANDROID_HOME, path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk')]
  .find((dir) => dir && PARTS.every((part) => has(dir, part))) ?? OWN_SDK;
const ADB = path.join(SDK, 'platform-tools', 'adb.exe');
const EMULATOR = path.join(SDK, 'emulator', 'emulator.exe');
const TAR = path.join(process.env.SystemRoot, 'System32', 'tar.exe'); // el tar de Windows abre zips; el de Git no

const missingParts = () => PARTS.filter((part) => !has(SDK, part));

// Existe cuando el usuario ya aceptó la licencia de Google. El instalador anota dentro en qué carpeta estaba, porque los
// archivos de Google pueden venir ahí mismo; si se aceptó en la TV, queda vacío.
const ACCEPTED = path.join(OWN_SDK, '..', 'licencia-aceptada.txt');
const licenseAccepted = () => fs.existsSync(ACCEPTED);

async function hashOf(file, algorithm) {
  const hash = crypto.createHash(algorithm);
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

// El archivo de Google que venga junto al instalador, o null. Con él no hace falta internet.
async function besideInstaller({ url, sha256 }) {
  const folder = fs.readFileSync(ACCEPTED, 'utf16le'), zip = path.join(folder, path.basename(url));
  return folder && fs.existsSync(zip) && await hashOf(zip, 'sha256') === sha256 ? zip : null;
}

const noInternet = () => { throw new Error('Se cortó la conexión con los servidores de Google. Revisa internet y vuelve a intentarlo: sigue desde donde quedó.'); };

// Google conserva casi todas sus versiones viejas, pero no lo promete. Si retira una de estas, se usa la vigente según su
// catálogo, el mismo que consulta Android Studio.
async function currentVersion(part) {
  const res = await fetch(new URL(part.dir.startsWith('system-images') ? 'sys-img2-3.xml' : 'repository2-3.xml', part.url)).catch(noInternet);
  return fromCatalog(await res.text(), part);
}
function fromCatalog(xml, part) {
  const id = `path="${part.dir.replaceAll('/', ';')}"`;
  const stable = xml.split('<remotePackage ').find((p) => p.startsWith(id) && p.includes('ref="channel-0"'));
  const archive = stable?.split('<archive>').slice(1).find((a) => !/<host-os>(?!windows)|aarch64/.test(a));
  const [, size, sha1, file] = archive?.match(/<size>(\d+)<.*?"sha1">(\w+)<.*?<url>([\w.-]+)</s) ?? [];
  if (!file) throw new Error(`Google ya no ofrece «${part.name}».`);
  return { ...part, url: new URL(file, part.url).href, size: Number(size), sha1, sha256: undefined };
}

// Devuelve el archivo ya comprobado. Si la descarga se cortó, sigue desde donde quedó. onBytes recibe lo bajado hasta ahora.
async function download(part, onBytes) {
  const { name, url, size } = part, zip = path.join(OWN_SDK, path.basename(url));
  let got = fs.existsSync(zip) ? fs.statSync(zip).size : 0;
  if (got < size) {
    const res = await fetch(url, got ? { headers: { Range: `bytes=${got}-` } } : {}).catch(noInternet);
    if (res.status === 404 && part.sha256) {
      fs.rmSync(zip, { force: true });
      return download(await currentVersion(part), onBytes);
    }
    if (!res.ok) throw new Error(`No se pudo bajar «${name}»: Google respondió ${res.status}.`);
    if (res.status !== 206) got = 0; // mandó el archivo entero
    await pipeline(Readable.fromWeb(res.body), async function* (chunks) {
      for await (const chunk of chunks) { got += chunk.length; onBytes(got); yield chunk; }
    }, fs.createWriteStream(zip, { flags: res.status === 206 ? 'a' : 'w' })).catch((error) => {
      if (error instanceof TypeError) noInternet(); // así avisa fetch que se cortó; los errores del disco salen tal cual
      throw error;
    });
  }
  const algorithm = part.sha256 ? 'sha256' : 'sha1'; // el catálogo solo publica SHA-1
  if (await hashOf(zip, algorithm) === part[algorithm]) return zip;
  fs.rmSync(zip);
  throw new Error(`«${name}» llegó dañado. Vuelve a intentarlo.`);
}

// Se descomprime aparte y se mueve al final: si se corta la luz a medias, no queda un componente incompleto que parezca listo.
async function extract(zip, { dir }) {
  const tmp = path.join(OWN_SDK, 'descomprimiendo'), target = path.join(OWN_SDK, dir);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  await run(TAR, ['-xf', zip, '-C', tmp], { windowsHide: true });
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  for (let i = 0; ; i++) { // el antivirus puede tener tomados los archivos recién creados
    try { fs.renameSync(path.join(tmp, path.basename(dir)), target); break; } catch (error) { if (i === 20) throw error; await sleep(500); }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}

// onProgress recibe { name, step: 'bajando' | 'descomprimiendo', done, total } en bytes de toda la descarga
async function install(onProgress, parts = missingParts()) {
  fs.mkdirSync(path.join(OWN_SDK, 'platforms'), { recursive: true }); // el emulador exige esta carpeta, aunque esté vacía
  if (!licenseAccepted()) fs.writeFileSync(ACCEPTED, '');
  const { bavail, bsize } = fs.statfsSync(OWN_SDK);
  if (bavail * bsize < DISK_NEEDED) throw new Error(`Hacen falta ${DISK_NEEDED / 1e9} GB libres en el disco y quedan ${Math.floor(bavail * bsize / 1e9)}.`);
  const total = parts.reduce((sum, p) => sum + p.size, 0);
  let before = 0;
  for (const part of parts) {
    const beside = await besideInstaller(part);
    const zip = beside ?? await download(part, (got) => onProgress({ name: part.name, step: 'bajando', done: before + got, total }));
    before += part.size;
    onProgress({ name: part.name, step: 'descomprimiendo', done: before, total });
    await extract(zip, part);
    if (!beside) fs.rmSync(zip); // el que venía con el instalador no se toca
  }
}

// ---- Hardware ----

const CORES = [2, 4, 6]; // este emulador usa 6 como máximo, aunque se le pidan más
const RAM = [2048, 3072, 4096, 6144, 8192, 12288, 16384];
const thisPc = () => ({ ram: Math.round(os.totalmem() / 2 ** 30) * 1024, threads: os.cpus().length });

// gpu: «host» usa la tarjeta gráfica del PC y «swiftshader» dibuja con el procesador. height: líneas de la pantalla.
const hardwareOptions = ({ ram, threads }) => ({
  ram: RAM.filter((m) => m <= Math.max(RAM[0], ram / 2)), cores: CORES.filter((c) => c <= Math.max(CORES[0], threads)),
  gpu: ['host', 'swiftshader'], height: [1080, 720],
});
// con más de 8 GB Android no va más rápido: las opciones mayores son para muchas apps abiertas
const recommended = ({ ram, threads }) => ({
  ram: RAM.findLast((m) => m <= Math.min(8192, ram / 4)) ?? RAM[0], cores: CORES.findLast((c) => c <= threads / 2) ?? CORES[0],
  gpu: 'host', height: 1080,
});
// lo guardado puede venir de otro PC o estar dañado: lo que no esté en las opciones vuelve a lo recomendado
function validHardware(saved, pc) {
  const options = hardwareOptions(pc);
  return Object.fromEntries(Object.entries(recommended(pc)).map(([key, value]) => [key, options[key].includes(saved?.[key]) ? saved[key] : value]));
}

// ---- TV virtual ----

const AVD = 'MiSmartTV', PORT = 5580; // puerto fijo para no chocar con otros emuladores abiertos
const SERIAL = `emulator-${PORT}`;
const AVD_HOME = path.join(os.homedir(), '.android', 'avd'), AVD_DIR = path.join(AVD_HOME, `${AVD}.avd`);
const NEW_AVD = `avd.ini.encoding=UTF-8
abi.type=x86_64
hw.cpu.arch=x86_64
image.sysdir.1=system-images\\android-36\\android-tv\\x86_64\\
tag.id=android-tv
tag.display=Android TV
target=android-36
disk.dataPartition.size=16G
hw.audioInput=yes
hw.audioOutput=yes
hw.battery=no
hw.dPad=yes
hw.gps=no
hw.gpu.enabled=yes
hw.mainKeys=yes
hw.sdCard=no
hw.sensors.orientation=no
hw.sensors.proximity=no
`;

function setIni(text, values) {
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${value}`, old = new RegExp(`^${key.replaceAll('.', '\\.')} ?=.*$`, 'm');
    text = old.test(text) ? text.replace(old, () => line) : `${text.trimEnd()}\n${line}\n`;
  }
  return text;
}

// Crea la TV virtual si no existe y le pone lo elegido; la que ya había conserva sus apps y sus datos.
function prepareAvd({ height }) {
  const ini = path.join(AVD_HOME, `${AVD}.ini`), cfg = path.join(AVD_DIR, 'config.ini');
  fs.mkdirSync(AVD_DIR, { recursive: true });
  if (!fs.existsSync(ini)) fs.writeFileSync(ini, `avd.ini.encoding=UTF-8\npath=${AVD_DIR}\npath.rel=avd\\${AVD}.avd\ntarget=android-36\n`);
  const text = fs.existsSync(cfg) ? fs.readFileSync(cfg, 'utf8') : NEW_AVD;
  const fixed = setIni(text, {
    // el perfil de TV viene sin táctil ni teclado, y el mouse no haría clic
    'hw.screen': 'multi-touch', 'hw.keyboard': 'yes', 'vm.heapSize': '512M',
    'hw.lcd.width': height * 16 / 9, 'hw.lcd.height': height, 'hw.lcd.density': height === 720 ? 213 : 320,
  });
  if (fixed !== text) fs.writeFileSync(cfg, fixed);
}
const firstBoot = () => !fs.existsSync(path.join(AVD_DIR, 'userdata-qemu.img.qcow2'));

const emulatorArgs = ({ ram, cores, gpu }) => ['-avd', AVD, '-port', PORT, '-no-boot-anim', '-no-window', '-no-metrics',
  // Nunca se guarda ni se carga una «foto» del arranque: al apagar el PC con la TV abierta quedaba dañada o con Android
  // colgado, y cada encendido la volvía a cargar («se queda cargando y no salen mis apps»). En frío tarda unos 15 s.
  '-no-snapshot',
  '-memory', ram, '-cores', cores, '-gpu', gpu,
  // la imagen sale por aquí (pantalla.js): con clave y solo dentro de este PC; sin la clave quedaría abierto a toda la red
  '-grpc', PORT + 3000, '-grpc-use-token'].map(String);
const emulatorEnv = ({ gpu }) => ({ ...process.env, ANDROID_HOME: SDK, ANDROID_SDK_ROOT: SDK, ANDROID_AVD_HOME: AVD_HOME,
  // decodifica el video con la tarjeta NVIDIA; con otra marca el emulador sigue solo con el procesador
  ...(gpu === 'host' && { ANDROID_EMU_MEDIA_DECODER_CUDA: '1', ANDROID_EMU_MEDIA_DECODER_CUDA_HEVC: '1', ANDROID_EMU_MEDIA_DECODER_CUDA_VPX: '1' }) });

// Cada emulador abierto publica un archivo con sus datos. Devuelve { port, token } de la imagen del nuestro, o null.
const RUNNING = path.join(process.env.LOCALAPPDATA, 'Temp', 'avd', 'running');
function parseRunning(text) {
  const value = (key) => text.match(new RegExp(`^${key} ?= ?(.*?)\\r?$`, 'm'))?.[1];
  if (value('avd\\.name') !== AVD) return null;
  return { port: Number(value('grpc\\.port')), token: value('grpc\\.token') };
}
function runningEmulator() {
  try {
    return fs.readdirSync(RUNNING).map((f) => parseRunning(fs.readFileSync(path.join(RUNNING, f), 'utf8'))).find(Boolean) ?? null;
  } catch { return null; } // sin esa carpeta, nunca se abrió uno
}

// Por qué no se puede usar la virtualización de Windows, según el propio emulador: null, 'bios' u 'off'.
async function virtualizationProblem() {
  const code = await run(path.join(SDK, 'emulator', 'emulator-check.exe'), ['accel'], { windowsHide: true }).then(() => 0, (e) => e.code);
  return code === 0 ? null : code === 9 ? 'bios' : 'off';
}

module.exports = {
  SDK, ADB, EMULATOR, TAR, PORT, SERIAL, PARTS, missingParts, licenseAccepted, fromCatalog, install, thisPc, hardwareOptions,
  recommended, validHardware, setIni, prepareAvd, firstBoot, emulatorArgs, emulatorEnv, parseRunning, runningEmulator, virtualizationProblem,
};
