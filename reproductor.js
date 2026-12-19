// Lo que comparten tv.html y sala.html, que lo llevan adentro (loadPage, en navegador.js). Corre en el aparato que mira, que
// puede ser una tele o un teléfono viejo: solo sintaxis de 2018, sin «?.» ni «??» (una prueba lo revisa).

const base = location.pathname.replace(/\/+$/, '');
async function api(path, data) {
  const res = await fetch(base + path, data && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
    .catch(() => { throw new Error('No hay conexión con la TV.'); });
  const answer = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(answer.error || 'La TV no responde: puede que haya dejado de transmitir.');
  return answer;
}

// Muestra en un <video> lo que manda la TV, en vivo y en cualquier navegador.
// - Casi todos arman el video en la página (MediaSource; en el iPhone, ManagedMediaSource desde iOS 17.1) con lo que llega
//   por una sola conexión: va medio segundo detrás.
// - Los iPhone anteriores solo leen HLS: el mismo video por trozos, unos 5 segundos detrás. También se usa si lo primero no
//   anduvo y el navegador trae HLS.
// onCut(error) avisa que la imagen se cortó sola; no se llama al usar stop(). error.gone: el enlace ya no existe.
function livePlayer(v, onCut) {
  const TYPE = 'video/mp4; codecs="avc1.640029,mp4a.40.2"';
  let Source = [self.MediaSource, self.ManagedMediaSource].filter((S) => S && S.isTypeSupported(TYPE))[0];
  const hls = v.canPlayType('application/vnd.apple.mpegurl') !== '';
  const HOLD = 2; // trozos que junta antes de partir: con uno solo se frenaría esperando el segundo
  const BLIND = 25; // trozos seguidos que recibe sin poder mostrarlos antes de darse por vencido
  let job = null, goal = 0.15, piece = 0, usual = 0.15;

  const last = () => v.buffered.length - 1;
  const edge = () => (v.buffered.length ? v.buffered.end(last()) : 0);
  // lo que ya llegó y todavía no se muestra, en segundos
  const ahead = () => edge() - v.currentTime;
  // al día: deja solo el margen, sin caer en un hueco (lo que se saltó durante una pausa)
  function resync() {
    if (v.buffered.length) v.currentTime = Math.max(v.buffered.start(last()), edge() - piece - goal);
    usual = goal;
  }

  // margin: lo que quedaba por mostrar justo al llegar un trozo nuevo. Con mucho va atrasado, y acelera sin que se note;
  // con casi nada está por frenarse, y afloja. Cada freno sube el margen que busca (goal), que después baja de a poco. Los
  // ajustes finos siguen el promedio (usual), no cada atraso suelto de la red: así todos los que miran quedan parejos.
  function steer(margin) {
    const stuck = v.readyState < 3 && v.currentTime < v.buffered.start(last());
    if (stuck || margin > goal + 3) return resync();
    let rate = v.playbackRate;
    usual += (margin - usual) / 8;
    if (margin > goal + 1) rate = 1.5;
    else if (margin > goal + 0.3) rate = 1.1;
    else if (margin < goal / 3) rate = 0.95;
    else if (usual > goal + 0.08) rate = 1.04;
    else if (rate > 1 ? usual < goal + 0.02 : usual >= goal) rate = 1;
    if (rate !== v.playbackRate) v.playbackRate = rate;
    goal = Math.max(0.15, goal - 0.001);
  }
  v.addEventListener('waiting', () => { if (job && job.started && !v.paused && !v.seeking) goal = Math.min(1, goal + 0.1); });

  // Cajas MP4 enteras: cada trozo se agrega completo, aunque la red lo entregue en pedazos
  function splitter() {
    let pending = new Uint8Array(0);
    return (chunk) => {
      const all = new Uint8Array(pending.length + chunk.length), parts = [];
      all.set(pending);
      all.set(chunk, pending.length);
      const view = new DataView(all.buffer);
      let start = 0;
      for (let at = 0; at + 8 <= all.length;) {
        const end = at + view.getUint32(at), type = view.getUint32(at + 4);
        if (end < at + 8) throw new Error('El video llegó dañado.');
        if (end > all.length) break;
        at = end;
        if (type === 0x6d6f6f76 || type === 0x6d646174) { parts.push(all.slice(start, end)); start = end; } // moov o mdat
      }
      pending = all.slice(start);
      return parts;
    };
  }

  const unreadable = () => Object.assign(new Error('Este navegador no pudo leer el video.'), { unreadable: true });
  async function feed(mine, url) {
    const source = new Source(), split = splitter(), waiting = [];
    const opened = new Promise((resolve, reject) => {
      source.addEventListener('sourceopen', resolve, { once: true });
      setTimeout(() => reject(unreadable()), 8000);
    });
    opened.catch(() => {}); // si la TV no contesta antes, el error que cuenta es ese
    v.disableRemotePlayback = true; // sin esto, Safari no abre ManagedMediaSource
    const address = URL.createObjectURL(source);
    v.src = address;
    const answer = await fetch(url, { signal: mine.cut.signal, credentials: 'same-origin' });
    if (!answer.ok) throw Object.assign(new Error('La TV ya no está transmitiendo con este enlace.'), { gone: true });
    await opened;
    URL.revokeObjectURL(address);
    const buffer = source.addSourceBuffer(TYPE), reader = answer.body.getReader();
    source.duration = Infinity;
    const change = (action) => new Promise((resolve, reject) => {
      buffer.onupdateend = resolve;
      buffer.onerror = () => reject(unreadable());
      action();
    });
    for (;;) {
      const got = await reader.read();
      if (job !== mine) return reader.cancel();
      if (got.done) throw Object.assign(new Error('La TV dejó de transmitir.'), { gone: true });
      waiting.push.apply(waiting, split(got.value));
      if (!mine.started && waiting.length <= HOLD) continue; // la cabecera y los primeros trozos
      while (waiting.length) {
        const part = waiting.shift();
        // en pausa no junta video sin límite: lo salta, y al seguir se pone al día
        if (v.paused && mine.started && ahead() > 5) continue;
        const before = edge();
        await change(() => buffer.appendBuffer(part));
        if (job !== mine) return reader.cancel();
        if (edge() > before && before) { piece = edge() - before; if (mine.started) steer(before - v.currentTime); }
        if (!mine.started && !waiting.length) { mine.started = true; resync(); }
        mine.blind = v.readyState < 3 && !v.paused ? mine.blind + 1 : 0;
        if (mine.blind > BLIND) throw unreadable();
        if (v.buffered.length && v.currentTime - v.buffered.start(0) > 20) await change(() => buffer.remove(0, v.currentTime - 10));
      }
    }
  }

  function stop() {
    if (!job) return;
    job.cut.abort();
    job = null;
    v.removeAttribute('src');
    v.load();
  }
  function cut(mine, error) {
    if (job !== mine) return;
    stop();
    if (error.unreadable && hls) Source = null; // el próximo intento, con HLS
    onCut(error.name === 'TypeError' ? new Error('Se perdió la conexión con la TV.') : error);
  }
  v.addEventListener('error', () => { if (job && v.error) cut(job, Source ? unreadable() : new Error('Se cortó la imagen.')); });

  return {
    // url: el camino del video, sin terminación. Hay que llamarlo dentro de un toque o clic para que parta con sonido
    start(url) {
      stop();
      const mine = job = { cut: self.AbortController ? new AbortController() : { abort() {} }, started: false, blind: 0 };
      v.playbackRate = 1;
      if (Source) feed(mine, url + '.mp4').catch((error) => cut(mine, error));
      else if (hls) v.src = url + '/tv.m3u8';
      else {
        job = null;
        return Promise.reject(new Error('Este navegador es muy antiguo para mostrar la imagen. Actualízalo o usa otro.'));
      }
      return v.play();
    },
    stop, resync, ahead,
    on: () => Boolean(job),
    exact: () => Boolean(Source), // con HLS no se sabe cuánto va detrás
  };
}
