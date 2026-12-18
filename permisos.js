// Cambios en Windows que piden permiso de administrador: se hacen solo cuando hacen falta y Windows pregunta antes.
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const exec = (file, args) => new Promise((resolve) => {
  execFile(file, args, { windowsHide: true }, (error, out) => resolve({ code: error ? error.code ?? 1 : 0, out: String(out) }));
});

// El script viaja codificado para no pelear con las comillas. Devuelve su código de salida; si el usuario dice que no, 1.
async function runAsAdmin(script) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const { code } = await exec('powershell', ['-NoProfile', '-Command', '$ErrorActionPreference = "Stop"; '
    + `exit (Start-Process powershell -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile -EncodedCommand ${encoded}').ExitCode`]);
  return code;
}

// Al transmitir, el otro aparato lee el video de este PC y Windows bloquea lo que entra: se permite solo desde la red local.
// El nombre lleva una marca de la ruta, para saber si la regla es de este programa sin leer textos traducidos.
const psText = (s) => `'${s.replace(/'/g, "''")}'`;
function firewallRule(program) {
  const name = `Mi Smart TV (transmitir ${crypto.createHash('sha1').update(program.toLowerCase()).digest('hex').slice(0, 6)})`;
  // primero se quitan las de este programa: si alguna vez se rechazó el aviso de Windows, quedó una que bloquea y esa manda
  return { name, script: `Get-NetFirewallApplicationFilter -Program ${psText(program)} -ErrorAction SilentlyContinue | Get-NetFirewallRule | Remove-NetFirewallRule; `
    + `New-NetFirewallRule -DisplayName ${psText(name)} -Direction Inbound -Action Allow -Profile Any -RemoteAddress LocalSubnet -Program ${psText(program)}` };
}
async function allowInFirewall(program) {
  const { name, script } = firewallRule(program);
  const { code } = await exec('netsh', ['advfirewall', 'firewall', 'show', 'rule', `name=${name}`]);
  if (code !== 0) await runAsAdmin(script);
}

// 0 = listo; 3010 = listo, pero hay que reiniciar el PC
const enableVirtualization = () => runAsAdmin('dism /online /enable-feature /featurename:HypervisorPlatform /all /norestart; exit $LASTEXITCODE');

module.exports = { firewallRule, allowInFirewall, enableVirtualization };
