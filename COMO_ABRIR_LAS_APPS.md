# Abrir Mi Smart TV y sus apps

1. Cierra la ventana anterior de Mi Smart TV si sigue abierta.
2. Abre **ABRIR_TV.cmd** con doble clic desde esta carpeta. Prepara el acceso de los procesos aislados de Electron a su propia carpeta y abre la TV.
3. Espera a que desaparezca «Encendiendo…» y selecciona una app en **Mis apps**. Si acabas de instalarla, usa **Actualizar apps**.
4. La app se ve dentro de la ventana de la TV. El mouse toca y desliza, la rueda desplaza y escribes con tu teclado (Ctrl+V pega). **Esc** o **clic derecho** = Atrás. La barra de arriba tiene **Atrás**, flechas y **OK**, **Pantalla completa** (entrar o salir; también con F11), **Volver a la TV** (la app queda abierta) y **Cerrar app**. Se esconde sola a los pocos segundos para que la imagen use toda la pantalla; para verla de nuevo, lleva el mouse al borde de arriba. Si sales de la app con Atrás, vuelves solo al menú.
5. **Clic derecho** (o la tecla Menú) sobre una app de **Mis apps** abre su menú: **Abrir**, **Forzar cierre**, **Borrar datos** y **Desinstalar** (estas dos piden confirmación). También muestra su versión.

## Qué se comprobó

| App | Resultado observado | Qué hace falta |
| --- | --- | --- |
| Downloader 2.0.4 | Abre su interfaz y navegador. | Introducir un código o enlace. |
| Xuper TV NF 4.35.0 | Llega a la pantalla principal. | La reproducción y la carga del catálogo se deben comprobar dentro del servicio. |
| Xuper Amigonly 2.0 | Abre y muestra activación por Telegram mediante QR. | Completar la vinculación que pide la propia app; su interfaz es de móvil. |
| Xuper Hydra | Llegó a su pantalla principal tras un segundo intento; en el primero terminó sin error Java visible. | Si vuelve a cerrarse, conservar el informe y revisar la versión con el proveedor. |
| Xuper 4.34.5 (`com.mod.x1x`) | Se cierra con `UnsatisfiedLinkError` en `com.mod.x1x.shell.JniBridge.ia()` antes de mostrar su interfaz. | Otra versión compatible del APK del proveedor, o un dispositivo compatible. Los permisos no reparan esa biblioteca. |

La presencia de una pantalla o un proceso no garantiza que funcionen la cuenta, la activación, el catálogo o el video. No se verificó reproducción. F-Droid figuraba en la caché antigua de iconos, pero no en la lista de paquetes instalados al hacer el diagnóstico inicial.

## Configuración actual

- Inicio de escritorio: Electron, con `main.js` como proceso principal y `index.html` como menú.
- TV virtual: AVD **MiSmartTV**, Android TV **16 / API 36**, puerto **5580** (`emulator-5580`).
- Imagen: `system-images;android-36;android-tv;x86_64`.
- Arquitecturas declaradas por Android: **x86_64 y arm64-v8a**. Las bibliotecas ARM64 usan **libndk_translation.so**. No hay ABI de 32 bits declarada.
- Tamaño de página observado: **4096 bytes**. Resolución configurada: **1920 × 1080**, densidad **320**, 8 núcleos, 8192 MB de RAM, teclado y pantalla multitáctil.
- Pantalla de las apps: el **servidor de scrcpy** (de la instalación de winget) transmite la imagen en H.264 y Mi Smart TV la dibuja en su propia ventana (`mirror.js`). No se abre la ventana de scrcpy ni un control flotante. El servidor exige su versión exacta, que se toma del nombre de su carpeta (hoy 4.1); si winget actualiza scrcpy y cambia el protocolo, hay que revisar `mirror.js`. El audio sale por el emulador.
- Sin el formato de Google: al encender, Mi Smart TV desactiva el inicio de Google TV (al salir de una app queda la pantalla de respaldo de Android) y activa un **teclado vacío propio** (carpeta `android/`, paquete `mismarttv.sinteclado`), porque el teclado de Google para TV se abre en pantalla aunque haya teclado físico y Android no permite quedarse sin teclado. Para deshacerlo: quitar esas órdenes de `unlockInstalls` en `main.js` y ejecutar `adb -s emulator-5580 shell pm enable com.google.android.tvlauncher` y `adb -s emulator-5580 shell ime reset`. Para recompilar el teclado: `node scripts/build-sin-teclado.js` (usa el SDK y el JDK del PATH).
- Si la TV se queda en «Encendiendo…» y adb muestra el emulador como `offline`, Android quedó colgado por dentro. Para recuperarla: cerrar la TV, `adb kill-server` y `adb start-server`, cerrar el emulador (si `adb emu kill` no responde, cerrar `qemu-system-x86_64-headless.exe`) y encenderlo una vez **en frío**, para no cargar la foto de un Android colgado: `emulator -avd MiSmartTV -port 5580 -no-boot-anim -no-window -no-snapshot-load`. Después abrir la TV como siempre.
- Con un juego abierto que tenga antitrampas (EA FC, por ejemplo), el emulador no puede encender; la TV lo avisa. Si la TV ya estaba encendida antes de abrir el juego, sigue funcionando.
- El menú de las apps no tiene «Borrar caché»: en este Android, adb no tiene el permiso `INTERNAL_DELETE_CACHE_FILES` y el pedido queda sin respuesta.
- Apertura corregida: se resuelve primero la actividad de TV; si no existe, la de móvil. Se inicia mediante `am start -W` y se observan proceso y errores Java durante cuatro segundos.
- Si falla, se muestra un cuadro con el error. Los detalles de arranque se guardan en `%APPDATA%\simulador-gtv\Diagnosticos` al ejecutar la TV normalmente.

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

La prueba de ventana Electron desde el entorno de ejecución del agente encontró un bloqueo de permisos de Windows. El intento de aplicar el permiso de lectura y ejecución en la carpeta de Electron fue denegado. **ABRIR_TV.cmd** realiza esa preparación desde tu sesión normal de Windows; su ejecución gráfica debe comprobarse allí. No se pudo completar la prueba visual automatizada de la ventana.
