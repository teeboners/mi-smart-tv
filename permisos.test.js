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
