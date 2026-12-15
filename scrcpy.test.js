const test = require('node:test');
const assert = require('node:assert/strict');
const { keyMsg, textMsgs, touchMsg, scrollMsg, inputMsgs, videoReader, avcCodec } = require('./mirror');

test('mensajes de control con el formato de scrcpy 4.1', () => {
  assert.equal(keyMsg(0, 4).toString('hex'), '0000' + '00000004' + '00000000' + '00000000');
  const touch = touchMsg(0, 10, 20, 1920, 1080);
  assert.equal(touch.length, 32);
  assert.equal(touch.toString('hex', 0, 10), '0200ffffffffffffffff'); // tipo, acción y puntero del mouse (-1)
  assert.deepEqual([touch.readInt32BE(10), touch.readInt32BE(14), touch.readUInt16BE(18), touch.readUInt16BE(20)], [10, 20, 1920, 1080]);
  assert.deepEqual([touch.readUInt16BE(22), touch.readInt32BE(24), touch.readInt32BE(28)], [0xffff, 1, 1]);
  assert.deepEqual([touchMsg(1, 0, 0, 1, 1).readUInt16BE(22), touchMsg(1, 0, 0, 1, 1).readInt32BE(28)], [0, 0]);
  const scroll = scrollMsg(1, 2, 1920, 1080, 0, -1);
  assert.equal(scroll.length, 21);
  assert.equal(scroll.readInt16BE(15), -2048); // una muesca: -1/16 en punto fijo
  assert.equal(scrollMsg(0, 0, 1, 1, 0, 99).readInt16BE(15), 32767);
});

test('el texto largo se parte en trozos de hasta 300 bytes sin cortar caracteres', () => {
  const msgs = textMsgs('ñ'.repeat(200)); // 400 bytes
  assert.deepEqual(msgs.map((m) => m.readUInt32BE(1)), [300, 100]);
  assert.equal(Buffer.concat(msgs.map((m) => m.subarray(5))).toString(), 'ñ'.repeat(200));
});

test('lee códec, sesión y paquetes aunque lleguen byte a byte', () => {
  const events = [];
  const read = videoReader({
    onCodec: (c) => events.push(['codec', c]),
    onSession: (w, h) => events.push(['sesión', w, h]),
    onPacket: (p) => events.push(['paquete', p.config, p.key, p.pts, p.data.toString('hex')]),
  });
  const stream = Buffer.from(
    '68323634' // h264
    + '80000000' + '00000780' + '00000438' // sesión 1920x1080
    + '4000000000000000' + '00000002' + 'abcd' // configuración
    + '2000000000000064' + '00000001' + 'ef', // cuadro clave, pts 100
    'hex');
  for (const byte of stream) read(Buffer.from([byte]));
  assert.deepEqual(events, [
    ['codec', 0x68323634], ['sesión', 1920, 1080], ['paquete', true, false, 0, 'abcd'], ['paquete', false, true, 100, 'ef'],
  ]);
});

test('códec para WebCodecs a partir del SPS', () => {
  assert.equal(avcCodec(Buffer.from('000000016742c01e' + 'ff', 'hex')), 'avc1.42c01e');
  assert.equal(avcCodec(Buffer.from('0000', 'hex')), 'avc1.42e01f');
});

test('eventos de la ventana: posición en fracciones y lo inválido se ignora', () => {
  const size = { w: 1920, h: 1080 };
  const [touch] = inputMsgs({ t: 'touch', action: 'down', x: 1, y: 0.5 }, size);
  assert.deepEqual([touch.readInt32BE(10), touch.readInt32BE(14)], [1919, 540]);
  assert.equal(inputMsgs({ t: 'touch', action: 'move', x: 2, y: -1 }, size)[0].readInt32BE(10), 1919); // fuera de la imagen: al borde
  assert.equal(inputMsgs({ t: 'key', code: 4, up: true }, size)[0].readUInt8(1), 1);
  assert.equal(inputMsgs({ t: 'text', text: 'hola' }, size).length, 1);
  for (const bad of [
    { t: 'touch', action: 'toString', x: 0, y: 0 }, { t: 'touch', action: 'down', x: NaN, y: 0 },
    { t: 'key', code: '4' }, { t: 'key', code: 9999 }, { t: 'text', text: 5 }, { t: 'otro' }, null,
  ]) assert.deepEqual(inputMsgs(bad, size), [], JSON.stringify(bad));
  assert.deepEqual(inputMsgs({ t: 'touch', action: 'down', x: 0, y: 0 }, { w: 0, h: 0 }), []); // aún sin imagen
});
