# Usar Mi Smart TV

1. Ábrela con el acceso directo **Mi Smart TV**. Tus apps se ven enseguida; Android termina de encender en unos 15 segundos. Si eliges una app antes, se abre apenas esté listo.
2. La app se ve dentro de la ventana. El mouse toca y desliza, la rueda desplaza y escribes con tu teclado (Ctrl+V pega). **Esc** o **clic derecho** = Atrás.
3. La barra de arriba tiene **Atrás**, flechas y **OK**, **Transmitir**, **Pantalla completa** (también F11), **Volver a la TV** (la app queda abierta) y **Cerrar app**. Se esconde sola; para verla, lleva el mouse al borde de arriba.
4. **Clic derecho** (o la tecla Menú) sobre una app de **Mis apps** abre su menú: abrir, transmitir, forzar cierre, borrar datos y desinstalar (estas dos piden confirmación).
5. Al cerrar la ventana, con ⏻ o con la X, también se apaga Android.

## Apps oficiales

YouTube, YouTube Music, Spotify, Twitch y Kick se instalan desde Play Store. La primera vez que abras una, Play Store pide entrar con una cuenta de Google. Cuando la app está instalada, su botón la abre directamente y también aparece en **Mis apps**.

## Transmitir

Funciona con cualquier app: manda la imagen y el sonido de Android. En el PC se puede seguir mirando, usar el menú, abrir otra app o minimizar la ventana. El enlace aparece en una tarjeta en la esquina, que se esconde cuando se conecta el primer aparato; **📡** la muestra de nuevo.

- **Navegador (iPad, iPhone, Android, PC, otra tele):** elige **Verlo en un navegador** y abre en el otro aparato el enlace que muestra la TV. Sirve cualquier navegador y va unos 0,6 s detrás. El código cambia cada vez y deja de servir al detener la transmisión.
- **Chromecast, Google TV o tele con Google Cast:** aparece en la lista si está encendida y en la misma red. Va unos 2 segundos detrás.
- **Miracast:** abre el panel de pantallas inalámbricas de Windows, que muestra el PC completo.

El sonido sale solo en el otro aparato. Para oírlo también en el PC, usa **🔈 Que suene aquí también** en la tarjeta; algunas apps no dejan que su sonido salga por los dos lados, y ahí se oye solo en el PC.

La primera vez, Windows pide permiso de administrador para dejar entrar conexiones de la red local; sin eso el otro aparato no puede leer la imagen. Si igual no empieza, revisa que ambos estén en la misma red y que el router no separe el Wi-Fi del cable.

### Manejar la TV desde el otro aparato

La página del enlace es también el control. En vertical, los botones van debajo de la imagen; en horizontal, arriba. En pantalla completa, y en un teléfono acostado, se esconden solos y vuelven al tocar la imagen.

| Botón | Qué hace |
| --- | --- |
| ⏯ ⏪ ⏩ | Pausa, sigue, retrocede y adelanta **la app de la TV**: al pausar no te pierdes nada. Si una app no obedece estos botones, toca los suyos en la imagen. |
| ⏹ | Pausa la app y deja de verse en ese aparato. |
| ⛶ | Pantalla completa. En el iPhone solo puede agrandarse el video, con los botones de Apple; su pausa también pausa la app. |
| Atrás, flechas, OK | Como un control remoto. Al dejarlos apretados se repiten. |
| Escribir | Manda un texto a la app: toca primero dónde va. |
| Apps | Abre otra app de **Mis apps**. |
| Sonido | Silencia ese aparato. El volumen se cambia con sus propios botones. |

La imagen también se toca, como la pantalla de un teléfono, y en un PC sirven el mouse y el teclado, igual que en la ventana de la TV.

Quien tenga este enlace ve tu TV y la maneja: es para tus aparatos. Para invitar a otras personas está la sala, donde solo miran.

### Sala con chat

Para ver junto con otras personas: **Transmitir → Sala con chat**. Eliges cómo entran, cuántas personas pueden hacerlo (hasta 10, sin contarte) y, si quieres, una contraseña. La TV muestra el enlace para copiarlo y mandarlo.

