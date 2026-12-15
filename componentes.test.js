const test = require('node:test');
const assert = require('node:assert/strict');
const { hardwareOptions, recommended, validHardware, setIni, emulatorArgs, emulatorEnv, parseRunning } = require('./componentes');

const PC = (gb, threads) => ({ ram: gb * 1024, threads });

test('lo recomendado deja al PC la mayor parte de su memoria y de su procesador', () => {
  assert.deepEqual(recommended(PC(64, 24)), { ram: 8192, cores: 6, gpu: 'host', height: 1080 });
  assert.deepEqual(recommended(PC(16, 8)), { ram: 4096, cores: 4, gpu: 'host', height: 1080 });
  assert.deepEqual(recommended(PC(4, 2)), { ram: 2048, cores: 2, gpu: 'host', height: 1080 });
  for (const pc of [PC(4, 2), PC(8, 4), PC(16, 8), PC(32, 16), PC(64, 24)]) {
    const options = hardwareOptions(pc), best = recommended(pc);
    for (const key of Object.keys(best)) assert.ok(options[key].includes(best[key]), `${key} ${best[key]}`);
    assert.ok(Math.max(...options.cores) <= 6);
  }
});

test('lo guardado se respeta y lo inválido vuelve a lo recomendado', () => {
  const pc = PC(16, 8);
  assert.deepEqual(validHardware({ ram: 6144, cores: 2, gpu: 'swiftshader', height: 720 }, pc), { ram: 6144, cores: 2, gpu: 'swiftshader', height: 720 });
  // de un PC más grande, o dañado
  assert.deepEqual(validHardware({ ram: 16384, cores: 64, gpu: '-evil', height: '720' }, pc), recommended(pc));
  assert.deepEqual(validHardware(null, pc), recommended(pc));
});

test('cambia la configuración de la TV virtual sin tocar el resto', () => {
  const before = 'hw.lcd.width=1920\r\nhwxlcd.width=1\r\nhw.ramSize = 2\r\nimage.sysdir.1=a\\b\\\r\n';
  const after = setIni(before, { 'hw.lcd.width': 1280, 'hw.ramSize': '$&', 'hw.nuevo': 'sí' });
  assert.equal(after, 'hw.lcd.width=1280\r\nhwxlcd.width=1\r\nhw.ramSize=$&\r\nimage.sysdir.1=a\\b\\\nhw.nuevo=sí\n');
});

test('Android enciende siempre en frío, con la imagen protegida por clave', () => {
  const hw = recommended(PC(16, 8)), args = emulatorArgs(hw);
  for (const flag of ['-no-snapshot', '-no-window', '-grpc-use-token']) assert.ok(args.includes(flag), flag);
  assert.deepEqual(['-memory', '-cores', '-gpu'].map((flag) => args[args.indexOf(flag) + 1]), ['4096', '4', 'host']);
  assert.ok(args.every((a) => typeof a === 'string'));
  assert.equal(emulatorEnv(hw).ANDROID_EMU_MEDIA_DECODER_CUDA, '1');
  assert.equal(emulatorEnv({ ...hw, gpu: 'swiftshader' }).ANDROID_EMU_MEDIA_DECODER_CUDA, process.env.ANDROID_EMU_MEDIA_DECODER_CUDA);
});

test('reconoce solo el emulador de la TV entre los que estén abiertos', () => {
  const text = (name) => `avd.id=${name}\r\navd.name=${name}\r\ngrpc.token=abc/+9=\r\ngrpc.port=8580\r\n`;
  assert.deepEqual(parseRunning(text('MiSmartTV')), { port: 8580, token: 'abc/+9=' });
  assert.equal(parseRunning(text('Pixel_10_Pro_XL')), null);
  assert.equal(parseRunning(''), null);
});
