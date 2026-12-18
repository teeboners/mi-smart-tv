const test = require('node:test');
const assert = require('node:assert/strict');
const { firewallRule } = require('./permisos');

test('la regla del firewall es solo para este programa y para la red local', () => {
  const { name, script } = firewallRule("C:\\Users\\O'Brien\\Mi Smart TV.exe");
  assert.match(name, /^Mi Smart TV \(transmitir [0-9a-f]{6}\)$/);
  assert.ok(script.includes("-Program 'C:\\Users\\O''Brien\\Mi Smart TV.exe'"), 'las comillas de la ruta van escapadas');
  assert.match(script, /-Direction Inbound -Action Allow .*-RemoteAddress LocalSubnet/);
  assert.equal(firewallRule('C:\\A.exe').name, firewallRule('c:\\a.EXE').name);
  assert.notEqual(firewallRule('C:\\A.exe').name, firewallRule('C:\\B.exe').name);
});

test('la sala por internet abre a cualquier dirección solo su puerto, y ninguna regla borra a la otra', () => {
  const home = firewallRule('C:\\A.exe'), room = firewallRule('C:\\A.exe', 8098);
  assert.match(room.name, /^Mi Smart TV \(sala [0-9a-f]{6}\)$/);
  assert.notEqual(room.name, home.name);
  assert.match(room.script, /-Direction Inbound -Action Allow -Profile Any -Protocol TCP -LocalPort 8098 -RemoteAddress Any -Program 'C:\\A\.exe'$/);
  // solo se quitan los bloqueos que deja Windows al rechazar su aviso, y la regla con el mismo nombre
  for (const { name, script } of [home, room]) {
    assert.match(script, /Get-NetFirewallRule \| Where-Object Action -eq 'Block' \| Remove-NetFirewallRule; /);
    assert.ok(script.includes(`Remove-NetFirewallRule -DisplayName '${name}' -ErrorAction SilentlyContinue; `));
  }
});
