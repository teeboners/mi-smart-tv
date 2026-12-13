const test = require('node:test');
const assert = require('node:assert');
const { nextIndex } = require('./nav');

// fila superior de 3 tiles y una inferior de 2
const r = (x, y) => ({ x, y, w: 100, h: 60 });
const rects = [r(0, 0), r(120, 0), r(240, 0), r(0, 100), r(120, 100)];

test('navegación con flechas', () => {
  assert.strictEqual(nextIndex(rects, 0, 'right'), 1);
  assert.strictEqual(nextIndex(rects, 2, 'right'), 2); // borde: se queda
  assert.strictEqual(nextIndex(rects, 1, 'down'), 4);
  assert.strictEqual(nextIndex(rects, 2, 'down'), 4); // el más cercano abajo
  assert.strictEqual(nextIndex(rects, 3, 'up'), 0);
  assert.strictEqual(nextIndex(rects, 0, 'left'), 0);
});