| Cómo entran | Enlace | Qué hace falta |
| --- | --- | --- |
| **Por tu internet** | `http://TU-IP-PÚBLICA:8098/código` | Directo a tu PC, desde cualquier lugar. Windows pide permiso de administrador para abrir el puerto 8098 a internet (solo ese y solo para la TV). Si el router tiene UPnP, la TV abre el puerto sola; si no, dice cómo redirigir el puerto TCP 8098 a tu PC en la configuración del router, una vez para todas las salas. No sirve si tu proveedor comparte la IP (CGNAT): la TV lo avisa si lo detecta. |
| **Por un enlace de Cloudflare** | `https://….trycloudflare.com/código` | Desde cualquier lugar, sin tocar el router y también con CGNAT. La primera vez se bajan 53 MB (`cloudflared`). Es gratis y sin cuenta, pero Cloudflare no promete que siempre esté disponible. |
| **En tu red** | `http://IP-DE-TU-PC:8098/código` | Solo quienes estén en tu wifi o cable. Windows pide permiso la primera vez. |

Por tu internet y en tu red la conexión va por `http`, sin cifrar: no uses una contraseña que uses en otra parte. Por tu internet, además, quien tenga el enlace ve tu IP pública. Desde tu propia casa, entra con el enlace de la red que muestra la TV: muchos routers no dejan usar la IP pública desde adentro.

- Quien abre el enlace escribe su nombre (y la contraseña, si pusiste una) y ve lo mismo que tú, con sonido. Tú sigues oyendo en el PC. Una app puede no dejar grabar su sonido (suelen ser las de películas con protección, que tampoco dejan ver su imagen): en la sala se ve sin sonido.
- **Chat:** con el botón 💬, arriba en el menú y en la barra de la app. Con el chat cerrado, los mensajes aparecen como aviso.
- **Al día con el anfitrión:** la página del invitado muestra cuánto va detrás de ti, en milisegundos, y se pone al día sola, acelerando un poco. **🔄 Resincronizar** la deja al día de inmediato. Probado en este PC: unos 0,7 s detrás, y los invitados a menos de 0,05 s entre ellos. Por internet se suma lo que tarde la red.
- El enlace existe solo mientras la sala esté abierta: lo terminan **⏹ Cerrar la sala**, cerrar la TV o reiniciar Android. Con la sala llena no entra nadie más hasta que alguien salga.
- Se ve en cualquier navegador: PC, Android, iPhone y iPad. Los iPhone con iOS 17.0 o menos van unos 5 segundos detrás.
- Cada persona usa hasta 4 Mb/s de tu subida a internet y algo de la tarjeta gráfica (con 10, menos del 10 % del procesador en un i7-13700).

## Rendimiento

En **Sistema → Rendimiento** se elige cuánto del PC usa Android. Lo recomendado se calcula para cada PC. Guardar reinicia Android y cierra las apps abiertas, sin borrar nada.

- **RAM:** con más de 8 GB no va más rápido; sirve para tener muchas apps abiertas.
- **Núcleos:** este emulador usa 6 como máximo, aunque el PC tenga más.
- **Gráficos:** con una tarjeta NVIDIA también decodifica el video. «Sin tarjeta gráfica» es solo para cuando la imagen sale mal, porque gasta el triple de procesador.
- **Resolución:** 720p es lo que más ayuda en un PC modesto.

## Si algo falla

- **La app quedó trabada o Android no responde:** **Sistema → Reiniciar Android**. Funciona aunque Android esté colgado por completo.
- **No enciende:** el motivo aparece en **Mis apps** y el detalle queda en `%APPDATA%\simulador-gtv\Diagnosticos\emulador.log`. Con un juego abierto que tenga antitrampas (EA FC, por ejemplo), Windows no deja encender la TV virtual; si la TV ya estaba encendida antes de abrir el juego, sigue funcionando.
- **Una app se cierra al abrir:** la TV muestra el error y lo guarda en la misma carpeta.

## Qué se comprobó

