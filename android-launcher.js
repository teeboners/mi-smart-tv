const { execFile } = require('node:child_process');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createAdb(executable, serial, timeout = 30000) {
  return (args) => new Promise((resolve, reject) => {
    execFile(executable, ['-s', serial, ...args], {
      windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error) reject(new Error([stdout, stderr, error.message].filter(Boolean).join('\n').trim()));
      else resolve(stdout.trim());
    });
  });
}

function componentFrom(output, pkg) {
  return output.split(/\r?\n/).map((line) => line.trim())
    .find((line) => line.startsWith(`${pkg}/`) && /^[\w.$]+\/[\w.$]+$/.test(line));
}

// Select only this app's new Java crash. Old crashes must not taint a later launch.
function crashFor(log, pkg, since) {
  const lines = log.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes(`Process: ${pkg}, PID:`)) continue;
    const stamp = Number(lines[i].trim().split(/\s+/)[0]);
    if (!Number.isFinite(stamp) || stamp < since) continue;
    const pid = lines[i].match(/PID:\s*(\d+)/)?.[1];
    return lines.slice(Math.max(0, i - 1)).filter((line) => {
      const fields = line.trim().split(/\s+/);
      return fields[1] === pid && line.includes('AndroidRuntime');
    }).join('\n');
  }
  return '';
}

function crashMessage(crash) {
  if (/UnsatisfiedLinkError|dlopen failed/.test(crash)) {
    return 'La app se cerró al cargar una biblioteca nativa. Esta versión del APK falla en esta TV virtual. Prueba una versión compatible del proveedor; cambiar los permisos no corrige este error.';
  }
  if (/SecurityException/.test(crash)) return 'Android rechazó una operación de la app. Revisa el permiso indicado en el detalle del error.';
  return 'La app se cerró durante el arranque. Revisa el detalle del error o prueba otra versión compatible del proveedor.';
}

async function launchApp(adb, pkg, { sleep = wait, observeMs = 4000 } = {}) {
  if (!/^[\w]+(?:\.[\w]+)+$/.test(pkg)) throw new Error('Paquete inválido');
  let component;
  for (const category of ['LEANBACK_LAUNCHER', 'LAUNCHER']) {
    const resolved = await adb(['shell', 'cmd', 'package', 'resolve-activity', '--brief',
      '-a', 'android.intent.action.MAIN', '-c', `android.intent.category.${category}`, '-p', pkg]);
    component = componentFrom(resolved, pkg);
    if (component) break;
  }
  if (!component) throw new Error('Esta app no tiene una pantalla de inicio disponible. Comprueba que siga instalada y que sea una app completa.');

  // Use the device clock: the emulator and Windows can have different dates.
  const since = Number(await adb(['shell', 'date', '+%s'])) || Infinity;
  const output = await adb(['shell', 'am', 'start', '-W', '-a', 'android.intent.action.MAIN', '-n', component]);
  if (/Error:|Error type \d|Exception|Status:\s*(?!ok\b)\S+/i.test(output)) {
    throw new Error(`Android no pudo abrir la app:\n${output}`);
  }
  let pid = '';
  for (let elapsed = 0; elapsed < observeMs; elapsed += 1000) {
    await sleep(1000);
    const crash = crashFor(await adb(['logcat', '-b', 'crash', '-d', '-t', '200', '-v', 'epoch']), pkg, since);
    if (crash) {
      const error = new Error(crashMessage(crash));
      error.detail = crash;
      error.component = component;
      throw error;
    }
    pid = await adb(['shell', 'pidof', pkg]).catch(() => '');
  }
  if (!pid) throw new Error('La app terminó antes de mostrar su pantalla. Puede requerir otra versión compatible; no se encontró un error Java reciente.');
  return { opened: true, component };
}

module.exports = { createAdb, componentFrom, crashFor, launchApp };
