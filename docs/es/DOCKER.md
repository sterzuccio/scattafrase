# ScattaFrase con Docker

[Italiano](../DOCKER.md) · [English](../en/DOCKER.md) · [Français](../fr/DOCKER.md) · **Español** · [Deutsch](../de/DOCKER.md)

> **Versión preliminar de prueba 2.3.0-rc.1.** No es la versión estable. El estado real de las pruebas está en la [sección 17](#17-estado-de-las-pruebas).

Con Docker, ScattaFrase funciona en un PC, un mini PC, un NAS o una Raspberry Pi 4/5, y los teléfonos juegan desde la red de casa. La tele, el presentador y los teléfonos solo usan el navegador.

**Qué necesitas**

- Docker Engine o Docker Desktop con Compose v2 (`docker compose version` debe responder).
- Un sistema de **64 bits**: Intel/AMD (`linux/amd64`) o ARM (`linux/arm64`). Raspberry Pi 4/5: sistema de 64 bits; los sistemas de 32 bits no son compatibles.
- Internet **solo** para descargar la imagen la primera vez. Después, el juego funciona sin Internet.
- **No necesitas** una cuenta de GitHub, iniciar sesión, Git, Node.js, npm ni compilar nada.

**La imagen**

| Nombre | Uso |
|---|---|
| `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` | **recomendado**: versión fija, nunca cambia sola |
| `ghcr.io/sterzuccio/scattafrase:rc` | opcional: sigue la última release candidate cualificada; solo existe mientras hay una release candidate en curso |
| `ghcr.io/sterzuccio/scattafrase@sha256:d50718210a21128d953a5a41dcaf7daac16c39aac63d07a795f162238ebd80d2` | avanzado: huella inmutable de la 2.3.0-rc.1 |

Un solo nombre sirve para amd64 y arm64: Docker elige solo la arquitectura correcta. No existe la etiqueta `latest`, a propósito: las versiones estables tendrán su propia etiqueta con su número. Todavía no existe una versión estable. Las imágenes se publican en GitHub Container Registry a partir de los mismos archivos Docker adjuntos a la [release](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1), sin reconstruirlas.

Índice: [1. Instalación rápida](#1-instalación-rápida) · [2. Ajustes](#2-ajustes-env) · [3. NAS](#3-nas) · [4. Raspberry Pi](#4-raspberry-pi-45) · [5. docker run](#5-sin-compose-docker-run) · [6. Uso diario](#6-uso-diario) · [7. Versiones y canales](#7-versiones-y-canales) · [8. Versión instalada](#8-versión-instalada-y-actualizaciones-disponibles) · [9. Copia y restauración](#9-copia-de-seguridad-y-restauración) · [10. Actualizar](#10-actualizar) · [11. Volver atrás](#11-volver-a-la-versión-anterior) · [12. Cambiar de ordenador](#12-mover-el-juego-a-otro-ordenador-o-arquitectura) · [13. Quitar](#13-quitar-el-juego-sin-perder-los-datos) · [14. Sin conexión](#14-instalación-sin-conexión-sin-registro) · [15. Problemas](#15-solución-de-problemas) · [16. Datos, red y seguridad](#16-datos-red-y-seguridad) · [17. Estado de las pruebas](#17-estado-de-las-pruebas) · [18. Detalles técnicos](#18-detalles-técnicos)

## 1. Instalación rápida

Ejecuta todos los comandos en una carpeta vacía dedicada a ScattaFrase. El archivo Compose oficial se guarda con el nombre `compose.yaml`.

**Primero busca la dirección de la red local (IP LAN) del ordenador que ejecuta Docker:**

- macOS: `ipconfig getifaddr en0`
- Linux, Raspberry Pi, NAS por SSH: `hostname -I` (la primera dirección, normalmente `192.168.…` o `10.…`)
- Windows: `ipconfig` (línea «Dirección IPv4» del adaptador Wi‑Fi o Ethernet)

Los ejemplos usan `192.168.1.20`: **sustitúyela por la tuya**.

### macOS y Linux

```sh
mkdir scattafrase && cd scattafrase
curl -fsSL -o compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml
echo "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" > .env
docker compose up -d
docker compose ps
```

### Windows (PowerShell)

```powershell
mkdir scattafrase; cd scattafrase
Invoke-WebRequest -Uri https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml -OutFile compose.yaml
Set-Content -Path .env -Value "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" -Encoding ascii
docker compose up -d
docker compose ps
```

La primera vez Docker descarga la imagen (unos 200 MB para arm64, unos 65 MB para amd64). Cuando `docker compose ps` muestra `healthy`, el juego está listo. Para seguir el arranque: `docker compose logs -f` (Ctrl+C sale de los registros, el juego sigue).

### Abrir el juego y conectar la tele y los teléfonos

- **Presentador**: `http://192.168.1.20:8080/host` (guárdalo para ti: muestra las soluciones).
- **Tablero** en la tele o un monitor: `http://192.168.1.20:8080/board`.
- **Jugadores**: escanean el QR del Tablero, o abren `http://192.168.1.20:8080/join` y escriben el código.
- **Estado**: `http://192.168.1.20:8080/api/health` muestra estado y versión.

La tele y los teléfonos deben estar en la **misma red** que el ordenador (no datos móviles, no una red de invitados que aísle los dispositivos).

## 2. Ajustes (`.env`)

El archivo `.env` está junto a `compose.yaml`, una variable por línea. Tras un cambio: `docker compose up -d` (recrea el contenedor, los datos se quedan).

| Variable | Obligatoria | Significado |
|---|---|---|
| `SCATTAFRASE_PUBLIC_URL` | **sí** | `http://<IP LAN del ordenador con Docker>:<puerto>`. Es la dirección escrita en los enlaces y en el QR. El contenedor no puede adivinarla: sin ella, Compose se niega a arrancar con un mensaje. |
| `SCATTAFRASE_PORT` | no | Puerto en el ordenador, `8080` por defecto (dentro del contenedor el juego siempre escucha en 3000). Si lo cambias, cambia también el puerto en `SCATTAFRASE_PUBLIC_URL`. |
| `SCATTAFRASE_BIND` | no | Por defecto `0.0.0.0` (todas las redes del ordenador: lo necesitan los teléfonos). Una sola IP LAN, por ejemplo `192.168.1.20`, limita el acceso a esa red; `127.0.0.1` = solo este ordenador (los teléfonos no entran). |
| `SCATTAFRASE_EDITOR_PASSWORD` | no | Al menos 10 caracteres. Sin contraseña el editor de contenidos (`/contenuti`) queda **cerrado**. Con contraseña se abre desde la red de casa, con inicio de sesión. Una contraseña más corta impide el arranque. |
| `SCATTAFRASE_IMAGE` | no | Para usar otra imagen: `ghcr.io/sterzuccio/scattafrase:rc`, una versión concreta o `ghcr.io/sterzuccio/scattafrase@sha256:…` (sección 7). |
| `TZ` | no | Zona horaria de los registros, `Europe/Rome` por defecto. |

Ejemplo completo:

```sh
SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080
SCATTAFRASE_PORT=8080
TZ=Europe/Madrid
```

El archivo `.env` puede contener la contraseña del editor: no lo compartas. Nunca redirijas el puerto del router hacia Internet: el juego está pensado para la red de casa.

## 3. NAS

Hace falta un NAS de 64 bits (Intel/AMD o ARM) con Docker o Container Manager y Compose. **No se ha probado en NAS físicos.**

La forma recomendada es el terminal (SSH) del NAS, con los mismos comandos de la [sección 1](#macos-y-linux), en una carpeta dedicada, por ejemplo `/volume1/docker/scattafrase`. La dirección que debes usar es la del NAS.

Con la interfaz gráfica (por ejemplo los proyectos Compose de Container Manager o las aplicaciones de Container Station): crea un proyecto en la carpeta dedicada, usa el contenido de `compose.yaml` y define `SCATTAFRASE_PUBLIC_URL` (archivo `.env` en la misma carpeta o variables de la interfaz). Las interfaces cambian de un modelo a otro y no se han probado.

- Los datos están en el volumen Docker con nombre, en el disco local del NAS. **No** uses una carpeta compartida en red (NFS, SMB) para los datos.
- Si la interfaz no acepta una opción del archivo (`read_only`, `cap_drop`, `init`), no la quites a escondidas: usa el terminal.
- Comprueba que el cortafuegos del NAS deje pasar el puerto 8080 desde la red local.

## 4. Raspberry Pi 4/5

- Hace falta un sistema **de 64 bits** (Raspberry Pi OS de 64 bits o Ubuntu Server arm64). Compruébalo con `uname -m`: debe responder `aarch64`. `armv7l` indica un sistema de 32 bits, que no es compatible.
- Instala Docker Engine con el plugin Compose y usa los comandos de la [sección 1](#macos-y-linux). Docker descarga solo la versión arm64.
- Se recomienda una Raspberry Pi 4 con 4 GB o más. El juego está limitado a 768 MB de memoria.
- La tarjeta SD es lenta y se desgasta: para los datos es mejor un SSD USB (ver [sección 16](#datos-volumen-con-nombre-o-carpeta-del-ordenador)).
- **No se ha probado en una Raspberry Pi física.**

## 5. Sin Compose: `docker run`

Se recomienda Compose. Si prefieres un solo comando, usa **todas** estas opciones (son las mismas de `compose.yaml`; solo cambia la dirección):

El volumen de datos se llama `scattafrase_scattafrase-data` cuando el proyecto Compose se llama `scattafrase` (el caso normal). Una interfaz gráfica del NAS o `docker compose -p` pueden cambiarlo: **busca el nombre de tu volumen** con `docker volume ls` (termina en `_scattafrase-data`) y úsalo en lugar de `scattafrase_scattafrase-data` en todos los comandos de esta guía.

```sh
docker run -d --name scattafrase \
  --hostname scattafrase --init --read-only \
  --tmpfs /tmp:size=64m,mode=1777 \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 768m --pids-limit 256 \
  -p 8080:3000 \
  -v scattafrase_scattafrase-data:/data \
  -e SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080 \
  --restart unless-stopped \
  ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1
```

El volumen `scattafrase_scattafrase-data` es el mismo que usa Compose: puedes pasar de un modo a otro sin perder datos, pero **nunca** con dos contenedores encendidos a la vez (el segundo nunca llega a arrancar: ver «Carpeta de datos en uso» en la sección 15). `--hostname scattafrase` es necesario: el bloqueo de la carpeta de datos recuerda el nombre de la máquina.

## 6. Uso diario

Desde la carpeta con `compose.yaml`:

| Operación | Comando |
|---|---|
| Estado (`healthy` = listo) | `docker compose ps` |
| Registros | `docker compose logs -f` (o `docker compose logs --tail 100`) |
| Detener (datos intactos) | `docker compose stop` |
| Volver a arrancar tras detener | `docker compose start` |
| Reiniciar | `docker compose restart` |
| Recrear tras cambiar `.env` | `docker compose up -d` |

Con `restart: unless-stopped` el juego vuelve a arrancar solo cuando el ordenador se enciende (si no lo habías detenido tú).

## 7. Versiones y canales

**A. Versión fija (recomendada).** `compose.yaml` usa `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1`. `docker compose pull` nunca pasa a otra versión: actualizas solo cuando tú decides (sección 10).

**B. Canal `rc` (opcional).** Sigue la última release candidate cualificada. Añade a `.env`:

```sh
SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase:rc
```

Cada `docker compose pull --policy always && docker compose up -d` trae la última release candidate. `--policy always` es necesario: el archivo Compose solo descarga una imagen si falta, así que un simple `docker compose pull` se salta una etiqueta ya presente (`Skipped … already present locally`). El canal `rc` solo existe mientras hay una release candidate en curso. Aun así, haz antes una copia de seguridad.

**C. Huella inmutable (avanzado).** Garantiza la misma imagen byte a byte:

```sh
SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase@sha256:d50718210a21128d953a5a41dcaf7daac16c39aac63d07a795f162238ebd80d2
```

No hay `latest`, a propósito: ninguna instalación cambia de versión por error. Las versiones estables tendrán una etiqueta con su número.

## 8. Versión instalada y actualizaciones disponibles

- Versión en uso: abre `http://<dirección>:8080/api/health` (muestra la versión), o ejecuta `docker compose images`.
- Versiones disponibles: [página de releases](https://github.com/sterzuccio/scattafrase/releases). Cada versión tiene una etiqueta con el mismo número, por ejemplo `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1`.
- Con el canal `rc`, `docker compose pull --policy always` descarga una release candidate más reciente solo si existe.

## 9. Copia de seguridad y restauración

Una copia contiene partidas, catálogos personales, frases, ruedas y ajustes del juego (no los secretos de `config.env`). Formato y reglas son los de [OPERATIONS.md](OPERATIONS.md#2-copia-completa).

**Crear una copia** (con el juego encendido):

```sh
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backup-create --data-dir /data
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backups --data-dir /data
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backup-verify --id <id> --data-dir /data
```

El segundo comando lista las copias con su `id`; el tercero comprueba una.

**Copiar las copias fuera de Docker** (archivos y ficheros `.sha256` juntos; la carpeta `backup-scattafrase` no debe existir todavía):

```sh
docker compose cp scattafrase:/data/backups/data ./backup-scattafrase
```

Después copia la carpeta `backup-scattafrase` a una memoria USB u otro ordenador.

**Restaurar una copia que sigue en el volumen** (solo con el juego detenido: con el juego encendido el comando se niega con `in-use`). Primero busca el nombre de tu volumen con `docker volume ls` (termina en `_scattafrase-data`; normalmente es `scattafrase_scattafrase-data`, como en los comandos):

```sh
docker compose stop
docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 restore-backup --id <id> --yes --data-dir /data
docker compose up -d
```

**Restaurar desde un archivo** (por ejemplo desde la carpeta `backup-scattafrase`, con el archivo `.sha256` al lado):

```sh
docker compose stop
chmod -R a+rX backup-scattafrase
docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data -v "$PWD/backup-scattafrase":/in:ro ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 restore-backup --archive /in/<nombre>.tar.gz --yes --data-dir /data
docker compose up -d
```

`docker compose cp` crea la carpeta legible solo por tu usuario, mientras que el contenedor usa el usuario 1000: por eso `chmod -R a+rX` la hace legible antes de restaurar (macOS, Linux, NAS). En PowerShell sáltate la línea `chmod` (no hace falta) y escribe `-v "${PWD}\backup-scattafrase:/in:ro"`. Sin `--yes` el comando solo comprueba la copia y no cambia nada.

Para restaurar usa la misma versión de imagen que tienes en uso (o una más reciente). La restauración guarda primero el estado actual en una copia `pre-restore` y sustituye los datos de forma atómica. En cada migración de la base de datos el juego crea solo una copia `pre-migration`, que nunca se borra automáticamente.

## 10. Actualizar

Las partidas y los catálogos personales están en el volumen y se quedan. La versión fija nunca cambia sola:

1. Haz una copia y guárdala fuera (sección 9).
2. Indica la nueva versión: en `.env` añade o cambia la línea

   ```sh
   SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase:<nueva-versión>
   ```

   o descarga el `compose.yaml` de la nueva versión en lugar del antiguo.
3. Descarga y reinicia:

   ```sh
   docker compose pull --policy always
   docker compose up -d
   ```

4. Comprueba `docker compose ps` (`healthy`) y la versión en `/api/health`.

Con el canal `rc` bastan `docker compose pull --policy always` y `docker compose up -d`, siempre después de una copia.

## 11. Volver a la versión anterior

1. Vuelve a poner en `.env` la versión (o la huella `@sha256:…`) que usabas antes y arranca: `docker compose up -d`.
2. Si la versión anterior arranca, has terminado.
3. Si se detiene con un mensaje sobre datos más recientes, es normal: una versión más antigua **rechaza** datos más nuevos y no cambia nada. Restaura la copia hecha **antes** de actualizar usando la imagen anterior en el comando `docker run` de la sección 9, y luego `docker compose up -d`.

Para evitar problemas: no vuelvas atrás sin una copia hecha con la versión anterior, y guárdala hasta que la nueva versión funcione bien.

## 12. Mover el juego a otro ordenador o arquitectura

Las copias funcionan entre amd64 y arm64 (probado: copia creada en arm64 y restaurada en amd64, con la misma partida y las mismas puntuaciones).

1. En el ordenador antiguo: copia y traslado de la carpeta `backup-scattafrase` (sección 9).
2. En el ordenador nuevo: instalación rápida (sección 1) con la **nueva** dirección en `SCATTAFRASE_PUBLIC_URL`.
3. Restauración desde archivo (sección 9) y luego `docker compose up -d`.

La copia de la aplicación para Mac tiene el mismo formato, pero aún no se ha probado restaurar en Docker una copia creada por la aplicación para Mac.

## 13. Quitar el juego sin perder los datos

- `docker compose down` quita el contenedor y **conserva los datos** en el volumen. Un nuevo `docker compose up -d` arranca con las mismas partidas.
- `docker image rm ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` (después de `down`) libera el espacio de la imagen; los datos se quedan.

**Estos comandos borran los datos para siempre** (partidas, catálogos personales, copias internas):

- `docker compose down -v`
- `docker volume rm scattafrase_scattafrase-data`
- `docker volume prune -a` y `docker system prune --volumes`, cuando el contenedor no existe (desde Docker 23, `docker volume prune` sin `-a` solo borra los volúmenes anónimos, no este)

No hacen falta ni para actualizar ni para una desinstalación normal. Úsalos solo después de haber copiado fuera una copia de seguridad.

## 14. Instalación sin conexión (sin registro)

Para una máquina sin Internet. La imagen se carga desde un archivo adjunto a la [release](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1) y nunca se descarga de un registro.

1. En un ordenador con Internet descarga `SHA256SUMS` y el archivo para la arquitectura de la máquina de destino: `scattafrase-2.3.0-rc.1-docker-amd64.tar.gz` (`uname -m` = `x86_64`) o `scattafrase-2.3.0-rc.1-docker-arm64.tar.gz` (`aarch64` o `arm64`). El archivo de la otra arquitectura no funciona.
2. Descarga también los archivos Compose de la instalación sin conexión en una carpeta `docker` (para las variantes de la tabla de abajo, descarga del mismo modo `docker/compose.raspberry-pi.yaml` o `docker/compose.nas-amd64.yaml`/`docker/compose.nas-arm64.yaml`):

   ```sh
   mkdir docker
   curl -fsSL -o docker/compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.yaml
   curl -fsSL -o docker/.env.example https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/.env.example
   ```

   En PowerShell:

   ```powershell
   mkdir docker
   Invoke-WebRequest -Uri https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.yaml -OutFile docker/compose.yaml
   Invoke-WebRequest -Uri https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/.env.example -OutFile docker/.env.example
   ```

3. Lleva los archivos a la máquina (memoria USB, carpeta compartida) y carga la imagen:

   ```sh
   sha256sum --check --ignore-missing SHA256SUMS      # macOS: shasum -a 256 --check --ignore-missing SHA256SUMS
   docker load -i scattafrase-2.3.0-rc.1-docker-amd64.tar.gz   # o ...-docker-arm64.tar.gz
   docker image ls scattafrase                                 # debe aparecer scattafrase:2.3.0-rc.1
   ```

4. Configura y arranca:

   ```sh
   cp docker/.env.example docker/.env
   # edita docker/.env: SCATTAFRASE_PUBLIC_URL=http://<IP-LAN-del-ordenador>:8080
   docker compose -f docker/compose.yaml --env-file docker/.env up -d
   ```

`docker/compose.yaml` usa `pull_policy: never`: nunca intenta descargar nada. El volumen de datos es el mismo que con la versión del registro (`scattafrase_scattafrase-data`), así que pasar del archivo al registro o al revés conserva los datos. Para actualizar carga el nuevo archivo con `docker load`, indica la nueva imagen en `docker/.env` (`SCATTAFRASE_IMAGE=scattafrase:<versión>`) y recrea el contenedor. Para copias y restauración usa los comandos de la sección 9 añadiendo `-f docker/compose.yaml` y la imagen `scattafrase:<versión>`. Guarda siempre el archivo de la versión que funciona.

**Variantes de ejemplo** (solo para la imagen cargada desde el archivo; sintaxis comprobada con `docker compose config`, **no probadas en dispositivos reales**):

| Dispositivo | Comando |
|---|---|
| PC, mini PC (amd64 o arm64) | `docker compose -f docker/compose.yaml --env-file docker/.env up -d` |
| Raspberry Pi 4/5, sistema de 64 bits | `docker compose -f docker/compose.yaml -f docker/compose.raspberry-pi.yaml --env-file docker/.env up -d` |
| NAS ARM de 64 bits | `docker compose -f docker/compose.yaml -f docker/compose.nas-arm64.yaml --env-file docker/.env up -d` |
| NAS Intel/AMD de 64 bits | `docker compose -f docker/compose.yaml -f docker/compose.nas-amd64.yaml --env-file docker/.env up -d` |

`compose.raspberry-pi.yaml`: plataforma arm64, 768 MB sin swap, 2 CPU, registros reducidos, ejemplo para los datos en un SSD USB. `compose.nas-*.yaml`: carpeta de datos local del NAS con `user` igual a su propietario, sin quitar ninguna opción de seguridad.

## 15. Solución de problemas

Mira siempre primero `docker compose ps` y `docker compose logs --tail 100`.

- **Puerto ocupado** (`port is already allocated`, `address already in use`): otro programa usa el puerto 8080. Pon `SCATTAFRASE_PORT=8081` en `.env` **y** cambia también el puerto en `SCATTAFRASE_PUBLIC_URL`; luego `docker compose up -d`.
- **Cortafuegos**: los teléfonos no llegan a la página pero el ordenador sí. Permite las conexiones entrantes en el puerto (8080) desde la red privada, en el cortafuegos del ordenador o del NAS.
- **El QR no funciona o lleva a una página inaccesible**: el QR contiene exactamente `SCATTAFRASE_PUBLIC_URL`. Comprueba que dirección y puerto sean los del ordenador con Docker, corrige `.env`, ejecuta `docker compose up -d` y recarga el Tablero.
- **Dirección LAN equivocada o cambiada**: no uses la dirección del contenedor (`172.…`) ni `localhost`. Si el router asigna una dirección nueva en cada encendido, reserva una dirección fija para el ordenador en los ajustes del router (DHCP estático) y actualiza `.env`.
- **Un teléfono no entra**: misma red que el ordenador, sin datos móviles, sin red de invitados que aísle los dispositivos, VPN desactivada.
- **Error al descargar** (`pull`): comprueba la conexión y el nombre de la imagen (`ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1`; `latest` no existe). No hace falta iniciar sesión: si aparece `denied` o `unauthorized`, ejecuta `docker logout ghcr.io` y vuelve a intentarlo. Sin Internet usa la instalación sin conexión (sección 14).
- **Arquitectura no compatible** (`no matching manifest`, por ejemplo para `linux/arm/v7`): el sistema es de 32 bits. Hace falta un sistema de 64 bits (`uname -m` = `x86_64` o `aarch64`).
- **Permisos de los datos**: con el volumen con nombre los permisos son correctos por sí solos. Con una carpeta del ordenador, la carpeta debe existir, estar dedicada a ScattaFrase y pertenecer al usuario indicado en `user:` (sección 16); si no, el juego la rechaza sin tocarla.
- **Los datos desaparecen tras actualizar**: comprueba que el volumen siga siendo el mismo (`docker volume ls` debe mostrar el volumen que termina en `_scattafrase-data`, normalmente `scattafrase_scattafrase-data`) y que el archivo siga teniendo `name: scattafrase`. Un archivo Compose con otro `name` usa otro volumen, vacío.
- **Contenedor `unhealthy` o que se reinicia**: lee los registros. Causas típicas: `SCATTAFRASE_PUBLIC_URL` ausente o no válida, contraseña del editor de menos de 10 caracteres, carpeta de datos en uso (punto siguiente), datos de una versión más reciente (sección 11).
- **`backup-invalid` («archivo no encontrado») o `data-dir-unwritable` al restaurar desde un archivo**: el contenedor (usuario 1000) no puede leer la carpeta `backup-scattafrase`, que `docker compose cp` crea con permisos solo para tu usuario. Ejecuta `chmod -R a+rX backup-scattafrase` y repite la restauración (sección 9).
- **Carpeta de datos en uso** (`in-use`): con `restart: unless-stopped` el contenedor se reinicia una y otra vez y se queda en `health: starting`; sus registros dicen que la carpeta de datos está en uso (código `in-use`). A veces aparece también un mensaje «no compatible con esta versión» aunque la versión sea la misma: es un mensaje engañoso conocido. Los datos del primer contenedor no se tocan. La causa: otro contenedor usa el mismo volumen, por ejemplo un `docker run` lanzado a mano o una restauración todavía en curso. Búscalo con `docker ps -a` y detenlo. Con el juego detenido, el estado del bloqueo se lee con

  ```sh
  docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 status --data-dir /data
  ```

  Si el rechazo sigue aunque ningún contenedor use el volumen, haz las comprobaciones de [OPERATIONS.md](OPERATIONS.md#1-inicio-estado-y-parada) (bloqueo que hay que quitar a mano) y solo después quita el bloqueo, con el juego detenido:

  ```sh
  docker run --rm -v scattafrase_scattafrase-data:/data --entrypoint node ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 -e "require('node:fs').rmSync('/data/.server.lock',{force:true});require('node:fs').rmSync('/data/.server.sock',{force:true})"
  ```

- **Actualización fallida**: vuelve a poner la versión anterior (sección 11). Las migraciones crean antes una copia `pre-migration`; si esa copia falla, la migración no empieza.
- **Recuperación desde una copia**: detén el juego, restaura (sección 9) y arranca. Si la restauración se interrumpe, lee el mensaje y consulta [OPERATIONS.md](OPERATIONS.md#3-restaurar-con-el-servidor-detenido).
- **Sin conexión a Internet**: tras la primera descarga el juego arranca y funciona sin Internet (`pull_policy: missing`). Solo `docker compose pull --policy always` (es decir, descargar una versión nueva) necesita Internet. Una máquina que nunca se ha conectado usa la sección 14.

## 16. Datos, red y seguridad

### Datos: volumen con nombre o carpeta del ordenador

Por defecto: volumen con nombre (`scattafrase_scattafrase-data`), dentro del espacio de Docker, con permisos correctos por sí solos. Alternativa: una carpeta del ordenador, sustituyendo en `compose.yaml` la línea del volumen por `- ./datos:/data` y añadiendo `user: "<uid>:<gid>"` iguales al propietario de la carpeta (`id -u`, `id -g`). La carpeta debe existir, estar dedicada a ScattaFrase y tener permiso de escritura para ese usuario; el juego rechaza una carpeta sin permiso de escritura o con otro contenido, sin modificarla.

**NFS y SMB (recursos compartidos en red) NO son compatibles para `/data`.** SQLite en modo WAL necesita bloqueos POSIX fiables y una memoria compartida (`-shm`) coherente: en NFS/SMB los bloqueos pueden faltar o no respetarse y la base de datos puede corromperse en silencio; el bloqueo «un servidor por carpeta» también pierde sentido: en un sistema de archivos en red reconocido (Linux: NFS, SMB/CIFS, Ceph, 9p, AFS) el bloqueo concede una carpeta libre pero nunca recupera automáticamente un resto. Usa siempre un sistema de archivos local (ext4, xfs, btrfs, APFS, NTFS local/ext4 de WSL2). Nunca montes `/data` desde otro ordenador.

### Red, QR y editor

- **Enlaces y QR** son siempre `SCATTAFRASE_PUBLIC_URL/join?code=…`: nunca la dirección del contenedor ni el nombre `scattafrase` (probado en el Presentador, en el Tablero y en el Presentador abierto desde `localhost`). En el propio ordenador `http://localhost:8080` funciona incluso con una URL pública equivocada; los teléfonos solo entran por la IP LAN.
- **Origen.** Las peticiones con un `Host` u `Origin` ajenos se rechazan (403), tanto en HTTP como en la conexión en tiempo real (defensa contra el DNS rebinding). Se aceptan la URL pública, loopback, las direcciones del contenedor y su nombre cuando coinciden con `Host`.
- **Límites de frecuencia.** Tras el NAT de Docker todos los teléfonos llegan desde la misma dirección: probado con Tablero, Presentador y 10 jugadores que entran y se reconectan dos veces, con los límites normales, sin `RATE_LIMITED`.
- **Editor `/contenuti`.** Sin contraseña solo acepta peticiones de la máquina del servidor; tras Docker ninguna lo es, así que queda cerrado para todos, incluso desde `localhost` y con `X-Forwarded-For: 127.0.0.1`. Con `SCATTAFRASE_EDITOR_PASSWORD` pide inicio de sesión; contraseña errónea rechazada, sesión que caduca, cierre de sesión.
- `network_mode: host` no se usa ni hace falta (no funciona en Docker Desktop y quita el aislamiento).

### Seguridad

Usuario no root (uid/gid 1000); sistema de archivos de solo lectura con `/tmp` en memoria; `cap_drop: ALL`; `no-new-privileges`; sin `privileged`, sin `docker.sock`, sin montajes aparte del volumen de datos; límites de memoria (768 MB) y procesos (256); secretos generados en `/data/config.env` (permisos 0600), nunca en los registros; sin telemetría ni llamadas salientes (probado en una red Docker `--internal`: el juego arranca y funciona). **Límites**: HTTP sin cifrar (red de casa, sin TLS); quien puede usar `docker` en el ordenador puede leer los datos; el juego no debe exponerse a Internet.

**Vulnerabilidades conocidas de la base.** El análisis de la imagen (Trivy, base de datos actualizada el día de la prueba) no señala vulnerabilidades críticas; queda una vulnerabilidad alta en la biblioteca C del sistema (`CVE-2026-146838`, conversión de caracteres para la codificación CP1255, usada solo por la configuración regional yidis `yi_US`), para la que Debian aún no ha publicado una corrección. La imagen no contiene datos de idioma más allá de los básicos y la aplicación no selecciona configuraciones regionales del sistema: la condición de activación es inalcanzable. La base se actualizará en cuanto exista una corrección.

## 17. Estado de las pruebas

- Pruebas de los contenedores en runners nativos de GitHub para amd64 y arm64: superadas en runners nativos amd64 y arm64 (31 comprobaciones por arquitectura, mismas imágenes que los archivos de la release).
- Medidas detalladas en Apple Silicon: arm64 nativo, amd64 emulado (sección 18).
- **No probado** en NAS físicos, Raspberry Pi físicas, PC Windows o Linux físicos, ni en una velada completa con teles y teléfonos reales. Los informes de quien pruebe estas configuraciones son bienvenidos: [incidencias](https://github.com/sterzuccio/scattafrase/issues/new/choose).

### Lista de pruebas físicas (por hacer; aún no hechas)

**Raspberry Pi 4 (4 GB)** — anota en cada punto resultado, fecha, versión de la imagen y notas:

1. `uname -m` = `aarch64`; `cat /etc/os-release`; `docker version`, `docker compose version`; modelo y soporte de `/data` (SD o SSD).
2. Descarga desde el registro (`docker compose pull --policy always`) o `docker load` del archivo arm64 con `sha256sum --check --ignore-missing SHA256SUMS`; `docker image ls`.
3. `docker compose up -d`; tiempo hasta *healthy* (también tras reiniciar la Raspberry Pi).
4. Desde un teléfono: QR y entrada; Tablero en una tele o un PC; Presentador en un teléfono.
5. Partida con 6 y luego 10 teléfonos: sin `RATE_LIMITED`, sin desconexiones, latencia percibida de los turnos.
6. `docker stats` en reposo y en partida (RAM, CPU), `vcgencmd measure_temp` y `vcgencmd get_throttled`.
7. Desconectar y reconectar el Wi‑Fi de un teléfono; reiniciar el contenedor a mitad de partida; **cortar la alimentación** a mitad de partida y volver a arrancar: la partida continúa, sin errores de base de datos.
8. Copia, traslado fuera de Docker, restauración en un volumen nuevo; restauración de una copia creada en un Mac.
9. Parada con `docker stop` (tiempo) y con un reinicio del sistema.
10. Editor: cerrado sin contraseña; con contraseña, inicio de sesión y edición de una frase de prueba.
11. Memoria: confirmar que 768 MB bastan; anotar el pico.

**NAS** — los mismos puntos 2‑11 más: arquitectura real del NAS; versión de Docker/Container Manager; soporte de las opciones de seguridad del archivo Compose; volumen local (no NFS/SMB); persistencia tras actualizar el NAS; nombre de host estable; cortafuegos del NAS.

## 18. Detalles técnicos

### Qué contiene la imagen

- Base final **`gcr.io/distroless/nodejs24-debian13`** (Debian 13, glibc 2.41, Node.js 24.24), fijada por la huella del índice multiarquitectura `sha256:51e7a46572a894c9c7be64145d557fc3f9ae167d52b86aa9dcf8daea99d06e55` (comprobada el 23/12/2026; actualizar solo tras verificar compatibilidad y análisis). Solo Node.js y las bibliotecas del sistema imprescindibles: **sin shell, sin apt/dpkg/perl, sin npm, corepack ni yarn**. Por eso `docker exec <contenedor> sh` no existe; se inspecciona con `docker exec <contenedor> node -e '…'`. Las etapas de construcción usan `node:24.21.0-bookworm-slim`, que no acaba en la imagen. Alpine no se adopta (musl no cualificado para `better-sqlite3`); la base distroless llevó la imagen arm64 de 390 MB a 266 MB, con muchas menos vulnerabilidades conocidas.
- Catálogos oficiales: `catalogs/` junto a `examples/` (solo lectura, verificable con `catalogs/SHA256SUMS`).
- Aplicación: el paquete de código fuente oficial del commit, instalado con el instalador oficial (`npm ci` con `strict-allow-scripts`, `npm run build`). En la imagen: `.output`, `bootstrap`, `server`, `shared`, `database`, `examples`, `package.json`, `RELEASE.json`, licencia, `NOTICE.md`, `CHANGELOG.md` y un `node_modules` mínimo (`better-sqlite3` con un solo binario glibc para la arquitectura, más `zod`). Sin repositorio git, pruebas, herramientas de desarrollo, datos, secretos, copias ni archivos `.env`.
- Arranque: `node bootstrap/scripts/desktop-cli.mjs serve --detached --data-dir /data --port 3000` (el supervisor de escritorio sin lanzador): líneas JSON en stdout (= `docker logs`), prepara `/data`, genera los secretos en `/data/config.env` en el primer arranque, aplica las migraciones con **copia automática antes de cada migración**, mantiene un solo servidor por carpeta de datos (`/data/.server.lock`) y con SIGTERM/SIGINT se detiene en orden. El comando del contenedor es `node bootstrap/scripts/desktop-cli.mjs`: por eso `docker run … <imagen> restore-backup …` ejecuta los comandos de datos.
- Usuario uid/gid 1000 (sin entrada en `/etc/passwd`, de ahí `HOME=/tmp`), `VOLUME /data`, `EXPOSE 3000`, `STOPSIGNAL SIGTERM`, etiquetas OCI (licencia PolyForm-Noncommercial-1.0.0), un `HEALTHCHECK` real: `/api/health` debe responder `status: "ready"` (base de datos abierta, migraciones aplicadas), con `fetch` y sin `curl`.
- Variables fijadas: `NITRO_HOST=0.0.0.0`, `HOST=0.0.0.0`, `SCATTAFRASE_ADVERTISE_LAN=0` (las interfaces del contenedor no son accesibles para los teléfonos: enlaces y QR nunca las anuncian).

### Construir las imágenes desde el código fuente

Quien usa el registro o el archivo de la release **no** tiene que construir nada. Para construir hacen falta Docker con buildx, Node.js 24 y acceso a npm solo durante la construcción:

```sh
git clone https://github.com/sterzuccio/scattafrase.git && cd scattafrase
git checkout v2.3.0-rc.1            # o el commit deseado
npm ci                              # lo necesita la herramienta de empaquetado
node docker/build-images.mjs --work <carpeta-de-trabajo-fuera-del-repositorio> --gzip
# una sola arquitectura (por ejemplo en un ordenador arm64 o amd64 nativo):
node docker/build-images.mjs --work <carpeta> --arches arm64 --gzip
```

Pasos: `release:pack` del commit → contexto de construcción (`scattafrase-<versión>.tar.gz`, `assemble.mjs`, `healthcheck.mjs`, `.dockerignore`) → `docker buildx build` para `linux/arm64` y luego `linux/amd64` en secuencia (etapa de construcción en la plataforma nativa, sin emulación) → `--load` con las etiquetas locales `scattafrase:<versión>-<arch>` → `docker save` por arquitectura (cada archivo contiene `scattafrase:<versión>-<arch>` y `scattafrase:<versión>`) → `SHA256SUMS` e `IMAGES_MANIFEST.json`. Las etiquetas `scattafrase:*` son solo locales. Las imágenes del registro tienen los mismos manifiestos y capas que los archivos de la release, con un índice multiarquitectura añadido.

### Un solo contenedor por volumen

El propietario de la carpeta de datos mantiene abierto durante toda la vida del proceso un socket local (`/data/.server.sock`); el núcleo lo cierra solo cuando el proceso termina de cualquier forma (incluso `kill -9` o parada del contenedor) y lo mantiene abierto mientras el proceso vive, aunque esté bloqueado durante minutos, suspendido (`SIGSTOP`, `docker pause`) o con la VM en pausa. Un segundo contenedor en el mismo volumen se conecta al socket: si responde, o no se puede establecer otra cosa, la carpeta está **ocupada** y el segundo se niega con `in-use` (lo que ve el usuario: el segundo contenedor se reinicia una y otra vez y se queda en `health: starting`); solo un socket que nadie escucha demuestra que el propietario ha muerto, y se recupera enseguida. Ningún tiempo de espera decide nunca que un propietario ha muerto. Reinicio, recreación y `kill -9` vuelven a arrancar en pocos segundos. El rechazo de un segundo contenedor llega tras unos 30 s (arm64) o 50 s (amd64 emulado) porque el supervisor reintenta hasta 20 veces: en ese tiempo el segundo contenedor no abre ni modifica nada.

Casos conservadores (la carpeta sigue ocupada hasta que alguien quita `.server.lock` tras comprobar que no hay ningún servidor en marcha): bloqueo sin socket dejado por otro espacio de procesos o por una versión 2.0.x; bloqueo ilegible o dañado; bloqueo de un arranque anterior en una carpeta que no es un sistema de archivos local (bind mount desde macOS en Docker Desktop, FUSE, 9p); cualquier resto en un sistema de archivos en red. En cambio, un bloqueo dejado por otra máquina (otro nombre de host) con el socket ya cerrado se recupera solo (probado: *healthy* en 4 s); solo un bloqueo sin socket sigue ocupado, y se quita con el comando de la sección 15. Donde el sistema de archivos no admite sockets (algunos bind mounts de macOS, FAT/exFAT, SMB) y para rutas de más de unos 100 bytes, el servidor usa un socket en `/tmp` o solo el archivo de bloqueo, con la misma regla conservadora. Procedimiento: [OPERATIONS.md](OPERATIONS.md).

### Medidas (Apple Silicon, Docker Desktop 29, imagen distroless)

Las pruebas están en `docker/qa-docker.mjs`. **arm64 es nativo; amd64 está emulado**: para amd64, tiempos y consumos no representan una máquina x86.

| | arm64 (nativo) | amd64 (emulado) |
|---|---|---|
| Imagen (motor Docker, sin comprimir) | 268 MB | 261 MB |
| Arranque hasta *healthy* | 3,1 s | 4,2 s |
| `docker restart` hasta *healthy* | 3,4 s | 4,5 s |
| `kill -s KILL` y reinicio hasta *healthy* | 4,9 s | 6,0 s |
| Rechazo de un segundo contenedor en el mismo volumen (`in-use`) | 33 s | 49 s |
| Parada (`docker stop`) | 0,16 s, código 0 | 0,16 s, código 0 |
| RAM en reposo | 122 MiB | 212 MiB |
| RAM en partida (12 clientes y ráfaga de peticiones) | 166 MiB | 279 MiB |
| Importación de 20.000 soluciones (80.000 pistas), límite 768 MiB | 5,9 s, pico 280 MiB | 8,0 s, pico 427 MiB |
| Misma importación con límite 1 GiB / 512 MiB | pico 291 / 272 MiB | pico 433 / 398 MiB |
| Procesos | 15 | 15 |

Ningún `OOMKilled`, ni siquiera con 512 MiB. 768 MiB es el límite cualificado: garantiza la importación de un archivo de 20.000 soluciones con 4 pistas. Con límites más bajos (Raspberry Pi o NAS configurados por debajo de unos 700 MiB) la importación estándar funcionó en las pruebas pero no está garantizada: un archivo grande, con pistas o notas muy largas, puede agotar la memoria. En esos dispositivos conviene importar archivos más pequeños.

### Problemas conocidos

- **Corregido: dos servidores en el mismo volumen.** El antiguo latido de 5 s con caducidad de 20 s permitía a un segundo contenedor quedarse con la carpeta de datos de un propietario vivo pero bloqueado. Reproducido con contenedores reales y resuelto con el bloqueo gestionado por el núcleo descrito arriba. No verificado en Windows (named pipes) ni en NFS/SMB reales; los sistemas de archivos en red siguen sin ser compatibles.
- El registro `ready` del supervisor muestra `urls` con `localhost:3000`: es solo informativo; enlaces y QR usan la URL pública.
- Docker Desktop (macOS/Windows) no hace accesible la IP del contenedor desde el ordenador: no hace falta, se usa el puerto publicado.
