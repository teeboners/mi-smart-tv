const test = require('node:test');
const assert = require('node:assert/strict');
const { grpcFrame, grpcReader, imageRequest } = require('./pantalla');
const { parse } = require('./proto');

test('entrega solo el último aviso de cada tanda y junta los que llegan partidos', () => {
  const got = [];
  const read = grpcReader((m) => got.push(m.toString()));
  const [a, b, c] = ['uno', 'dos', 'tres'].map((t) => grpcFrame(Buffer.from(t)));
  read(Buffer.concat([a, b])); // llegaron dos cuadros juntos: el primero ya no existe
  read(c.subarray(0, 6));
  read(c.subarray(6));
  assert.deepEqual(got, ['dos', 'tres']);
});

test('pide RGBA con sus medidas y por memoria compartida, con la ruta en formato de archivo', () => {
  const req = parse(imageRequest({ file: 'C:\\Temp\\tv.raw', height: 720 }));
  const transport = parse(req[6]);
  assert.deepEqual([req[1], req[3], req[4], transport[1], transport[2].toString()], [1, 1280, 720, 1, 'file:///C:/Temp/tv.raw']);
});
