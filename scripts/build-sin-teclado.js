// Compila lo propio de Android (carpeta android/: el teclado vacío y el lector de apps) a android/sin-teclado.apk,
// con las herramientas del SDK y el JDK del PATH.
// Uso: node scripts/build-sin-teclado.js
const { execFileSync, execSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SDK = process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk');
const newest = (dir) => path.join(dir, fs.readdirSync(dir).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).pop());
const BT = newest(path.join(SDK, 'build-tools'));
const JAR = path.join(newest(path.join(SDK, 'platforms')), 'android.jar');
const SRC = path.join(__dirname, '..', 'android');
const OUT = path.join(SRC, 'sin-teclado.apk');

// los .bat de build-tools solo corren a través de cmd, que necesita las rutas entre comillas
const run = (file, args) => (file.endsWith('.bat')
  ? execSync([file, ...args].map((a) => `"${a}"`).join(' '), { stdio: 'inherit' })
  : execFileSync(file, args, { stdio: 'inherit' }));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sin-teclado-'));
try {
  run('javac', ['-source', '8', '-target', '8', '-nowarn', '-Xlint:-options', '-bootclasspath', JAR, '-d', tmp,
    ...['SinTeclado.java', 'Apps.java'].map((f) => path.join(SRC, f))]);
  run(path.join(BT, 'd8.bat'), ['--release', '--lib', JAR, '--min-api', '26', '--output', tmp,
    ...['SinTeclado.class', 'Apps.class'].map((f) => path.join(tmp, 'mismarttv', 'sinteclado', f))]);
  run(path.join(BT, 'aapt2.exe'), ['compile', '--dir', path.join(SRC, 'res'), '-o', path.join(tmp, 'res.zip')]);
  run(path.join(BT, 'aapt2.exe'), ['link', '-o', path.join(tmp, 'base.apk'), '-I', JAR, '--manifest', path.join(SRC, 'AndroidManifest.xml'),
    '--min-sdk-version', '26', '--target-sdk-version', '36', '--version-code', '1', '--version-name', '1.0', path.join(tmp, 'res.zip')]);
  run('jar', ['--update', '--file', path.join(tmp, 'base.apk'), '--no-manifest', '--no-compress', '-C', tmp, 'classes.dex']);
  run(path.join(BT, 'zipalign.exe'), ['-f', '-p', '4', path.join(tmp, 'base.apk'), path.join(tmp, 'aligned.apk')]);
  run(path.join(BT, 'apksigner.bat'), ['sign', '--ks', path.join(os.homedir(), '.android', 'debug.keystore'), '--ks-pass', 'pass:android',
    '--ks-key-alias', 'androiddebugkey', '--v4-signing-enabled', 'false', '--out', OUT, path.join(tmp, 'aligned.apk')]);
  console.log('Listo:', OUT);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
