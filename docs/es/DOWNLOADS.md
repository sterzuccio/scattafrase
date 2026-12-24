# ScattaFrase — Qué descarga elegir

[Italiano](../DOWNLOADS.md) · [English](../en/DOWNLOADS.md) · [Français](../fr/DOWNLOADS.md) · **Español** · [Deutsch](../de/DOWNLOADS.md)

Esta guía trata de la versión **2.3.0-rc.1** (versión preliminar de prueba). Explica qué archivo descargar, cómo comprobarlo y cómo iniciar el juego con los paquetes para ordenador y con Docker. Para el paquete de código fuente consulta [INSTALL.md](INSTALL.md); para el uso diario, las copias de seguridad y las actualizaciones, [OPERATIONS.md](OPERATIONS.md); para jugar, [USER_GUIDE.md](USER_GUIDE.md).

La tele y los teléfonos solo usan un navegador: la elección afecta al ordenador que hace de servidor.

## Qué descarga elegir

| Tienes… | Descarga | ¿Hace falta Node.js? |
|---|---|---|
| Un Mac con chip Apple (M1 o posterior), macOS 14 o posterior | [`scattafrase-2.3.0-rc.1-macos-arm64.dmg`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-macos-arm64.dmg) (o `.zip`) | No |
| Un PC con Windows de 64 bits | [`scattafrase-2.3.0-rc.1-windows-x64.zip`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-windows-x64.zip) | No |
| Un PC con Linux de 64 bits | [`scattafrase-2.3.0-rc.1-linux-x64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-linux-x64.tar.gz) | No |
| Un NAS, un mini PC, una Raspberry Pi 4/5 de 64 bits o un ordenador con Docker | ningún archivo: Docker descarga la imagen `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` (ver [Docker](#docker)) | No (hace falta Docker) |
| Una máquina con Docker pero sin Internet | [`scattafrase-2.3.0-rc.1-docker-amd64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-amd64.tar.gz) (Intel/AMD) o [`scattafrase-2.3.0-rc.1-docker-arm64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-arm64.tar.gz) (ARM) | No (hace falta Docker) |
| Soltura con la terminal, o un sistema que no figura arriba | [`scattafrase-2.3.0-rc.1.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1.tar.gz) (paquete de código fuente) | Sí, Node.js 24 LTS |

La página de cada versión enumera los archivos **realmente adjuntos**: un archivo que no figura en la lista no está disponible para esa versión. Las descargas automáticas «Source code» de GitHub no son paquetes oficiales.

**Estado de las pruebas.** Los paquetes portátiles y las imágenes Docker son **experimentales**. Se probaron automáticamente, en runners alojados de GitHub o en contenedores. **Todavía no se han probado en dispositivos físicos**: PC con Windows 10/11, PC con Linux, Mac Intel, Raspberry Pi, NAS y una velada completa con una tele y móviles reales. Se agradecen los avisos de quienes los prueben.

**Firma.** Los paquetes de macOS y Windows **no están firmados ni notarizados** (sin certificado de pago): el sistema mostrará un aviso la primera vez. Comprueba siempre la huella antes de abrirlos.

## Idiomas y públicos en los paquetes

Todos los paquetes contienen los mismos catálogos, disponibles sin conexión: **Clásico** en cinco idiomas (italiano, inglés, español, francés, alemán; 5.800 frases), **Junior** (1.500 frases italianas) y **Familia** (1.301 frases italianas aptas), más **Personalizado** para tus propias frases. El idioma de la interfaz (cinco idiomas) es independiente del idioma de las frases. **Junior y Familia son, por ahora, solo en italiano.** Detalles en [USER_GUIDE.md](USER_GUIDE.md).

## Comprobar la descarga

Pon el archivo y el `SHA256SUMS` de la misma versión en la misma carpeta.

- Linux: `sha256sum --check --ignore-missing SHA256SUMS`
- macOS: `shasum -a 256 --check --ignore-missing SHA256SUMS`
- Windows PowerShell: `Get-FileHash .\scattafrase-2.3.0-rc.1-windows-x64.zip -Algorithm SHA256` y compáralo con la línea correspondiente de `SHA256SUMS`.

**Si la huella no coincide, no abras el archivo.** Los archivos `scattafrase-*` de la versión tienen además una atestación de procedencia (el archivo `SHA256SUMS` no): `gh attestation verify <archivo> --repo sterzuccio/scattafrase`.

## macOS (Apple Silicon)

1. Abre el `.dmg` y arrastra ScattaFrase a Aplicaciones (con el `.zip`: descomprime y mueve la aplicación).
2. La primera vez macOS puede decir que no puede verificar al desarrollador. Abre *Ajustes del Sistema → Privacidad y seguridad* y pulsa **Abrir igualmente**.
3. Permite las conexiones entrantes cuando se pida: sin ellas los teléfonos no pueden entrar.
4. Pulsa **Nueva partida**: el presentador se abre en el navegador. El menú **Red** elige la red de los teléfonos.

