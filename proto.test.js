const test = require('node:test');
const assert = require('node:assert/strict');
const { num, bytes, parse } = require('./proto');

test('escribe y lee números grandes, textos y mensajes anidados', () => {
  const msg = Buffer.concat([num(1, 0), num(3, 1920), num(6, 2 ** 40 + 5), bytes(2, 'ñandú'), bytes(20, num(1, 7))]);
  const out = parse(msg);
  assert.deepEqual([out[1], out[3], out[6], out[2].toString(), parse(out[20])[1]], [0, 1920, 2 ** 40 + 5, 'ñandú', 7]);
});

test('salta los campos fijos de 4 y 8 bytes y no se cuelga con datos cortados', () => {
  // campo 1 de 8 bytes (giro de la pantalla), campo 2 de 4 bytes y después el ancho: lo que manda el emulador
  const msg = Buffer.concat([Buffer.from('0900000020000013c0', 'hex'), Buffer.from('1500000000', 'hex'), num(3, 1080)]);
  assert.deepEqual(parse(msg), { 3: 1080 });
  assert.doesNotThrow(() => parse(Buffer.from('0aff', 'hex')));
  assert.deepEqual(parse(Buffer.alloc(0)), {});
});
