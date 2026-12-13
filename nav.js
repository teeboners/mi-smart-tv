// Navegación tipo control remoto: elige el rectángulo más cercano en la dirección pulsada.
function nextIndex(rects, cur, dir) {
  const c = rects[cur], cx = c.x + c.w / 2, cy = c.y + c.h / 2;
  let best = -1, bestScore = Infinity;
  rects.forEach((r, i) => {
    if (i === cur) return;
    const dx = r.x + r.w / 2 - cx, dy = r.y + r.h / 2 - cy;
    const along = { left: -dx, right: dx, up: -dy, down: dy }[dir];
    if (along <= 0) return;
    const score = along + 2 * Math.abs(dir === 'left' || dir === 'right' ? dy : dx);
    if (score < bestScore) { bestScore = score; best = i; }
  });
  return best === -1 ? cur : best;
}

if (typeof module !== 'undefined') module.exports = { nextIndex };