Tus datos (partidas, frases, copias) están en `~/Library/Application Support/ScattaFrase Desktop/`, separados de la aplicación: para actualizar, sustituye la aplicación; para desinstalar, arrástrala a la papelera (los datos se quedan). Haz una copia desde la ventana **Gestión de datos** antes de actualizar.

## Windows (x64)

1. **Extrae toda la carpeta** del ZIP (no ejecutes el programa desde dentro del ZIP) en un lugar donde puedas escribir, por ejemplo Documentos.
2. Abre `ScattaFrase.exe`. Si aparece «Windows protegió su PC», pulsa *Más información → Ejecutar de todas formas*.
3. En el aviso del cortafuegos permite el acceso a la **red privada**: sin él los teléfonos no pueden entrar (una cuenta estándar puede no poder concederlo; el juego en el propio PC funciona igualmente).
4. El panel de control se abre en el navegador. Para detener el juego usa **Salir de ScattaFrase**.

Tus datos están en `%LOCALAPPDATA%\ScattaFrase Desktop`. Para actualizar, sustituye la carpeta del programa; los datos se quedan.

## Linux (x64)

1. `mkdir -p ~/scattafrase-desktop && tar -xzf scattafrase-2.3.0-rc.1-linux-x64.tar.gz -C ~/scattafrase-desktop`
2. Inicia `ScattaFrase` desde la carpeta extraída (o `ScattaFrase.desktop`: algunos gestores de archivos piden antes permiso para ejecutarlo).
3. El panel de control se abre en el navegador. Hace falta glibc 2.28 o posterior. No hay AppImage.

Tus datos están en `~/.local/share/scattafrase-desktop` (o `$XDG_DATA_HOME/scattafrase-desktop`).

## Docker

**Desde el registro (recomendado).** La imagen `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` está en GitHub Container Registry: se descarga sin cuenta ni inicio de sesión, y Docker elige solo la versión amd64 o arm64. Hace falta Docker Engine o Docker Desktop con Compose v2 y un sistema de 64 bits (Raspberry Pi: sistema de 64 bits; 32 bits no es compatible). En una carpeta vacía, con la dirección de red local del ordenador en lugar de `192.168.1.20`:

```sh
curl -fsSL -o compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml
echo "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" > .env
docker compose up -d
```

Comandos para Windows PowerShell, NAS, Raspberry Pi, actualizaciones, copias y problemas: [guía de Docker](DOCKER.md).

**Sin Internet (archivo).** Para una máquina sin conexión descarga el archivo de su arquitectura (ver la tabla de arriba) y cárgalo con `docker load`; luego arranca con `docker/compose.yaml`, que nunca descarga nada. Los pasos están en la [guía de Docker](DOCKER.md#14-instalación-sin-conexión-sin-registro).

- `SCATTAFRASE_PUBLIC_URL` es obligatoria: es la dirección que aparece en los enlaces y el QR (por ejemplo `http://192.168.1.20:8080`).
- Abre el tablero `…/board`, el presentador `…/host`, los jugadores `…/join`.
- El editor de **Contenidos** queda cerrado hasta que definas `SCATTAFRASE_EDITOR_PASSWORD` (al menos 10 caracteres).
- Los datos están en un volumen Docker con nombre (el mismo para registro y archivo). No uses carpetas de red (NFS, SMB) para los datos.
- Detener sin perder datos: `docker compose stop`. El comando `docker compose down -v` **borra también los datos**: no hace falta para actualizar.
- No expongas nunca el puerto a Internet.

## Actualizar y hacer copias

Tus datos están fuera del juego: sustituir el juego no los toca. **Haz una copia antes de actualizar** y cópiala, junto con su archivo `.sha256`, en otro soporte. Desde la 2.0.0-rc.2 el esquema de los datos sigue siendo el mismo y los catálogos oficiales aparecen en el primer inicio sin tocar tus frases. Una versión más antigua no abre datos más nuevos: se detiene con un mensaje y no cambia nada.

## Si algo falla

- **Los teléfonos no entran**: deben estar en la misma red que el ordenador (no datos móviles, no una red de invitados que aísle los dispositivos). Permite la conexión entrante en el cortafuegos y desactiva las VPN.
- **El QR muestra la dirección equivocada**: elige la red correcta en el menú **Red** (o, con Docker, corrige `SCATTAFRASE_PUBLIC_URL`) y reabre el tablero.
- **El sistema bloquea la aplicación** (macOS o Windows): es lo esperado, los paquetes no están firmados; arriba se explica cómo abrirlos tras comprobar la huella.
- **Puerto ocupado** u otros errores de inicio: el paquete muestra un mensaje; para el paquete de código fuente consulta [INSTALL.md](INSTALL.md).

Para comunicar un problema: [avisos](https://github.com/sterzuccio/scattafrase/issues/new/choose) (versión, sistema, navegador; sin contraseñas, tokens, bases de datos ni copias).