| App | Resultado observado | Qué hace falta |
| --- | --- | --- |
| Downloader 2.0.4 | Abre su interfaz y navegador. | Introducir un código o enlace. |
| Xuper TV NF 4.35.0 | Llega a la pantalla principal. | La reproducción y la carga del catálogo se deben comprobar dentro del servicio. |
| Xuper Amigonly 2.0 | Abre y muestra activación por Telegram mediante QR. | Completar la vinculación que pide la propia app; su interfaz es de móvil. |
| Xuper Hydra | Llegó a su pantalla principal tras un segundo intento; en el primero terminó sin error Java visible. | Si vuelve a cerrarse, conservar el informe y revisar la versión con el proveedor. |
| Xuper 4.34.5 (`com.mod.x1x`) | Se cierra con `UnsatisfiedLinkError` en `com.mod.x1x.shell.JniBridge.ia()` antes de mostrar su interfaz. | Otra versión compatible del APK del proveedor, o un dispositivo compatible. Los permisos no reparan esa biblioteca. |

La presencia de una pantalla o un proceso no garantiza que funcionen la cuenta, la activación, el catálogo o el video. No se verificó reproducción. F-Droid figuraba en la caché antigua de iconos, pero no en la lista de paquetes instalados al hacer el diagnóstico inicial.

## Cómo está hecha

- **TV virtual:** AVD `MiSmartTV`, Android TV 16 (API 36) con Play Store, en el puerto 5580 (`emulator-5580`). Sus apps y datos están en `%USERPROFILE%\.android\avd\MiSmartTV.avd`.
- **Instalación:** el instalador muestra la licencia de Google y, al aceptarla, deja `%LOCALAPPDATA%\MiSmartTV\licencia-aceptada.txt` con la carpeta donde estaba. La TV lo lee al abrirse: toma de esa carpeta los archivos de Google o los baja (`PARTS`, en `componentes.js`). Al cambiar una versión, cambiar también su enlace en `README.md` y en `build/licencia.txt`; una prueba avisa si no coinciden.
- **Arquitecturas:** x86_64 y arm64-v8a, esta última con `libndk_translation.so`. No hay ABI de 32 bits. Páginas de 4096 bytes.
- **Arranque siempre en frío** (`-no-snapshot`). El arranque rápido del emulador guarda una foto de Android al cerrar. Si el PC se apagaba con la TV abierta, la foto quedaba dañada; el encendido siguiente se colgaba y al cerrarlo se guardaba ya colgado, así que se repetía para siempre.
- **Imagen:** el emulador la entrega sin comprimir por memoria compartida y avisa cada cuadro por gRPC, con clave y solo dentro del PC (`pantalla.js`). Cerca del primer cuadro reemplaza el archivo compartido: hay que seguir al nuevo.
- **Mouse, teclado y sonido al transmitir:** servidor de scrcpy 4.1, incluido en `android/`. Exige su versión exacta: al cambiarlo, cambiar también `VERSION` en `scrcpy.js`.
- **Grabación para transmitir:** cada aparato que mira tiene su propia grabación (`pantalla.js`), así cada uno empieza al día. Al Chromecast va en Matroska con Opus; a los navegadores, en MP4 con H.264 y AAC, lo único que leen todos. Lleva un silencio de fondo: sin sonido, Chromium no entrega tampoco la imagen, y Android tarda en mandarlo o puede no mandarlo nunca.
- **Navegadores:** `navegador.js` entrega el MP4 y `reproductor.js`, que va dentro de las dos páginas, lo arma con MediaSource (en el iPhone, ManagedMediaSource, que Safari solo abre con `disableRemotePlayback`). El grabador entrega cada trozo recién cuando termina, y cada uno parte con un cuadro completo (`videoKeyFrameIntervalDuration`): duran 0,25 s en el enlace y 0,33 s en la sala. Con trozos más largos la imagen va más atrasada; con más cortos, se ve peor. Si el navegador no tiene MediaSource o no logra leerlo, usa HLS con trozos de 1 s.
- **Sonido calzado con la imagen:** el sonido demora en salir de Android. En Matroska se declara en la cabecera (120 ms); en MP4 las dos pistas parten de 0, así que se atrasa la imagen 90 ms. Por lo mismo, la grabación espera tener un cuadro antes de partir.
- **Manejar la TV por el enlace:** las órdenes llegan por HTTP con el código del enlace, en orden, y van a Android por una conexión de scrcpy aparte de la del PC. Solo se aceptan las teclas de `REMOTE_KEYS` (`main.js`).
- **Sala:** `sala.js` sirve la página (`sala.html`), el chat (Server-Sent Events) y la imagen de cada invitado. Por tu internet y en tu red escucha en todas las redes del PC en el puerto fijo 8098, para que el que se redirigió a mano en el router sirva siempre. Por Cloudflare escucha solo dentro del PC (127.0.0.1).
- **Por tu internet:** `router.js` pregunta la IP pública a `api.ipify.org` y abre el puerto en el router con UPnP (plazo de 2 h que se renueva; al cerrar la sala lo cierra). Si el puerto ya lo tenía una sala anterior de esta TV, lo reemplaza; si es de otro aparato, no lo toca. La regla del firewall abre a cualquier dirección solo el puerto 8098 y solo para este programa (`permisos.js`).
- **Por Cloudflare:** *quick tunnel* (`tunel.js`) con `cloudflared` 2026.11.2, con versión y SHA-256 fijos, en `%LOCALAPPDATA%\MiSmartTV\cloudflared`. Corre con su propia carpeta de usuario para no leer un `~/.cloudflared/config.yml` del PC, y con su propio nombre de proceso, así se cierra uno que haya quedado abierto sin tocar otro cloudflared. Solo por esta vía la cookie lleva `Secure` (un navegador la descarta si llega por http) y se cree la IP de quien entra que manda Cloudflare.
- **Sincronía de la sala:** la grabación avisa la hora en que empezó y la página mide la diferencia de relojes con `/hora` (la consulta más rápida de 5), así calcula cuánto va detrás. El reproductor deja solo el margen que la red necesita, acelerando o aflojando un poco, y por eso todos quedan parejos.
- **Sin el formato de Google:** al encender se desactiva el inicio de Google TV y se activa un teclado vacío propio, porque el de Google se abre en pantalla aunque haya teclado físico. Para deshacerlo, quitar esas órdenes de `unlockInstalls` en `main.js` y ejecutar `adb -s emulator-5580 shell pm enable com.google.android.tvlauncher` y `adb -s emulator-5580 shell ime reset`.
- **Sin «Borrar caché»** en el menú de las apps: en este Android, adb no tiene el permiso `INTERNAL_DELETE_CACHE_FILES` y el pedido queda sin respuesta.
- **APK sin firma:** se firman solas si el PC tiene las herramientas de desarrollo de Android y Java; si no, se avisa.

