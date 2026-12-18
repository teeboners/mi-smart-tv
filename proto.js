// Protobuf mínimo: solo los campos de número y de bytes que usan el emulador (pantalla.js) y Google Cast (cast.js).
function varint(n) {
  const out = [];
  for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128);
  return Buffer.from([...out, n]);
}
const num = (field, n) => Buffer.concat([varint(field << 3), varint(n)]);
const bytes = (field, data) => {
  const b = Buffer.from(data);
  return Buffer.concat([varint((field << 3) | 2), varint(b.length), b]);
};

// { número de campo: valor }. Los de bytes quedan como Buffer; los de 4 y 8 bytes fijos se saltan.
function parse(buf) {
  const fields = {};
  let at = 0;
  const read = () => {
    let n = 0, weight = 1, b;
    do { b = buf[at++]; n += (b & 127) * weight; weight *= 128; } while (b & 128);
    return n;
  };
  while (at < buf.length) {
    const tag = read(), field = Math.floor(tag / 8), type = tag & 7;
    if (type === 0) fields[field] = read();
    else if (type === 2) { const size = read(); fields[field] = buf.subarray(at, at + size); at += size; }
    else at += type === 1 ? 8 : 4;
  }
  return fields;
}

module.exports = { num, bytes, parse };
