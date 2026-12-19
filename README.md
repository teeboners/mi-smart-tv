# Mi Smart TV

Una Smart TV en un PC con Windows: Android TV 16 dentro de una ventana, con Play Store, tus propias APK y transmisión a otros aparatos de la casa.

## Instalar

1. Baja el instalador de la [última versión](https://github.com/teeboners/mi-smart-tv/releases/latest) y ábrelo. Windows puede avisar que no conoce al editor, porque el programa no está firmado: **Más información → Ejecutar de todas formas**.
2. Acepta la licencia de Google. Lo demás es automático: se instala la TV, se descarga Android (1,45 GB, una sola vez) y queda lista. Si se corta, sigue desde donde quedó.
3. Si Windows no tiene activada la virtualización, la TV ofrece activarla; pide permiso de administrador y reiniciar el PC.

Requisitos: Windows 10 u 11 de 64 bits, procesador con virtualización, 8 GB de RAM y 16 GB libres en el disco.

### Enlaces directos de Google

El instalador baja solo estos tres archivos desde los servidores de Google y comprueba que lleguen completos:

| Archivo | Tamaño | SHA-256 |
| --- | --- | --- |
| [Android TV 16, con Play Store](https://dl.google.com/android/repository/sys-img/android-tv/x86_64-36_r04.zip) | 990 MB | `4572051a587a35ceb5c72f8bc6b008ef80141a7b4dfbbf4907c886f8b507e097` |
| [Emulador de Android](https://dl.google.com/android/repository/emulator-windows_x64-16428233.zip) | 455 MB | `3b524b6e0f1f5506d3d81af62ec9ce15b2a6f80f467e99574e167514ca181401` |
| [Herramientas de Android](https://dl.google.com/android/repository/platform-tools_r37.0.1-win.zip) | 8 MB | `45f4d63113e895ebde0c90f194099a4676b6ac653bd28d54314a9e022bbc1a99` |

**Instalar sin internet:** descárgalos antes y déjalos, sin cambiarles el nombre, en la misma carpeta que el instalador.

Si Google retira alguno, se baja la versión vigente de su catálogo.

## Usar

- **Apps oficiales:** Play Store, YouTube, YouTube Music, Spotify, Twitch y Kick. La primera vez se entra con una cuenta de Google y se instalan desde Play Store.
- **Mis apps:** todo lo instalado. Con clic derecho: abrir, transmitir, forzar cierre, borrar datos o desinstalar.
- **Transmitir:** cualquier app, en un Chromecast, una tele con Google Cast, una pantalla Miracast o cualquier navegador de la red (iPad, iPhone, Android, PC, otra tele). Desde el navegador también se maneja la TV: pausa, adelantar, pantalla completa, escribir y abrir otra app.
- **Sala con chat:** un enlace temporal para ver lo mismo que tú, en cualquier navegador, con chat, cupo y contraseña opcional. Se entra por tu propio internet (tu IP pública), por un enlace de Cloudflare o desde tu red.
- **Rendimiento:** RAM, núcleos, tarjeta gráfica y resolución que puede usar Android.
- **Reiniciar Android:** si algo quedó trabado. No borra nada.

Los controles, los problemas conocidos y cómo resolverlos están en [COMO_ABRIR_LAS_APPS.md](COMO_ABRIR_LAS_APPS.md).

## Desarrollar

```powershell
npm install
npm start            # abre la TV
npm test             # pruebas
npm run instalador   # crea dist/Mi-Smart-TV-Instalador-X.Y.Z.exe
```

Si el PC ya tiene el SDK de Android con el emulador y la imagen `system-images;android-36;android-tv;x86_64`, se usa ese y no se descarga nada.

| Archivo | Qué hace |
| --- | --- |
| `main.js` | Proceso principal: enciende y apaga Android, abre e instala apps, descargas y transmisión. |
| `index.html`, `nav.js` | El menú de la TV, los paneles y la navegación con flechas. |
| `preload.js`, `pantalla.js` | Dibujan la imagen de Android y la graban en vivo para transmitirla. |
| `componentes.js` | Busca o descarga Android, crea la TV virtual y aplica el hardware elegido. |
| `scrcpy.js` | Mouse, teclado y sonido, con el servidor de scrcpy incluido en `android/`. |
| `cast.js`, `proto.js` | Busca receptores Google Cast, les habla y les entrega el video. También sirve el enlace para navegadores. |
| `tv.html` | La página del enlace: ver la TV y manejarla, en vertical y en horizontal. |
| `navegador.js`, `reproductor.js` | El video para cualquier navegador: lo que entrega el PC y el reproductor que va dentro de las páginas. |
| `sala.js`, `sala.html` | Sala con chat: entrada con cupo y contraseña, chat e imagen para cada invitado, y la página que abren. |
| `router.js` | Sala por tu internet: la IP pública y el puerto abierto en el router con UPnP. |
| `tunel.js` | Sala por un enlace de Cloudflare, con `cloudflared` (se baja la primera vez). |
| `permisos.js` | Regla del firewall y virtualización de Windows; siempre preguntan antes. |
| `android-launcher.js` | adb y apertura de apps con detección de caídas. |
| `android/` | Teclado vacío y lector de apps propios. Para compilarlos: `node scripts/build-sin-teclado.js`. |

Android, el emulador y Play Store son de Google y no van en este repositorio ni en el instalador: su licencia no permite redistribuirlos. `android/scrcpy-server` es de [scrcpy](https://github.com/Genymobile/scrcpy) (Apache 2.0). `cloudflared` es de [Cloudflare](https://github.com/cloudflare/cloudflared) (Apache 2.0): no va en el instalador, se baja de sus versiones publicadas la primera vez que se crea una sala por Cloudflare. Los logos del menú vienen de [Simple Icons](https://simpleicons.org) y son marcas de sus dueños.
