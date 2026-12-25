# Instalar ScattaFrase

[Italiano](../INSTALL.md) · [English](../en/INSTALL.md) · [Français](../fr/INSTALL.md) · **Español** · [Deutsch](../de/INSTALL.md)

[Resumen](README.md) · [Jugar](USER_GUIDE.md) · [Administración](OPERATIONS.md)

> ¿Prefieres no instalar Node.js? Los paquetes para ordenador y las imágenes Docker no lo necesitan: consulta [DOWNLOADS.md](DOWNLOADS.md) y, para Docker, [DOCKER.md](DOCKER.md) (la imagen se descarga del registro sin cuenta).

## 1. Requisitos

Usa una cuenta sin privilegios. Reserva unos 600 MB más el espacio para datos. La instalación descarga dependencias de Internet. Para jugar basta la red local. Instala [Node.js](https://nodejs.org/en/download) 24 LTS de 64 bits, desde 24.15 dentro de la serie 24. npm 11 debe aplicar `strict-allow-scripts`. Se probaron juntos Node 24.21 y npm 11.19. Abre otra terminal.

```sh
node -v
npm -v
```

En PowerShell usa `npm.cmd`. Las pruebas anteriores cubrieron Apple Silicon y contenedores Linux arm64, incluida la emulación x64. La instalación se probó en Linux x64 aislado. Los Mac Intel solo se han probado en un runner alojado por GitHub, no en un Mac físico; faltan por probar las Pi físicas. Los scripts de Windows (cmd y PowerShell) se ejecutaron en un runner de Windows Server alojado por GitHub; no se han probado en un PC físico con Windows 10/11.

## 2. Comprobar la descarga

Abre la carpeta con `scattafrase-2.3.0-rc.1.tar.gz` y `SHA256SUMS` de la misma versión. Ejecuta el comando de tu sistema. En Windows compara a mano la huella con el archivo. **Detente si no coincide.**

- Linux / Raspberry Pi OS — `sha256sum --check --ignore-missing SHA256SUMS`
- macOS — `shasum -a 256 --check --ignore-missing SHA256SUMS`
- PowerShell — `Get-FileHash .\scattafrase-2.3.0-rc.1.tar.gz -Algorithm SHA256`

## 3. Extraer e instalar

Usa una carpeta de instalación nueva. Detente ante el primer error. Si quieres elegir dónde guardar los datos, lee primero la sección 4.

### Linux / macOS / Raspberry Pi OS

```bash
mkdir -p "$HOME/scattafrase"
tar -xzf scattafrase-2.3.0-rc.1.tar.gz -C "$HOME/scattafrase"
cd "$HOME/scattafrase/scattafrase-2.3.0-rc.1"
./bootstrap/install.sh
```

### Windows PowerShell

```powershell
New-Item -ItemType Directory -Force -Path "$HOME\scattafrase" | Out-Null
tar.exe -xzf scattafrase-2.3.0-rc.1.tar.gz -C "$HOME\scattafrase"
Set-Location -LiteralPath "$HOME\scattafrase\scattafrase-2.3.0-rc.1" -ErrorAction Stop
.\bootstrap\install.cmd
```

El instalador comprueba Node, npm, las versiones fijadas y la política de scripts. Prepara el almacenamiento privado y crea `config.env` con un secreto aleatorio solo si falta. Ejecuta `npm ci --omit=dev`, compila en `.output/` e inicializa o migra SQLite. Si falla la copia completa, la migración se detiene antes de empezar.

Al final comprueba la versión, el esquema y la base mediante `/api/health` en un servidor temporal en `127.0.0.1` y lo detiene. La opción `--no-check` omite la prueba. No se instala ningún servicio. Antes de instalar detén el servidor que esté usando estos datos.

## 4. Datos y ajustes

- Linux / Raspberry Pi OS — `~/.local/share/scattafrase` (`$XDG_DATA_HOME/scattafrase`)
- macOS — `~/Library/Application Support/scattafrase`
- Windows — `%APPDATA%\scattafrase`

Usa `--data-dir` con una ruta absoluta en cada comando o define `SCATTAFRASE_DATA_DIR`. Elige una carpeta vacía o ya dedicada a ScattaFrase, fuera de la aplicación incluso al resolver enlaces. Guarda SQLite y su registro WAL, contenidos, metadatos y copias. Restringe el acceso. FAT32 y exFAT no aplican permisos por usuario.

Dentro de la carpeta de datos

| Ruta | Función |
|---|---|
| `scattafrase.sqlite` (+ `-wal`, `-shm`) | Partidas y sesiones |
| `phrases/`, `wheels/`, `games/`, `presets/` | Contenidos gestionados |
| `.editor/` | Metadatos y registro del editor |
| `backups/content/` | Copias del editor |
| `backups/data/` | Copias completas |
| `.server.lock` | Bloqueo del servidor |

En `config.env` escribe un `NOMBRE=valor` por línea. Evita comillas, espacios, `#` y barras inversas en los valores. Un `#` al inicio indica un comentario. Nunca pongas aquí `SCATTAFRASE_DATA_DIR` ni `SCATTAFRASE_DB`.

- `NUXT_SESSION_SECRET` debe ser privado y contener al menos 32 caracteres aleatorios.
- `SCATTAFRASE_EDITOR_PASSWORD` permite acceder desde la red con un mínimo de 10 caracteres y exige iniciar sesión en todos los equipos. Sin ella solo se accede desde el servidor. Evita en ese caso un proxy inverso local.
- Por defecto `HOST` escucha en todas las interfaces y `PORT` vale `3000`. Usa `SCATTAFRASE_PUBLIC_URL` para cambiar la dirección de enlaces y códigos QR.
- `SCATTAFRASE_LOG_LEVEL` — `debug`, `info`, `warn`, `error`.

## 5. Arrancar y conectar

- Linux / macOS / Raspberry Pi OS — `./bootstrap/start.sh`
- Windows — `.\bootstrap\start.cmd`

Deja abierta la terminal. Usa las direcciones mostradas y busca `"status":"ready"` en la [página de estado](http://localhost:3000/api/health). En los móviles usa la dirección local, sin aislamiento de invitados. Permite Node solo en la red privada. Nunca abras el puerto a Internet. Este ejemplo de Linux solo sirve para la subred indicada.

```bash
sudo ufw allow from 192.168.1.0/24 to any port 3000 proto tcp
```

## 6. Raspberry Pi y solución de problemas

Usa Pi 4 o 5 con Raspberry Pi OS de 64 bits. Comprueba que `uname -m` devuelva `aarch64` y `getconf LONG_BIT` devuelva `64`. Sigue los pasos de Linux. No se admiten Pi 3 o anteriores ni armv7. Ante un error de `better-sqlite3` revisa la arquitectura y Node 24. Para `EADDRINUSE` cambia `PORT` y reinicia. Usa el lanzador incluido en vez de `npm run start`. Consulta [Administración](OPERATIONS.md) para bloqueos, restauraciones interrumpidas, systemd y HDMI.

Para los enlaces de inicio, configura la variable de entorno `SCATTAFRASE_CLI_LANG` como `es`, `en`, `de`, `fr` o `it` (por defecto). Los mensajes de mantenimiento siguen en italiano. Cada pantalla conserva su idioma.
