# Mi Smart TV

Una Smart TV en un PC con Windows: Android TV 16 dentro de una ventana, con Play Store, tus propias APK y transmisión a otros aparatos de la casa.

## Instalar

1. Baja `Mi-Smart-TV-Instalador-X.Y.Z.exe` desde **Releases** y ábrelo. Windows puede avisar que no conoce al editor, porque el programa no está firmado: **Más información → Ejecutar de todas formas**.
2. La primera vez, la TV descarga Android TV desde los servidores de Google (1,45 GB) después de que aceptes su licencia. Si se corta, sigue desde donde quedó.
3. Si Windows no tiene activada la virtualización, la TV ofrece activarla; pide permiso de administrador y reiniciar el PC.

Requisitos: Windows 10 u 11 de 64 bits, procesador con virtualización, 8 GB de RAM y 16 GB libres en el disco.

## Usar

- **Apps oficiales:** Play Store, YouTube, YouTube Music, Spotify, Twitch y Kick. La primera vez se entra con una cuenta de Google y se instalan desde Play Store.
- **Mis apps:** todo lo instalado. Con clic derecho: abrir, transmitir, forzar cierre, borrar datos o desinstalar.
- **Transmitir:** cualquier app, en un Chromecast, una tele con Google Cast, un navegador de la red o una pantalla Miracast.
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
| `cast.js`, `proto.js` | Busca receptores Google Cast, les habla y les entrega el video. |
| `permisos.js` | Regla del firewall y virtualización de Windows; siempre preguntan antes. |
| `android-launcher.js` | adb y apertura de apps con detección de caídas. |
| `android/` | Teclado vacío y lector de apps propios. Para compilarlos: `node scripts/build-sin-teclado.js`. |

Android, el emulador y Play Store son de Google y no van en este repositorio ni en el instalador: su licencia no permite redistribuirlos. `android/scrcpy-server` es de [scrcpy](https://github.com/Genymobile/scrcpy) (Apache 2.0). Los logos del menú vienen de [Simple Icons](https://simpleicons.org) y son marcas de sus dueños.
