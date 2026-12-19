const { app, BrowserWindow, ipcMain, dialog, session, shell, clipboard, powerSaveBlocker } = require('electron');
const { exec, spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { createAdb, launchApp } = require('./android-launcher');
const { findDevices, castTo, serveTv, lanAddress } = require('./cast');
const android = require('./componentes');
const { allowInFirewall, enableVirtualization } = require('./permisos');
const router = require('./router');
const { MAX_PEOPLE, LIMITS, serveRoom } = require('./sala');
const { startControl, startAudio } = require('./scrcpy');
const tunnel = require('./tunel');

const { SDK, ADB, SERIAL, TAR } = android;
// una sola TV abierta: dos a la vez pelearían por el mismo Android
if (!app.requestSingleInstanceLock()) app.exit();

let win;

const run = (cmd) => new Promise((resolve, reject) =>
  exec(cmd, { windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (err, out, errOut) => err ? reject(new Error(errOut || err.message)) : resolve(out.trim())));
const adb = (args) => run(`"${ADB}" -s ${SERIAL} ${args}`);
const adbArgs = createAdb(ADB, SERIAL);
// consultas de estado con límite corto: si Android no responde, la TV no se queda esperando
const adbQuick = createAdb(ADB, SERIAL, 8000);
const adbSpawn = (args) => spawn(ADB, ['-s', SERIAL, ...args], { windowsHide: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (channel, ...args) => { if (win && !win.isDestroyed()) win.webContents.send(channel, ...args); };
const toast = (msg) => send('toast', msg);

async function isBooted() {
  try { return (await adbQuick(['shell', 'getprop', 'sys.boot_completed'])) === '1'; } catch { return false; }
}

// alwaysOnTop momentáneo: Windows no deja robar el foco a otra app con focus() solo
function focusTv() { win.setAlwaysOnTop(true); win.focus(); win.setAlwaysOnTop(false); }

// ---- Android dentro de la ventana ----

// una sola consulta a la vez, compartida: si Android tarda, no se acumulan comandos (llegaron a quedar 117 colgados)
let topQuery = null;
const topActivity = () => (topQuery ??= adbQuick(['shell', 'dumpsys activity activities | grep -m1 topResumedActivity'])
  .catch(() => '').finally(() => { topQuery = null; }));

// de dónde saca la ventana la imagen: el canal con clave del emulador y el archivo que comparten
const imageSource = () => ({ ...android.runningEmulator(), height: hardware().height, file: path.join(app.getPath('temp'), 'mi-smart-tv') });

let view = null; // { control, watch } mientras se ve Android
let wentHome = false; // la última app se cerró sola y apareció el inicio de Android
async function showAndroid() {
  if (view) return;
  const v = view = {};
  send('android:show', imageSource()); // la imagen aparece enseguida; el mouse y el teclado se conectan mientras tanto
  try {
    v.control = await startControl({ adb: adbArgs, adbSpawn, onEnd: () => { if (view === v) lostAndroid(); } });
  } catch (error) {
    if (view === v) closeAndroid();
    throw error;
  }
  if (view !== v) return v.control.stop(); // ya se volvió a la TV mientras se conectaba
  const home = await homePackage();
  if (view !== v || !home) return;
  // si la app se cierra y aparece el inicio de Android, se vuelve al menú de la TV
  v.watch = setInterval(async () => {
    if (!(await topActivity()).includes(`${home}/`) || view !== v) return;
    wentHome = true;
    closeAndroid();
  }, 1000);
}
function closeAndroid() {
  clearInterval(view?.watch);
  view?.control?.stop();
  view = null;
  send('android:hide');
}
function lostAndroid() { closeAndroid(); toast('Se cortó la imagen de Android. Vuelve a abrir la app.'); }
ipcMain.on('android:lost', () => {
  if (view) lostAndroid();
  stopCast('se cortó la imagen de Android.');
});

// barra de la app: Atrás y flechas van a Android; «Volver a la TV» deja la app abierta y «Cerrar app» la detiene
const ANDROID_KEYS = { back: 4, up: 19, down: 20, left: 21, right: 22, ok: 23 };
// teclas que puede apretar el aparato que mira por el enlace: las de la barra, las de escribir y las de reproducir. Las
// demás no: apagar la pantalla, por ejemplo, dejaría la TV en negro
const REMOTE_KEYS = new Set([...Object.values(ANDROID_KEYS), 66, 67, 112, 122, 123, 92, 93, 85, 89, 90, 126, 127]);
ipcMain.handle('android:action', async (_e, k) => {
  if (Object.hasOwn(ANDROID_KEYS, k)) return view?.control?.key(ANDROID_KEYS[k]);
  if (k === 'kill') {
    const pkg = (await topActivity()).match(/ u\d+ ([\w.]+)\//)?.[1];
    if (pkg && pkg !== await homePackage()) await adbArgs(['shell', 'am', 'force-stop', pkg]).catch(() => {});
  }
  closeAndroid();
});
ipcMain.on('android:input', (_e, ev) => view?.control?.input(ev));
ipcMain.handle('android:paste', () => view?.control?.text(clipboard.readText()));

// con Android oculto, un permiso o aviso del sistema queda invisible y la app parece trabada: se muestra solo
const SYSTEM_DIALOGS = ['permissioncontroller', 'packageinstaller'];
function watchSystemDialogs() {
  setInterval(async () => {
    if (view || launching) return;
    const top = await topActivity();
    if (view || !SYSTEM_DIALOGS.some((d) => top.includes(d))) return;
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

// ---- Encender y apagar Android ----

// APK propio (carpeta android/) con el teclado vacío y el lector de apps. Android exige un teclado activo y el de Google
// para TV se abre en pantalla aunque haya teclado físico. Con este no aparece nada y se escribe con el del PC.
const OWN_APK = path.join(__dirname, 'android', 'sin-teclado.apk').replace('app.asar', 'app.asar.unpacked');
const OWN_PKG = 'mismarttv.sinteclado', OWN_KEYBOARD = `${OWN_PKG}/.SinTeclado`;
async function useOwnKeyboard() {
  if (!(await adbArgs(['shell', 'pm', 'list', 'packages', OWN_PKG]))) await adbArgs(['install', '-r', OWN_APK]);
  await adbArgs(['shell', `ime enable ${OWN_KEYBOARD}; ime set ${OWN_KEYBOARD}`]);
}

// volumen multimedia de Android al máximo: lo maneja el del PC (o el de la otra tele al transmitir)
const FULL_VOLUME = 'cmd audio set-volume 3 15';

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
    `input keyevent KEYCODE_WAKEUP; ${FULL_VOLUME}`]).catch(() => {});
  await useOwnKeyboard().catch(() => {});
};

const HARDWARE_FILE = path.join(app.getPath('userData'), 'rendimiento.json');
function hardware() {
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(HARDWARE_FILE, 'utf8')); } catch { /* sin elegir todavía: lo recomendado */ }
  return android.validHardware(saved, android.thisPc());
}

let androidStarting = null;
function startAndroid() {
  if (!androidStarting) androidStarting = bootAndroid().finally(() => { androidStarting = null; });
  return androidStarting;
}
async function bootAndroid() {
  // sin la clave de imagen es un Android que no abrió esta versión de la TV: no se podría ver
  if (!(await isBooted()) || !android.runningEmulator()?.token) {
    unlocked = false;
    await stopAndroid(); // uno de antes que ya no responde no deja encender otro
    try { await launchEmulator(); } catch { // a la segunda, desde cero; si también falla, se explica por qué
      await stopAndroid();
      await launchEmulator().catch(explainFailure);
    }
  }
  if (!unlocked) await unlockInstalls();
}
let emu = null;
async function launchEmulator() {
  if (closing) return new Promise(() => {}); // se está apagando la TV: no hay a quién avisarle
  const hw = hardware();
  const limit = android.firstBoot() ? 600 : 180; // segundos; el primer encendido prepara todo el sistema
  android.prepareAvd(hw);
  // lo que dice el emulador queda en un archivo, para saber qué pasó si no enciende
  const logFile = path.join(app.getPath('userData'), 'Diagnosticos', 'emulador.log');
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.openSync(logFile, 'w');
  // sin «detached»: separado de la TV, el emulador no hereda una consola oculta y Windows le abría una ventana negra
  emu = spawn(android.EMULATOR, android.emulatorArgs(hw), { windowsHide: true, stdio: ['ignore', out, out], env: android.emulatorEnv(hw) });
  fs.closeSync(out);
  let exited = false;
  emu.once('exit', () => { exited = true; }).once('error', () => { exited = true; });
  for (const start = Date.now(); Date.now() - start < limit * 1000;) {
    await sleep(1000);
    if (await isBooted()) return;
    if (closing) return new Promise(() => {});
    if (exited) throw new Error(emulatorFailure(fs.readFileSync(logFile, 'utf8')));
  }
  throw new Error('Android TV tardó demasiado en encender.');
}
function emulatorFailure(log) {
  if (/WHPX: Failed to setup partition/.test(log)) {
    // visto el 2026-12-13 con EA FC abierto: su antitrampas no deja crear máquinas virtuales nuevas (las que ya corrían siguieron)
    return 'Windows no dejó encender la TV virtual: la virtualización respondió «acceso denegado». Puede pasar con un juego abierto '
      + 'que tenga antitrampas (como EA FC): ciérralo y vuelve a abrir Mi Smart TV. Si no hay ninguno, reinicia el PC.';
  }
  const errors = log.split(/\r?\n/).filter((l) => /ERROR|FATAL/.test(l)).slice(-3).join('\n');
  return 'La TV virtual se cerró al encender.' + (errors ? `\n${errors}` : '');
}
async function explainFailure(error) {
  const problem = await android.virtualizationProblem();
  if (!problem) throw error;
  if (problem === 'bios') throw new Error('Este PC tiene la virtualización apagada en la BIOS (se llama VT-x en Intel y SVM en AMD). Actívala y vuelve a abrir la TV.');
  const { response } = await dialog.showMessageBox(win, {
    type: 'question', title: 'Mi Smart TV', message: 'Falta activar la virtualización de Windows', buttons: ['Activar', 'Ahora no'], cancelId: 1,
    detail: 'Android la necesita para funcionar. Windows te pedirá permiso de administrador y después hay que reiniciar el PC.',
  });
  const code = response === 0 ? await enableVirtualization() : 1;
  throw new Error(code === 0 || code === 3010 ? 'La virtualización quedó activada. Reinicia el PC y vuelve a abrir la TV.'
    : 'Android no puede encender mientras la virtualización de Windows esté desactivada.');
}

// El puerto del emulador contesta mientras siga abierto, aunque Android esté colgado.
const emulatorOpen = () => new Promise((resolve) => {
  const s = net.connect(android.PORT, '127.0.0.1', () => { s.destroy(); resolve(true); });
  s.on('error', () => resolve(false));
});
// Apaga Android del todo. Primero guarda lo pendiente en disco y se lo pide por las buenas; si no hace caso, lo cierra a la fuerza.
async function stopAndroid() {
  if (await emulatorOpen()) {
    if (await isBooted()) await adbQuick(['shell', 'sync']).catch(() => {});
    await adbQuick(['emu', 'kill']).catch(() => {});
    for (let i = 0; i < 40 && await emulatorOpen(); i++) await sleep(250);
    // solo el emulador que tiene tomado nuestro puerto: puede haber otros abiertos, de Android Studio
    if (await emulatorOpen()) await run(`powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort ${android.PORT} -State Listen | ForEach-Object { Get-Process -Id $_.OwningProcess } | Where-Object Name -like 'qemu-system*' | Stop-Process -Force"`).catch(() => {});
  } else if (emu?.exitCode === null) await run(`taskkill /T /F /PID ${emu.pid}`).catch(() => {}); // recién lanzado: todavía no abre su puerto
}
async function restartAndroid() {
  stopCast();
  closeAndroid();
  await stopAndroid();
  await startAndroid(); // si justo estaba encendiendo, ese intento ve que se apagó y parte de nuevo solo
}

ipcMain.handle('android:start', () => startAndroid());
ipcMain.handle('android:restart', () => restartAndroid());

// primera vez en un PC sin Android: se baja de Google cuando el usuario acepta su licencia, en el instalador o en la TV
ipcMain.handle('setup:missing', () => {
  const size = android.missingParts().reduce((sum, part) => sum + part.size, 0);
  return size && { size, accepted: android.licenseAccepted() };
});
ipcMain.handle('setup:install', () => android.install((progress) => send('setup:progress', progress)));

async function gpuName() {
  const { auxAttributes } = await app.getGPUInfo('complete').catch(() => ({}));
  // «ANGLE (NVIDIA, NVIDIA GeForce RTX 5060 (0x00002D05) Direct3D11 …)»
  return auxAttributes?.glRenderer?.match(/^ANGLE \([^,]+, (.+?) (?:\(0x|Direct3D)/)?.[1] ?? '';
}
ipcMain.handle('hw:get', async () => {
  const pc = android.thisPc();
  return { pc: { ...pc, gpu: await gpuName() }, options: android.hardwareOptions(pc), recommended: android.recommended(pc), current: hardware() };
});
ipcMain.handle('hw:set', async (_e, values) => {
  fs.writeFileSync(HARDWARE_FILE, JSON.stringify(android.validHardware(values, android.thisPc())));
  await restartAndroid();
});

// ---- Apps ----

let launching = false;
async function launchPackage(pkg, store) {
  if (launching) throw new Error('Espera a que termine de abrir la app anterior.');
  launching = true;
  wentHome = false;
  try {
    await startAndroid();
    const result = await launchApp(adbArgs, pkg, { onStarted: showAndroid, store });
    if (wentHome) toast('⚠️ La app se cerró sola al abrirse: puede que falle en esta TV o que detecte el emulador');
    return result;
  } catch (error) {
    closeAndroid();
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
ipcMain.handle('app:quit', () => win.close());
// store: es una app oficial; si no está instalada, se abre su página en Play Store
async function openApp(pkg, store) {
  if (!/^[\w.]+$/.test(pkg)) throw new Error('Paquete inválido');
  return launchPackage(pkg, store === true);
}
ipcMain.handle('android:launch', (_e, pkg, store) => openApp(pkg, store));

// La última lista queda guardada para mostrar las apps apenas abre la TV, mientras Android enciende
const APPS_FILE = path.join(app.getPath('userData'), 'apps.json');
const savedApps = () => { try { return JSON.parse(fs.readFileSync(APPS_FILE, 'utf8')); } catch { return null; } };
ipcMain.handle('android:savedApps', savedApps);
ipcMain.handle('android:apps', async () => {
  if (!(await isBooted())) return null; // Android apagado: no es lo mismo que no tener apps
  await adbArgs(['push', OWN_APK, '/data/local/tmp/mismarttv.apk']);
  const out = await adbArgs(['shell', 'CLASSPATH=/data/local/tmp/mismarttv.apk app_process / mismarttv.sinteclado.Apps']);
  // el teclado vacío es de la TV, no una app para abrir
  const apps = out.split(/\r?\n/).map((line) => line.split('\t')).filter((c) => c.length === 4 && c[0] !== OWN_PKG)
    .map(([pkg, version, label, png]) => ({ pkg, version, label, img: `data:image/png;base64,${png}` }))
    .sort((a, b) => a.label.localeCompare(b.label));
  fs.writeFileSync(APPS_FILE, JSON.stringify(apps));
  // el usuario quiere instalar sin restricciones: toda app suya puede instalar APKs (orígenes desconocidos)
  adbArgs(['shell', 'for p in $(pm list packages -3 | cut -d: -f2); do cmd appops set $p REQUEST_INSTALL_PACKAGES allow; done']).catch(() => {});
  return apps;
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
  if (action === 'uninstall') send('apps-changed');
});

// ---- Transmitir a otro aparato ----

// en la sala se sube por internet una imagen por persona: 4 Mb/s
const ROOM_VIDEO = { videoBitsPerSecond: 4e6 };

// Una sala se comparte de tres formas (way): por tu internet (ip), por un enlace de Cloudflare (url) o en tu red (lan).
// Por ip y lan escucha en un puerto fijo, para que el que se abrió a mano en el router sirva para todas las salas; por url
// escucha solo dentro del PC y de afuera se llega por el túnel.
const ROOM_PORT = 8098;
const ROOM_WAYS = ['ip', 'url', 'lan'];
// Abre el camino para entrar: devuelve el enlace, los avisos para el anfitrión y cómo cerrarlo. onCut: el túnel se cortó.
async function shareRoom({ code, port }, way, onCut) {
  if (way === 'url') {
    const link = await tunnel.openTunnel(port, onCut);
    return { link: `${link.url}/${code}`, notes: [], close: link.close };
  }
  const lanIp = await lanAddress(), home = `http://${lanIp}:${ROOM_PORT}/${code}`;
  if (way === 'lan') return { link: home, notes: ['Solo entra quien esté conectado a tu misma red, por wifi o cable.'] };
  const notes = [];
  // a la vez: sin UPnP, buscar el router tarda 2,5 s. Si después falla la IP pública, el puerto no queda abierto en el router
  const opening = router.openPort(ROOM_PORT).catch((error) => { notes.push(`⚠️ ${error.message}`); return null; });
  const ip = await router.publicIp().catch(async (error) => { await (await opening)?.close(); throw error; });
  const opened = await opening;
  if (opened) notes.push(`✅ Tu router abrió solo el puerto ${ROOM_PORT}.`);
  else {
    const gateway = await router.defaultGateway();
    notes.push(`⚠️ Tu router no abrió el puerto solo (no tiene UPnP o está apagado). Entra a su configuración${gateway ? ` (http://${gateway})` : ''} `
      + `y redirige el puerto TCP ${ROOM_PORT} a este PC (${lanIp}). Se hace una vez y sirve para todas las salas.`);
  }
  // el router no está directo en internet: otro router delante o la IP compartida del proveedor (CGNAT)
  if (opened?.external && opened.external !== ip) {
    notes.push(`⚠️ Tu router tiene la IP ${opened.external} y en internet se te ve como ${ip}: hay otro router delante o tu proveedor comparte la IP. Así, desde afuera no se puede entrar.`);
  }
  notes.push(`En tu casa entra con ${home}: muchos routers no dejan usar la IP pública desde adentro.`,
    'Quien tenga el enlace ve tu IP pública, y la conexión no va cifrada: no uses una contraseña que uses en otra parte.');
  return { link: `http://${ip}:${ROOM_PORT}/${code}`, notes, close: opened?.close };
}

let casting = null; // { name, link, room, server, viewers, audio, both, control, receiver, awake, share }
const showCast = () => send('cast:state', casting && { name: casting.name, link: casting.link, room: casting.room, viewers: casting.viewers.size, both: casting.both });

// both: el sonido sale allá y también en el PC; si no, solo allá
function startSound(c) {
  let first = true;
  return startAudio({ adb: adbArgs, adbSpawn, dup: c.both, onPcm(pcm) {
    // esta salida tiene su propio volumen (parte en 3 de 15) y Android recién se cambia a ella al empezar a mandar sonido
    if (first) adbQuick(['shell', FULL_VOLUME]).catch(() => {});
    first = false;
    send('cast:audio', pcm);
  } }).catch((error) => { toast(`⚠️ Se transmite sin sonido: ${error.message}`); return null; });
}

// Sirve para cualquier app: manda lo que se ve y se oye en Android. Cada aparato que mira pide el video por su cuenta;
// mientras haya alguno, el sonido sale allá y no en el PC, salvo que se pida en los dos lados (en la sala va siempre así: el
// anfitrión mira con los demás).
// room: { max, password, way } para una sala, con chat; sin room, el video es para la red de la casa.
async function openCast(name, ip, room) {
  await startAndroid();
  // la sala por url escucha solo dentro del PC; la de tu internet abre a cualquier dirección solo su puerto
  if (!room || room.way === 'lan') await allowInFirewall(process.execPath);
  if (room?.way === 'ip') await allowInFirewall(process.execPath, ROOM_PORT);
  if (room) stopCast(); // la de antes suelta el puerto fijo antes de abrir la nueva
  const c = { name, viewers: new Set(), both: Boolean(room) };
  const viewers = {
    onViewer(id, options) {
      c.viewers.add(id);
      send('cast:viewer', id, imageSource(), { ...options, ...(room && ROOM_VIDEO) });
      c.audio ??= startSound(c);
      if (casting === c) showCast();
    },
    onLeave(id, left) {
      c.viewers.delete(id);
      send('cast:viewer-left', id);
      if (casting === c) showCast();
      if (left) return;
      c.audio?.then((audio) => audio?.stop());
      c.audio = null;
    },
  };
  // Con el enlace de la casa también se maneja la TV (en la sala no: los invitados solo miran). Tiene su propia conexión con
  // Android, porque en el PC se puede estar en el menú.
  const remote = {
    input(events) {
      c.control ??= startControl({ adb: adbArgs, adbSpawn, onEnd: () => { c.control = null; } }).catch(() => { c.control = null; });
      c.control.then((control) => { for (const ev of events) if (ev?.t !== 'key' || REMOTE_KEYS.has(ev.code)) control?.input(ev); });
    },
    async apps() {
      const [top, home] = await Promise.all([topActivity(), homePackage()]);
      return { apps: savedApps() ?? [], open: !top.includes(`${home}/`) };
    },
    async open(pkg) { await openApp(pkg); send('android:app', pkg); },
  };
  if (!room) c.server = await serveTv({ ...viewers, remote });
  else {
    const url = room.way === 'url';
    c.server = await serveRoom({ max: room.max, password: room.password, ...viewers, onEvent: (event) => send('room:event', event),
      proxied: url, ...(!url && { host: '0.0.0.0', port: ROOM_PORT }) });
    try {
      c.share = await shareRoom(c.server, room.way, (why) => { if (casting === c) stopCast(`se cortó el enlace público (${why}).`); });
    } catch (error) {
      c.server.close();
      throw error;
    }
  }
  stopCast(); // una transmisión a la vez: la nueva reemplaza a la anterior
  c.awake = powerSaveBlocker.start('prevent-app-suspension');
  casting = c;
  c.link = room ? c.share.link : ip && `http://${ip}${c.server.path}`;
  c.room = room && { max: room.max, password: Boolean(room.password), way: room.way, notes: c.share.notes };
  showCast();
  return c;
}
function stopCast(why) {
  if (!casting) return;
  const c = casting;
  casting = null;
  powerSaveBlocker.stop(c.awake);
  c.receiver?.stop();
  c.control?.then((control) => control?.stop());
  c.server.close();
  // medio segundo para que a los de la sala les llegue «se cerró»; al apagar la TV no se espera, o quedaría abierto
  if (closing) c.share?.close?.();
  else setTimeout(() => c.share?.close?.(), 500);
  showCast();
  if (why) toast(`📡 ${c.name}: ${why}`);
}
ipcMain.handle('cast:devices', () => findDevices());
ipcMain.handle('cast:start', async (_e, { host, name }) => {
  if (!net.isIPv4(host)) throw new Error('Aparato inválido');
  const c = await openCast(String(name));
  try {
    const receiver = await castTo({ host }, (ip) => `http://${ip}${c.server.path}/tv`, (why) => { if (casting === c) stopCast(why); });
    if (casting === c) c.receiver = receiver;
    else receiver.stop(); // se canceló mientras conectaba
  } catch (error) {
    if (casting === c) stopCast();
    throw new Error(`${name} ${error.message}`);
  }
});
// por enlace: lo abre cualquier navegador de la red
ipcMain.handle('cast:link', async () => { await openCast('el enlace', await lanAddress()); });
ipcMain.handle('cast:stop', () => stopCast());
// que suene también en el PC, o solo allá: Android lo captura de otra forma, así que se le vuelve a pedir
ipcMain.handle('cast:both', async () => {
  const c = casting;
  if (!c) return;
  c.both = !c.both;
  showCast();
  const before = c.audio;
  (await before)?.stop();
  if (before && c.audio === before) c.audio = startSound(c);
});
ipcMain.on('cast:chunk', (_e, id, data) => casting?.server.write(id, data));
ipcMain.on('cast:started', (_e, id, time) => casting?.server.started?.(id, Number(time)));

// Sala: lo que se ve en la TV, con chat, para quien tenga el enlace. Dura mientras esté abierta.
ipcMain.handle('room:open', async (_e, { max, password, way } = {}) => {
  max = Number(max);
  if (!Number.isInteger(max) || max < 1 || max > MAX_PEOPLE) throw new Error('Cantidad de personas inválida');
  if (!ROOM_WAYS.includes(way)) throw new Error('Forma de compartir inválida');
  password = typeof password === 'string' && password.trim() ? password : '';
  if (password.length > LIMITS.password) throw new Error(`La contraseña puede tener hasta ${LIMITS.password} letras`);
  let shown = 0;
  if (way === 'url') {
    await tunnel.ensureCloudflared((part) => {
      if (Date.now() - shown < 500) return;
      shown = Date.now();
      toast(`⬇️ Preparando el enlace de Cloudflare (solo la primera vez)… ${Math.round(part * 100)} %`);
    });
  }
  await openCast('la sala', null, { max, password, way });
});
ipcMain.handle('room:say', (_e, text) => casting?.server.say?.(String(text)));
ipcMain.handle('clipboard:write', (_e, text) => clipboard.writeText(String(text)));
// pantalla inalámbrica de Windows (Miracast), para teles sin Google Cast: muestra el PC completo
ipcMain.handle('cast:wireless', () => shell.openExternal('ms-settings-connectabledevices:devicediscovery'));

// Android no instala APKs sin firma: si falla por eso, se firma con la debug.keystore y se reintenta
async function installApk(file) {
  await startAndroid();
  try {
    await adb(`install -r "${file}"`);
  } catch (e) {
    if (!/NO_CERTIFICATES|no signatures|not signed/i.test(e.message)) throw e;
    const bt = path.join(SDK, 'build-tools');
    // firmar usa las herramientas de desarrollo de Android, que solo están en los PC de desarrollo
    if (!fs.existsSync(bt)) throw new Error('Esta APK viene sin firma y Android no la acepta. Busca otra versión.');
    const apksigner = path.join(bt, fs.readdirSync(bt).sort().pop(), 'apksigner.bat');
    const signed = path.join(os.tmpdir(), `firmado-${Date.now()}.apk`);
    const ks = path.join(os.homedir(), '.android', 'debug.keystore');
    await run(`"${apksigner}" sign --ks "${ks}" --ks-pass pass:android --ks-key-alias androiddebugkey --out "${signed}" "${file}"`);
    try { await adb(`install -r "${signed}"`); } finally { fs.rmSync(signed, { force: true }); }
  }
  return path.basename(file);
}

// .apkm/.xapk/.apks son zips con piezas: base + la del procesador de la TV (+ idioma/pantalla, que no estorban)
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
  send('downloads', listDownloads());
}
function startJob(name) {
  jobs.delete(name);
  setJob(name, { state: 'descargando', progress: 0, error: '' });
  send('downloads-open');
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
    send('apps-changed');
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
ipcMain.handle('dl:delete', (_e, name) => { fs.rmSync(dlPath(name), { force: true }); jobs.delete(name); send('downloads', listDownloads()); });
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
const DOWNLOADS = app.getPath('downloads');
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

function openBrowser(url) {
  const w = new BrowserWindow({ parent: win, fullscreen: win.isFullScreen(), width: 1280, height: 720, autoHideMenuBar: true });
  w.webContents.setUserAgent(BROWSER_UA);
  w.webContents.on('before-input-event', (ev, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') { ev.preventDefault(); w.close(); }
  });
  w.loadURL(url);
}
ipcMain.handle('web:open', (_e, url) => {
  if (!/^https:\/\//.test(url)) throw new Error('URL inválida');
  openBrowser(url);
});

let closing = false;
app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 1280, height: 720, show: false, autoHideMenuBar: true, backgroundColor: '#0b0d12',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: false, // el preload lee la imagen directo de la memoria del emulador (pantalla.js)
      backgroundThrottling: false, // al transmitir, la imagen tiene que seguir aunque la TV esté minimizada
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  // fullscreen en el constructor no siempre tapa la barra de tareas en Windows
  win.once('ready-to-show', () => { win.setFullScreen(true); win.show(); });
  win.webContents.on('before-input-event', (_ev, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') win.setFullScreen(!win.isFullScreen());
  });
  // el botón de la barra dice «Pantalla completa» o «Salir de pantalla completa» según el estado real
  for (const ev of ['enter-full-screen', 'leave-full-screen']) win.on(ev, () => send('fullscreen', win.isFullScreen()));
  // cerrar la TV, con ⏻ o con la X, también apaga Android: oculto seguiría ocupando varios GB de memoria
  win.on('close', (ev) => {
    if (closing) return;
    ev.preventDefault();
    closing = true;
    stopCast();
    closeAndroid();
    win.hide();
    stopAndroid().finally(() => app.quit());
  });
  win.loadFile('index.html');
  watchDownloads();
  interceptDownloads();
  watchSystemDialogs();
  if (fs.existsSync(tunnel.EXE)) tunnel.closeOrphans(); // un enlace de una sala que quedó abierta si la TV se cerró de golpe
});
app.on('second-instance', () => { if (win && !closing) { win.restore(); focusTv(); } });
app.on('window-all-closed', () => app.quit());
