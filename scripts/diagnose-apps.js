// Explicit manual check: opens each installed app, without clearing data or reinstalling.
const fs = require('node:fs');
const path = require('node:path');
const { createAdb, launchApp } = require('../android-launcher');

async function main() {
  const sdk = process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk');
  const adb = createAdb(path.join(sdk, 'platform-tools', 'adb.exe'), 'emulator-5580');
  if (await adb(['shell', 'getprop', 'sys.boot_completed']) !== '1') throw new Error('Abre Mi Smart TV y espera a que termine de encender.');
  const config = {};
  for (const prop of ['ro.build.version.release', 'ro.product.cpu.abilist', 'ro.dalvik.vm.native.bridge']) {
    config[prop] = await adb(['shell', 'getprop', prop]);
  }
  config.pageSize = await adb(['shell', 'getconf', 'PAGE_SIZE']);
  const packages = (await adb(['shell', 'pm', 'list', 'packages', '-3'])).split(/\r?\n/)
    .map((line) => line.replace(/^package:/, '').trim()).filter(Boolean);
  const apps = [];
  for (const pkg of packages) {
    try {
      const result = await launchApp(adb, pkg);
      apps.push({ pkg, ...result });
      console.log(`ABRE: ${pkg}`);
    } catch (error) {
      apps.push({ pkg, opened: false, error: error.message, detail: error.detail || '' });
      console.log(`FALLA: ${pkg}\n${error.message}`);
    }
  }
  const directory = path.join(__dirname, '..', 'diagnostico');
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'launcher-check.json');
  fs.writeFileSync(file, JSON.stringify({ time: new Date().toISOString(), config, apps,
    limits: 'Comprueba el arranque durante 4 segundos. No verifica activación, cuentas ni reproducción.' }, null, 2));
  console.log(`Informe: ${file}`);
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
