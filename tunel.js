// Enlace público y temporal para la sala: un «quick tunnel» de Cloudflare (trycloudflare.com), gratis y sin cuenta.
// No abre puertos en el router: cloudflared sale hacia Cloudflare y trae de vuelta a quien entra. Al cerrarlo, el enlace
// deja de existir. Cloudflare lo ofrece para probar, sin garantía de que esté siempre disponible.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

// Versión fija, con la SHA-256 que Cloudflare publica en sus notas: una nueva podría cambiar lo que escribe al abrir.
const VERSION = '2026.11.2', SIZE = 55470800, SHA256 = '555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113';
const DOWNLOAD = `https://github.com/cloudflare/cloudflared/releases/download/${VERSION}/cloudflared-windows-amd64.exe`;
const DIR = path.join(process.env.LOCALAPPDATA, 'MiSmartTV', 'cloudflared');
// Con nombre propio: así se cierra uno que quedó abierto sin tocar el cloudflared que el PC use para otra cosa.
const EXE = path.join(DIR, `tunel-mismarttv-${VERSION}.exe`);

// Se baja la primera vez que se crea una sala (53 MB). onProgress recibe la fracción bajada, de 0 a 1.
async function ensureCloudflared(onProgress) {
  if (fs.existsSync(EXE)) return;
  fs.mkdirSync(DIR, { recursive: true });
  const part = `${EXE}.parcial`;
  const res = await fetch(DOWNLOAD).catch(() => null);
  if (!res?.ok) throw new Error('No se pudo bajar lo necesario para el enlace público. Revisa internet y vuelve a intentarlo.');
  const hash = crypto.createHash('sha256');
  let got = 0;
  await pipeline(Readable.fromWeb(res.body), async function* (chunks) {
    for await (const chunk of chunks) { got += chunk.length; hash.update(chunk); onProgress(Math.min(got / SIZE, 1)); yield chunk; }
  }, fs.createWriteStream(part)).catch((error) => {
    // así avisa fetch que se cortó; los errores del disco salen tal cual
    throw error instanceof TypeError ? new Error('Se cortó la descarga del enlace público. Vuelve a intentarlo.') : error;
  });
  if (hash.digest('hex') !== SHA256) {
    fs.rmSync(part, { force: true });
    throw new Error('Lo bajado para el enlace público llegó dañado. Vuelve a intentarlo.');
  }
  fs.renameSync(part, EXE);
}

// Uno que quedó abierto (la TV se cerró de golpe) apunta a un puerto que después puede usar otro programa.
const closeOrphans = () => new Promise((resolve) => execFile('taskkill', ['/F', '/IM', path.basename(EXE)], { windowsHide: true }, () => resolve()));

// Su carpeta de usuario es la propia: si el PC tiene un túnel configurado (~/.cloudflared/config.yml), el rápido no
// abriría, y así tampoco se toca esa configuración.
async function startCloudflared(port) {
  await closeOrphans();
  return spawn(EXE, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`],
    { windowsHide: true, env: { ...process.env, HOME: DIR, USERPROFILE: DIR } });
}

// Al abrir, cloudflared escribe primero el enlace y después «Registered tunnel connection», cuando ya recibe visitas.
// Sus errores nombran su API (https://api.trycloudflare.com/tunnel), que no es el enlace.
const LINK = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/;
const READY = /Registered tunnel connection/;

// Se cumple con { url, close } cuando el enlace ya funciona. onEnd avisa si después se corta solo (sin internet, o
// Cloudflare lo cerró); cerrarlo con close() no avisa.
async function openTunnel(port, onEnd, start = startCloudflared) {
  const proc = await start(port);
  return new Promise((resolve, reject) => {
    const log = [];
    let url = null, state = 'abriendo', rest = '';
    const limit = setTimeout(() => end('Cloudflare no respondió a tiempo.'), 45000);
    function end(why) {
      if (state === 'cerrado') return;
      const was = state;
      state = 'cerrado';
      clearTimeout(limit);
      proc.kill();
      if (was === 'abriendo') reject(new Error(`No se pudo crear el enlace público: ${why}`));
      else if (why) onEnd(why);
    }
    // las líneas pueden llegar partidas en dos trozos
    function read(chunk) {
      const lines = (rest + chunk).split(/\r?\n/);
      rest = lines.pop();
      for (const line of lines) {
        if (/\b(ERR|error|failed)\b/i.test(line)) log.push(line.replace(/^\S+\s+\w{3}\s+/, '').slice(0, 200));
        url ??= line.match(LINK)?.[0];
        if (url && state === 'abriendo' && READY.test(line)) {
          state = 'abierto';
          clearTimeout(limit);
          resolve({ url, close: () => end('') });
        }
      }
    }
    proc.stdout.on('data', read);
    proc.stderr.on('data', read);
    proc.on('error', (error) => end(error.message));
    proc.on('exit', () => end(log.at(-1) ?? 'cloudflared se cerró. Revisa internet y vuelve a intentarlo.'));
  });
}

module.exports = { EXE, ensureCloudflared, closeOrphans, openTunnel };
