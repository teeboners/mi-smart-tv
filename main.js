const { app, BrowserWindow, ipcMain, dialog, session, shell, clipboard } = require('electron');
const { exec, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createAdb, launchApp } = require('./android-launcher');
const { startMirror } = require('./mirror');

const SDK = process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk');
const ADB = path.join(SDK, 'platform-tools', 'adb.exe');
const EMULATOR = path.join(SDK, 'emulator', 'emulator.exe');
const AVDMANAGER = path.join(SDK, 'cmdline-tools', 'latest', 'bin', 'avdmanager.bat');
// Android TV 16 de 64 bits con páginas de 4 KB: la imagen de 16 KB no carga librerías nativas de apps viejas
const IMAGE = 'system-images;android-36;android-tv;x86_64';
const AVD = 'MiSmartTV';
const SERIAL = 'emulator-5580'; // puerto fijo para no chocar con otros emuladores abiertos

const TV_UA = 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/538.1 (KHTML, like Gecko) Version/6.0 TV Safari/538.1';

let win;

const run = (cmd) => new Promise((resolve, reject) =>
  exec(cmd, { windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (err, out, errOut) => err ? reject(new Error(errOut || err.message)) : resolve(out.trim())));
const adb = (args) => run(`"${ADB}" -s ${SERIAL} ${args}`);
const adbArgs = createAdb(ADB, SERIAL);
// consultas de estado con límite corto: si Android no responde, la TV no se queda esperando
const adbQuick = createAdb(ADB, SERIAL, 8000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function isBooted() {
  try { return (await adbQuick(['shell', 'getprop', 'sys.boot_completed'])) === '1'; } catch { return false; }
}

async function ensureAvd() {
  const avds = await run(`"${EMULATOR}" -list-avds`);
  if (avds.split(/\r?\n/).includes(AVD)) return;
  if (!fs.existsSync(path.join(SDK, ...IMAGE.split(';')))) {
    throw new Error(`Falta la imagen Google TV. Ejecuta: sdkmanager "${IMAGE}"`);
  }
  await run(`echo no | "${AVDMANAGER}" create avd -n ${AVD} -k "${IMAGE}" -d tv_1080p --force`);
}

// alwaysOnTop momentáneo: Windows no deja robar el foco a otra app con focus() solo
function focusTv() { win.setAlwaysOnTop(true); win.focus(); win.setAlwaysOnTop(false); }
// Android se ve dentro de la ventana de la TV con el servidor de scrcpy: sin su ventana ni un control flotante
function findScrcpyServer() {
  const pkgs = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
  const pkg = fs.existsSync(pkgs) && fs.readdirSync(pkgs).find((d) => d.startsWith('Genymobile.scrcpy'));
  const sub = pkg && fs.readdirSync(path.join(pkgs, pkg)).find((d) => d.startsWith('scrcpy-win64'));
  // el servidor exige su versión exacta, que es la de la carpeta (scrcpy-win64-v4.1 → 4.1)
  return sub && { file: path.join(pkgs, pkg, sub, 'scrcpy-server'), version: sub.match(/v([\d.]+)$/)?.[1] };
}
async function scrcpyServer() {
  let found = findScrcpyServer();
  if (!found) {
    await run('winget install -e --id Genymobile.scrcpy --silent --accept-package-agreements --accept-source-agreements');
    found = findScrcpyServer();
    if (!found) throw new Error('No se pudo instalar scrcpy');
  }
  return found;
}

// una sola consulta a la vez, compartida: si Android tarda, no se acumulan comandos (llegaron a quedar 117 colgados)
let topQuery = null;
const topActivity = () => (topQuery ??= adbQuick(['shell', 'dumpsys activity activities | grep -m1 topResumedActivity'])
  .catch(() => '').finally(() => { topQuery = null; }));
let mirror = null, mirrorStarting = null, watch = null;
function showAndroid() {
  if (!mirrorStarting) mirrorStarting = openMirror().finally(() => { mirrorStarting = null; });
  return mirrorStarting;
}
async function openMirror() {
  if (mirror) return;
  const { file, version } = await scrcpyServer();
  const m = await startMirror({
    adb: adbArgs, adbSpawn: (args) => spawn(ADB, ['-s', SERIAL, ...args], { windowsHide: true }),
    server: file, version,
    onPacket: (packet) => win.webContents.send('android:packet', packet),
    onEnd: () => { if (mirror === m) { closeAndroid(); toast('Se cortó la imagen de Android. Vuelve a abrir la app.'); } },
  });
  mirror = m;
  win.webContents.send('android:show');
  // si la app se cierra y aparece el inicio de Android, se vuelve al menú de la TV
  const home = await homePackage();
  if (mirror !== m) return; // ya se volvió a la TV mientras se buscaba el inicio
  const started = Date.now();
  watch = setInterval(async () => {
    if (!home || !(await topActivity()).includes(`${home}/`)) return;
    if (Date.now() - started < 6000) toast('⚠️ La app se cerró sola al abrirse: puede que falle en esta TV o que detecte el emulador');
    closeAndroid();
  }, 1000);
}
function closeAndroid() {
  clearInterval(watch);
  mirror?.stop();
  mirror = null;
  if (!win.isDestroyed()) win.webContents.send('android:hide');
}

// barra de la app: Atrás y flechas van a Android; «Volver a la TV» deja la app abierta y «Cerrar app» la detiene
const ANDROID_KEYS = { back: 4, up: 19, down: 20, left: 21, right: 22, ok: 23 };
ipcMain.handle('android:action', async (_e, k) => {
  if (Object.hasOwn(ANDROID_KEYS, k)) return mirror?.key(ANDROID_KEYS[k]);
  if (k === 'kill') {
    const pkg = (await topActivity()).match(/ u\d+ ([\w.]+)\//)?.[1];
    if (pkg && pkg !== await homePackage()) await adbArgs(['shell', 'am', 'force-stop', pkg]).catch(() => {});
  }
  closeAndroid();
});
ipcMain.on('android:input', (_e, ev) => mirror?.input(ev));
ipcMain.handle('android:paste', () => mirror?.text(clipboard.readText()));

// con Android oculto, un permiso o aviso del sistema queda invisible y la app parece trabada: se muestra solo
const SYSTEM_DIALOGS = ['permissioncontroller', 'packageinstaller'];
function watchSystemDialogs() {
  setInterval(async () => {
    if (mirror || mirrorStarting) return;
    const top = await topActivity();
    if (!SYSTEM_DIALOGS.some((d) => top.includes(d))) return;
    toast('Android te está pidiendo algo: respóndelo en la pantalla');
    showAndroid().catch(() => {});
  }, 2000);
}

// sin caché: el inicio cambia al apagar el de Google TV
async function homePackage() {
  const out = await adbQuick(['shell', 'cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN',
    '-c', 'android.intent.category.HOME']).catch(() => '');
  return out.split(/\r?\n/).pop().split('/')[0].trim() || null;
}

// el perfil TV viene sin táctil ni teclado (el mouse no hace clic) y con 2 GB de RAM (va lento): se aprovecha la PC
function fixAvdInput() {
  const cfg = path.join(os.homedir(), '.android', 'avd', `${AVD}.avd`, 'config.ini');
  const txt = fs.readFileSync(cfg, 'utf8');
  const fixed = txt.replace(/^hw\.screen=.*$/m, 'hw.screen=multi-touch').replace(/^hw\.keyboard=.*$/m, 'hw.keyboard=yes')
    .replace(/^hw\.ramSize=.*$/m, 'hw.ramSize=8192').replace(/^hw\.cpu\.ncore=.*$/m, 'hw.cpu.ncore=8')
    .replace(/^vm\.heapSize=.*$/m, 'vm.heapSize=512M')
    .replace(/^hw\.gpu\.mode=.*$/m, 'hw.gpu.mode=host');
  if (fixed !== txt) fs.writeFileSync(cfg, fixed);
}

// Teclado vacío propio (carpeta android/): Android exige un teclado activo y el de Google para TV se abre en pantalla
// aunque haya teclado físico. Con este no aparece nada y se escribe con el del PC.
const OWN_KEYBOARD_PKG = 'mismarttv.sinteclado', OWN_KEYBOARD = `${OWN_KEYBOARD_PKG}/.SinTeclado`;
async function useOwnKeyboard() {
  if (!(await adbArgs(['shell', 'pm', 'list', 'packages', OWN_KEYBOARD_PKG]))) await adbArgs(['install', '-r', path.join(__dirname, 'android', 'sin-teclado.apk')]);
  await adbArgs(['shell', `ime enable ${OWN_KEYBOARD}; ime set ${OWN_KEYBOARD}`]);
}

// lo que pidió el usuario: modo desarrollador, instalar de cualquier origen y Play Protect apagado;
// además la TV no se duerme (dormida queda en negro y parece que Android no carga).
// Sin el formato de Google: sin el inicio de Google TV (queda la pantalla de respaldo de Android, que se detecta
// igual como inicio) y con el teclado vacío
let unlocked = false;
const unlockInstalls = async () => {
  unlocked = true;
  await adbArgs(['shell', 'settings put global development_settings_enabled 1; settings put global package_verifier_enable 0; ' +
    'settings put global verifier_verify_adb_installs 0; settings put secure install_non_market_apps 1; ' +
    'svc power stayon true; settings put system screen_off_timeout 2147483647; settings put secure sleep_timeout -1; ' +
    'settings put secure attentive_timeout -1; pm disable-user --user 0 com.google.android.tvlauncher; ' +
    // volumen multimedia de Android al máximo: lo maneja el del PC (llegó a quedar en 3/15 sin forma de subirlo).
    // Con teclas, porque «media_session volume --set» no lo cambia en este Android TV
    `input keyevent KEYCODE_WAKEUP; input keyevent ${Array(15).fill('KEYCODE_VOLUME_UP').join(' ')}`]).catch(() => {});
  await useOwnKeyboard().catch(() => {});
};

let androidStarting = null;
function startAndroid() {
  if (!androidStarting) androidStarting = bootAndroid().finally(() => { androidStarting = null; });
  return androidStarting;
}
// si el emulador se cierra al encender, se avisa el motivo en vez de esperar los 5 minutos
function emulatorFailure(log) {
  if (/WHPX: Failed to setup partition/.test(log)) {
    // visto el 2026-12-13 con EA FC abierto: su antitrampas no deja crear máquinas virtuales nuevas (las que ya corrían siguieron)
    return 'Windows no dejó encender la TV virtual: la virtualización respondió «acceso denegado». Puede pasar con un juego abierto '
      + 'que tenga antitrampas (como EA FC): ciérralo y vuelve a abrir Mi Smart TV. Si no hay ninguno, reinicia el PC.';
  }
  const errors = log.split(/\r?\n/).filter((l) => /ERROR|FATAL/.test(l)).slice(-3).join('\n');
  return 'La TV virtual se cerró al encender.' + (errors ? `\n${errors}` : '');
}
async function bootAndroid() {
  if (await isBooted()) { if (!unlocked) await unlockInstalls(); return; }
  await ensureAvd();
  fixAvdInput();
  // lo que dice el emulador queda en un archivo (con una tubería, se rompería al cerrar la TV y el emulador sigue)
  const logFile = path.join(app.getPath('userData'), 'Diagnosticos', 'emulador.log');
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.openSync(logFile, 'w');
  const emu = spawn(EMULATOR, ['-avd', AVD, '-port', '5580', '-no-boot-anim', '-no-window'], { detached: true, stdio: ['ignore', out, out] });
  fs.closeSync(out);
  let exited = false;
  emu.once('exit', () => { exited = true; });
  emu.unref();
  for (let i = 0; i < 150; i++) { // ~5 min: el primer arranque es lento
    await sleep(2000);
    if (await isBooted()) return unlockInstalls();
    if (exited) throw new Error(emulatorFailure(fs.readFileSync(logFile, 'utf8')));
  }
  throw new Error('Android TV tardó demasiado en arrancar');
}

// primero la app y después su imagen, para que no se vea el inicio de Android
let launching = false;
async function launchPackage(pkg) {
  if (launching) throw new Error('Espera a que termine de abrir la app anterior.');
  launching = true;
  try {
    await startAndroid();
    const result = await launchApp(adbArgs, pkg);
    await showAndroid();
    return result;
  } catch (error) {
    const dir = path.join(app.getPath('userData'), 'Diagnosticos');
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${pkg}.txt`),
        `${new Date().toISOString()}\n${pkg}\n${error.component || ''}\n${error.message}\n\n${error.detail || ''}`, 'utf8');
    } catch { /* El fallo al guardar no debe ocultar el error de la app. */ }
    throw new Error([error.message, error.detail && `Detalle de Android:\n${error.detail.split('\n').slice(0, 4).join('\n')}`].filter(Boolean).join('\n\n'));
  } finally { launching = false; }
}

ipcMain.handle('win:fullscreen', () => win.setFullScreen(!win.isFullScreen()));
// apagar la TV también apaga Android TV para liberar memoria
ipcMain.handle('app:quit', async () => { closeAndroid(); await adbArgs(['emu', 'kill']).catch(() => {}); app.quit(); });
ipcMain.handle('android:start', () => startAndroid());
ipcMain.handle('android:launch', (_e, pkg) => {
  if (!/^[\w.]+$/.test(pkg)) throw new Error('Paquete inválido');
  return launchPackage(pkg);
});
ipcMain.handle('android:apps', async () => {
  if (!(await isBooted())) return null; // Android apagado: no es lo mismo que no tener apps
  const out = await adbArgs(['shell', 'pm', 'list', 'packages', '-3']);
  // el teclado vacío es de la TV, no una app para abrir
  const pkgs = out.split(/\r?\n/).map((l) => l.replace('package:', '').trim()).filter((p) => p && p !== OWN_KEYBOARD_PKG).sort();
  // el usuario quiere instalar sin restricciones: toda app suya puede instalar APKs (orígenes desconocidos)
  await Promise.all(pkgs.map((p) => adbArgs(['shell', 'appops', 'set', p, 'REQUEST_INSTALL_PACKAGES', 'allow']).catch(() => {})));
  const infos = [];
  for (const p of pkgs) infos.push(await appInfo(p).catch(() => ({ pkg: p, label: p.split('.').pop(), img: null })));
  return infos.sort((a, b) => a.label.localeCompare(b.label));
});

// menú de cada app (clic derecho en su ícono), como «Información de la app» en una Smart TV.
// Sin «Borrar caché»: en este Android, adb no tiene permiso (INTERNAL_DELETE_CACHE_FILES) y el pedido queda sin respuesta.
const APP_ACTIONS = {
  stop: (pkg) => ['shell', 'am', 'force-stop', pkg],
  clearData: (pkg) => ['shell', 'pm', 'clear', pkg],
  uninstall: (pkg) => ['uninstall', pkg],
};
ipcMain.handle('android:appAction', async (_e, pkg, action) => {
  if (!/^[\w.]+$/.test(pkg) || !Object.hasOwn(APP_ACTIONS, action)) throw new Error('Acción inválida');
  const out = await adbArgs(APP_ACTIONS[action](pkg)); // con límite de 30 s: si Android no responde, se avisa
  if (/Failure|Failed|Error/.test(out)) throw new Error(out);
  if (action === 'uninstall') win.webContents.send('apps-changed');
});
ipcMain.handle('android:appInfo', async (_e, pkg) => {
  if (!/^[\w.]+$/.test(pkg)) throw new Error('Paquete inválido');
  const out = await adbQuick(['shell', `dumpsys package ${pkg} | grep -m1 versionName`]).catch(() => '');
  const version = out.split('=')[1]?.trim();
  return version && version !== 'null' ? version : '';
});

// nombre real e ícono de cada app, leídos de su APK con aapt2; se guardan para no repetirlo
const APPS_DIR = path.join(app.getPath('userData'), 'apps');
const AAPT2 = () => { const bt = path.join(SDK, 'build-tools'); return path.join(bt, fs.readdirSync(bt).sort().pop(), 'aapt2.exe'); };
async function appInfo(pkg) {
  const remote = (await adbArgs(['shell', 'pm', 'path', pkg])).split(/\r?\n/)[0].replace('package:', '').trim();
  const cacheFile = path.join(APPS_DIR, `${pkg}.json`);
  try { const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); if (c.remote === remote) return c; } catch {}
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appinfo-'));
  try {
    const apk = path.join(dir, 'base.apk');
    await run(`"${ADB}" -s ${SERIAL} pull "${remote}" "${apk}"`);
    const badging = await run(`"${AAPT2()}" dump badging "${apk}"`).catch((e) => e.message);
    const label = badging.match(/^application-label-es:'([^']+)'/m)?.[1] || badging.match(/^application-label:'([^']+)'/m)?.[1] || pkg.split('.').pop();
    // íconos: el de mayor densidad; si es vectorial (.xml) se busca un png/webp con el mismo nombre en otra carpeta
    const icons = [...badging.matchAll(/^application-icon-(\d+):'([^']+)'/gm)].sort((a, b) => b[1] - a[1]).map((m) => m[2]);
    const entries = (await run(`"${TAR}" -tvf "${apk}"`)).split(/\r?\n/)
      .map((l) => l.trim().split(/\s+/)).map((c) => ({ size: Number(c[4]), name: c.slice(8).join(' ') }));
    let icon = icons.find((i) => /\.(png|webp)$/i.test(i));
    const base = icons[0] && path.posix.basename(icons[0], '.xml');
    if (!icon && base) icon = entries.filter((e) => new RegExp(`^res/[^/]+/${base}(_round)?\\.(png|webp)$`, 'i').test(e.name)).sort((a, b) => b.size - a.size)[0]?.name;
    let img = null;
    if (icon) {
      await run(`"${TAR}" -xf "${apk}" -C "${dir}" "${icon}"`);
      img = `data:image/${icon.endsWith('webp') ? 'webp' : 'png'};base64,${fs.readFileSync(path.join(dir, icon)).toString('base64')}`;
    }
    const info = { pkg, label, img, remote };
    fs.mkdirSync(APPS_DIR, { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(info));
    return info;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
// Android no instala APKs sin firma: si falla por eso, se firma con la debug.keystore y se reintenta
async function installApk(file) {
  await startAndroid();
  try {
    await adb(`install -r "${file}"`);
  } catch (e) {
    if (!/NO_CERTIFICATES|no signatures|not signed/i.test(e.message)) throw e;
    const bt = path.join(SDK, 'build-tools');
    const apksigner = path.join(bt, fs.readdirSync(bt).sort().pop(), 'apksigner.bat');
    const signed = path.join(os.tmpdir(), `firmado-${Date.now()}.apk`);
    const ks = path.join(os.homedir(), '.android', 'debug.keystore');
    await run(`"${apksigner}" sign --ks "${ks}" --ks-pass pass:android --ks-key-alias androiddebugkey --out "${signed}" "${file}"`);
    try { await adb(`install -r "${signed}"`); } finally { fs.rmSync(signed, { force: true }); }
  }
  return path.basename(file);
}

// .apkm/.xapk/.apks son zips con piezas: base + la del procesador de la TV (+ idioma/pantalla, que no estorban)
const TAR = path.join(process.env.SystemRoot, 'System32', 'tar.exe'); // el tar de Windows abre zips; el de Git no
const ABI_SPLIT = /config\.(arm64_v8a|armeabi_v7a|armeabi|x86_64|x86)\.apk$/i;
async function installFile(file) {
  const entries = (await run(`"${TAR}" -tf "${file}"`).catch(() => { throw new Error('El archivo no es una app'); })).split(/\r?\n/);
  if (entries.includes('AndroidManifest.xml')) return installApk(file);
  const apks = entries.filter((e) => /\.apk$/i.test(e) && !e.includes('/'));
  if (!apks.length) throw new Error('El archivo no es una app');
  await startAndroid();
  const abis = (await adb('shell getprop ro.product.cpu.abilist')).split(',').map((a) => a.trim().replace(/-/g, '_'));
  const abiOf = (n) => n.match(ABI_SPLIT)?.[1].toLowerCase();
  const best = abis.find((a) => apks.some((n) => abiOf(n) === a));
  const parts = apks.filter((n) => !abiOf(n) || abiOf(n) === best);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-'));
  try {
    await run(`"${TAR}" -xf "${file}" -C "${dir}"`);
    await adb(`install-multiple -r ${parts.map((n) => `"${path.join(dir, n)}"`).join(' ')}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return path.basename(file);
}

const toast = (msg) => win.webContents.send('toast', msg);

// "Mis descargas": los archivos quedan en DL_DIR; jobs guarda el estado de lo que se está bajando/instalando
const APP_EXT = /\.(apk|apkm|xapk|apks)$/i;
const DL_DIR = path.join(app.getPath('userData'), 'Descargas');
const jobs = new Map();
function listDownloads() {
  fs.mkdirSync(DL_DIR, { recursive: true });
  const items = fs.readdirSync(DL_DIR).map((name) => {
    const st = fs.statSync(path.join(DL_DIR, name));
    return { name, size: st.size, time: st.mtimeMs, app: APP_EXT.test(name), state: 'guardado', ...jobs.get(name) };
  });
  for (const [name, j] of jobs) if (!items.some((i) => i.name === name)) items.push({ name, size: 0, time: Date.now(), app: APP_EXT.test(name), ...j });
  return items.sort((a, b) => b.time - a.time);
}
let lastSend = 0;
function setJob(name, data, throttle) {
  jobs.set(name, { ...jobs.get(name), ...data });
  if (throttle && Date.now() - lastSend < 500) return;
  lastSend = Date.now();
  win.webContents.send('downloads', listDownloads());
}
function startJob(name) {
  jobs.delete(name);
  setJob(name, { state: 'descargando', progress: 0, error: '' });
  win.webContents.send('downloads-open');
}
function progressOf(got, total) { return total ? got / total : -got; } // negativo = MB sin total conocido

async function installAndReport(file) {
  const name = path.basename(file);
  setJob(name, { state: 'instalando', error: '' });
  toast(`📦 Instalando ${name}…`);
  try {
    await installFile(file);
    setJob(name, { state: 'instalada' });
    toast(`✅ Instalado ${name}`);
    win.webContents.send('apps-changed');
  } catch (e) {
    setJob(name, { state: 'error', error: e.message.slice(0, 200) });
    toast(`⚠️ ${name}: ${e.message.slice(0, 160)}`);
  }
}

const dlPath = (name) => {
  if (path.basename(String(name)) !== name) throw new Error('Nombre inválido');
  return path.join(DL_DIR, name);
};
ipcMain.handle('dl:list', () => listDownloads());
ipcMain.handle('dl:install', (_e, name) => installAndReport(dlPath(name)));
ipcMain.handle('dl:delete', (_e, name) => { fs.rmSync(dlPath(name), { force: true }); jobs.delete(name); win.webContents.send('downloads', listDownloads()); });
ipcMain.handle('dl:folder', () => { fs.mkdirSync(DL_DIR, { recursive: true }); return shell.openPath(DL_DIR); });

ipcMain.handle('android:installApk', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { filters: [{ name: 'Apps', extensions: ['apk', 'apkm', 'xapk', 'apks'] }] });
  return canceled ? null : installFile(filePaths[0]);
});

// Downloader propio: código (estilo AFTVnews) o link → se baja y se instala; si es una página, se abre el navegador
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';

async function resolveInput(input) {
  input = input.trim();
  if (/^\d{3,10}$/.test(input)) {
    const html = await (await fetch(`https://go.aftvnews.com/${input}`, { headers: { 'User-Agent': BROWSER_UA } })).text();
    const m = html.match(/window\.location\s*=\s*"([^"]+)"/);
    if (!m) throw new Error(`El código ${input} no existe`);
    return m[1];
  }
  return /^https?:\/\//i.test(input) ? input : `https://${input}`;
}

async function downloadAndInstall(input) {
  const url = await resolveInput(input);
  const res = await fetch(url, { headers: { 'User-Agent': BROWSER_UA } });
  if (!res.ok) throw new Error(`El servidor respondió ${res.status}`);
  if ((res.headers.get('content-type') || '').includes('text/html')) {
    res.body?.cancel();
    openBrowser(url);
    return { page: true };
  }
  const cd = res.headers.get('content-disposition') || '';
  const raw = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i)?.[1] || path.basename(new URL(res.url).pathname) || 'app.apk';
  const name = decodeURIComponent(raw).replace(/[\\/:*?"<>|]/g, '_');
  fs.mkdirSync(DL_DIR, { recursive: true });
  const file = path.join(DL_DIR, name);
  const total = Number(res.headers.get('content-length')) || 0;
  startJob(name);
  const out = fs.createWriteStream(file);
  let got = 0;
  try {
    for await (const chunk of res.body) {
      got += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      setJob(name, { progress: progressOf(got, total) }, true);
    }
  } catch (e) {
    out.destroy();
    setJob(name, { state: 'error', error: 'La descarga se cortó' });
    throw e;
  }
  await new Promise((r) => out.end(r));
  if (APP_EXT.test(name)) await installAndReport(file);
  else setJob(name, { state: 'guardado' });
  return { name };
}
ipcMain.handle('dl:start', (_e, input) => downloadAndInstall(String(input)));

// todo lo que se baje desde el navegador de la TV va a "Mis descargas"; si es una app, además se instala sola
function interceptDownloads() {
  session.defaultSession.on('will-download', (_e, item, wc) => {
    const name = item.getFilename();
    fs.mkdirSync(DL_DIR, { recursive: true });
    const file = path.join(DL_DIR, name);
    item.setSavePath(file);
    // el navegador es hijo de la TV y la taparía: se esconde para que se vea el progreso (cerrarlo cortaría la descarga)
    const page = BrowserWindow.fromWebContents(wc);
    if (page && page !== win) page.hide();
    focusTv();
    startJob(name);
    item.on('updated', () => setJob(name, { progress: progressOf(item.getReceivedBytes(), item.getTotalBytes()) }, true));
    item.once('done', (_ev, state) => {
      if (page && page !== win && !page.isDestroyed()) page.close();
      if (state !== 'completed') return setJob(name, { state: 'error', error: 'Descarga cancelada' });
      if (APP_EXT.test(name)) installAndReport(file);
      else setJob(name, { state: 'guardado' });
    });
  });
}

// todo lo que termine de bajar en Descargas de la PC y sea una app se instala solo en la TV
const DOWNLOADS = path.join(os.homedir(), 'Downloads');
const seen = new Set();
function watchDownloads() {
  fs.watch(DOWNLOADS, { recursive: true }, (_ev, name) => {
    if (!name || !APP_EXT.test(name)) return;
    const file = path.join(DOWNLOADS, name);
    if (seen.has(file)) return;
    seen.add(file);
    setTimeout(async () => { // da tiempo a que el archivo termine de escribirse
      if (fs.existsSync(file)) await installAndReport(file);
      seen.delete(file);
    }, 3000);
  });
}

function openBrowser(url, tv) {
  const w = new BrowserWindow({ parent: win, fullscreen: win.isFullScreen(), width: 1280, height: 720, autoHideMenuBar: true });
  w.webContents.setUserAgent(tv ? TV_UA : BROWSER_UA);
  w.webContents.on('before-input-event', (ev, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') { ev.preventDefault(); w.close(); }
  });
  w.loadURL(url);
}
ipcMain.handle('web:open', (_e, url, tv) => {
  if (!/^https:\/\//.test(url)) throw new Error('URL inválida');
  openBrowser(url, tv);
});

app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 1280, height: 720, show: false, autoHideMenuBar: true, backgroundColor: '#0b0d12',
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  // fullscreen en el constructor no siempre tapa la barra de tareas en Windows
  win.once('ready-to-show', () => { win.setFullScreen(true); win.show(); });
  win.webContents.on('before-input-event', (_ev, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') win.setFullScreen(!win.isFullScreen());
  });
  // el botón de la barra dice «Pantalla completa» o «Salir de pantalla completa» según el estado real
  for (const ev of ['enter-full-screen', 'leave-full-screen']) win.on(ev, () => win.webContents.send('fullscreen', win.isFullScreen()));
  win.loadFile('index.html');
  watchDownloads();
  interceptDownloads();
  watchSystemDialogs();
});
app.on('window-all-closed', () => app.quit());
// el servidor de Android corre en un proceso adb aparte: Windows no lo cierra solo al salir
app.on('will-quit', () => mirror?.stop());