## Repetir el diagnóstico

Con Mi Smart TV encendida, abre una terminal en esta carpeta y ejecuta:

```powershell
npm.cmd run diagnostico
```

Este comando **abre cada app instalada**, conservando sus datos, y genera `diagnostico/launcher-check.json`. No instala versiones ni comprueba reproducción. Para ejecutar las pruebas del lanzador: `npm.cmd test`.

## Evidencia de REA

Se utilizó REA 6.4.0, instalado en el equipo, siguiendo la documentación de `Desktop/REA/rea`. Las observaciones completas quedaron en `diagnostico/rea-*.json`, con capturas en las subcarpetas correspondientes:

- Dispositivo: `ev_bf421e813d4f17e009c7956d22468d8d95544bccbfcd8044f4965f283ab15690`.
- Arranque de Amigonly: `ev_b015ec1f69707be35c7255b67108c007d3a8d765e26c622ea784621097e1dc59`.
- Error de Xuper: `ev_e15c4026c13e607a5f985fd7c44ff7c3e9166d445fe170408db001db163d562f`.
- Copia del APK de Xuper para inspección: `ev_77fec42eba72c8407cc263af094977933b14e1e30757daecfb670d3576d037b0`, SHA-256 `ebdf1dbf839e4c836450b6ff62af3a74c88b6d96cc5fed0f4441e1f9a87671e1`.

El arranque confirmado por REA no incluye seguimiento de vida del proceso: se corroboró con registros, capturas y el nuevo lanzador. La inspección estática de código mediante JADX quedó bloqueada por acceso denegado de los controles nativos de REA en Windows. Por tanto, el error nativo está comprobado, pero no se determinó si su causa interna es un defecto del APK o una incompatibilidad con la traducción ARM/Android 16.
