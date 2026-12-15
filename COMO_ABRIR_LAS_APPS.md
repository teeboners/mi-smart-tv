# Usar Mi Smart TV

1. Ábrela con el acceso directo **Mi Smart TV**. Tus apps se ven enseguida; Android termina de encender en unos 15 segundos. Si eliges una app antes, se abre apenas esté listo.
2. La app se ve dentro de la ventana. El mouse toca y desliza, la rueda desplaza y escribes con tu teclado (Ctrl+V pega). **Esc** o **clic derecho** = Atrás.
3. La barra de arriba tiene **Atrás**, flechas y **OK**, **Transmitir**, **Pantalla completa** (también F11), **Volver a la TV** (la app queda abierta) y **Cerrar app**. Se esconde sola; para verla, lleva el mouse al borde de arriba.
4. **Clic derecho** (o la tecla Menú) sobre una app de **Mis apps** abre su menú: abrir, transmitir, forzar cierre, borrar datos y desinstalar (estas dos piden confirmación).
5. Al cerrar la ventana, con ⏻ o con la X, también se apaga Android.

## Apps oficiales

YouTube, YouTube Music, Spotify, Twitch y Kick se instalan desde Play Store. La primera vez que abras una, Play Store pide entrar con una cuenta de Google. Cuando la app está instalada, su botón la abre directamente y también aparece en **Mis apps**.

## Transmitir

Funciona con cualquier app: manda la imagen y el sonido de Android, con unos 2 segundos de retraso. Mientras se transmite, el PC queda en silencio y puedes usar el menú, abrir otra app o minimizar la ventana.

- **Chromecast, Google TV o tele con Google Cast:** aparece en la lista si está encendida y en la misma red.
- **Navegador (celular, PC, otra tele):** abre el enlace que muestra la TV. El código cambia cada vez y deja de servir al detener la transmisión. En Safari de iPhone no se ve.
- **Miracast:** abre el panel de pantallas inalámbricas de Windows, que muestra el PC completo.

La primera vez, Windows pide permiso de administrador para dejar entrar conexiones de la red local; sin eso el otro aparato no puede leer la imagen. Si igual no empieza, revisa que ambos estén en la misma red y que el router no separe el Wi-Fi del cable.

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
