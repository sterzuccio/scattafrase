# Administrar ScattaFrase

[Italiano](../OPERATIONS.md) · [English](../en/OPERATIONS.md) · [Français](../fr/OPERATIONS.md) · **Español** · [Deutsch](../de/OPERATIONS.md)

[Resumen](README.md) · [Instalación](INSTALL.md) · [Jugar](USER_GUIDE.md)

Ejecuta los comandos en la carpeta de la aplicación instalada. Usa `npm.cmd` en PowerShell. Si cambias la carpeta de datos, define `SCATTAFRASE_DATA_DIR` o añade `--data-dir` con la ruta absoluta a cada comando. En npm coloca las opciones después de `--`, por ejemplo `npm run backup -- --data-dir "/srv/scattafrase-data"`. Con Docker, arranque, copias, restauración, actualización y vuelta atrás usan los comandos de [DOCKER.md](DOCKER.md); el formato y las reglas de las copias son los descritos aquí.

## 1. Inicio, estado y parada

- Linux / macOS / Raspberry Pi OS — `./bootstrap/start.sh`
- Windows — `.\bootstrap\start.cmd`
- `npm run check` — `/api/health`
- Ctrl+C / SIGTERM

La comprobación verifica versión, esquema y base de datos. Si el servidor está parado, arranca uno temporal en `127.0.0.1`, lo prueba y lo detiene. **Esto puede migrar la base de datos.** Al volver a una versión anterior, haz la comprobación desde la carpeta antigua. Una parada normal consolida el WAL de SQLite y libera el bloqueo. `SCATTAFRASE_LOG_LEVEL` regula los registros de la terminal y systemd.

Solo se admite un servidor por carpeta de datos. El servidor en marcha mantiene abierto también `.server.sock`, que el sistema solo cierra cuando el proceso termina: un servidor lento, suspendido u ocupado nunca se sustituye, y tras un fallo el siguiente inicio recupera el bloqueo de inmediato. No se admiten carpetas de datos en sistemas de archivos de red (NFS, SMB); un bloqueo de otro equipo o de un formato anterior espera una comprobación manual. Tras un fallo el inicio suele recuperar `.server.lock`. Elimina un bloqueo persistente solo tras confirmar que no hay servidor, instalación, migración ni restauración en curso. Si se interrumpió la recuperación, realiza las mismas comprobaciones y ejecuta `rmdir .server.lock.reclaim` en la carpeta de datos. Si no está vacía, detente e inspecciónala.

**Cuando el bloqueo sigue activo y hay que quitarlo a mano.** ScattaFrase sustituye un bloqueo solo cuando puede demostrar que el servidor anterior ha terminado; ante la duda, no arranca. Nunca bastan el tiempo transcurrido, la hora guardada en el bloqueo ni un reinicio que no se pueda comprobar. Por eso el rechazo puede continuar aunque no haya ningún servidor en marcha, en particular:

- tras un cierre inesperado de una versión 2.0.x, si se arranca la nueva versión sin reiniciar el ordenador;
- tras un reinicio, si la carpeta de datos está en una carpeta compartida o montada desde otra máquina o una máquina virtual (por ejemplo, una carpeta del Mac montada en Docker Desktop);
- si el número de proceso guardado en el bloqueo se ha asignado a otro programa Node.js en marcha.

Antes de quitar `.server.lock` a mano:

1. Comprobar que ningún servidor ScattaFrase usa la carpeta, **en cada ordenador, contenedor o máquina virtual que la vea**: `node bootstrap/scripts/desktop-cli.mjs status --data-dir <carpeta>`, `systemctl status scattafrase`, `docker ps`, la aplicación de escritorio cerrada. En Linux y macOS, con el servidor parado, `lsof <carpeta>/.server.sock` no debe mostrar ningún proceso.
2. Comprobar que no hay ninguna instalación, actualización, migración o restauración en curso.
3. Solo entonces quitar `.server.lock` (y `.server.sock`, si existe) de la carpeta de datos y volver a arrancar.

Las carpetas de datos en sistemas de archivos de red (NFS, SMB, AFP) no son compatibles: en Linux el bloqueo nunca se recupera automáticamente; en macOS y Windows el bloqueo solo protege frente a arranques en el mismo ordenador, así que no se debe usar la misma carpeta de red desde dos ordenadores.

## 2. Copia completa

Sustituye `BACKUP_ID` por un identificador de la lista o la ruta del archivo.

```bash
npm run backup
npm run backup:list
npm run backup:verify -- BACKUP_ID
```

La copia en caliente obtiene una instantánea coherente de SQLite, verifica su integridad e incluye programas desde el esquema 11, contenidos gestionados, metadatos y copias del editor. Un manifiesto recoge las versiones y huellas. Se excluyen `config.env`, bloqueos, temporales y copias completas anteriores. Protege los secretos por separado. Si queda pendiente una escritura del editor tras varios intentos, reinicia el servidor y repite.

Copia los archivos importantes de `backups/data/` a un almacenamiento externo seguro **junto con su `.sha256`**. Los nombres empiezan por `scattafrase-data-` e incluyen un identificador UTC y el motivo. La retención es por tipo: se conservan las diez últimas copias `manual` y, por separado, las diez últimas `pre-restore`; diez copias manuales nunca eliminan una `pre-restore`, un tipo con menos de diez no pierde nada y solo se poda al crear una nueva del mismo tipo. Las copias `pre-migration` nunca se purgan automáticamente. Si falla la copia obligatoria se bloquea la migración.

## 3. Restaurar con el servidor detenido

Detén el servidor con Ctrl+C o `sudo systemctl stop scattafrase`. Primero simula sin escribir. Revisa los cambios previstos antes de confirmar por separado.

```bash
npm run restore -- BACKUP_ID
```

```bash
npm run restore -- BACKUP_ID --yes
```

La herramienta valida huellas, rutas seguras, ausencia de enlaces, manifiesto, base y esquema. Mueve los archivos ajenos señalados fuera de las carpetas gestionadas. Un esquema más reciente exige una versión más reciente. Uno antiguo se migra al arrancar. La copia `pre-restore` guarda el estado actual antes de sustituirlo. Se conserva `config.env`. En otro equipo instala, transfiere el archivo con su huella, restaura por ruta y arranca.

La restauración mueve archivos por etapas. Ante `annullato (rolled back): i dati sono invariati` corrige el espacio o los permisos y repite. Tras un corte o `could not be fully rolled back`, `.restore-in-progress` bloquea inicio, copias, instalación y migración. Conserva el marcador y, con el servidor parado, restaura de nuevo el archivo original o la copia `pre-restore` indicada en el mensaje. La restauración correcta elimina el marcador y borra automáticamente los restos de la interrumpida (`.restore-staging-*`, `.restore-previous-*`, `.restore-*.sqlite`, solo nombres exactos, cada borrado queda registrado); `.restore-previous-*` se conserva si la copia `pre-restore` indicada no se puede verificar.

## 4. Actualizar

Crea una copia y guarda el archivo y la huella fuera del equipo. Detén el servidor. Extrae la versión nueva junto a la anterior. Sigue [Instalación](INSTALL.md) con **la misma carpeta de datos**. Guarda también la copia `pre-migration` fuera del equipo. Inicia la versión nueva, ejecuta `npm run check` y regenera la unidad de servicio si existe.

### De 2.0.0-rc.2 a 2.3.0-rc.1

Haz primero una copia completa y cópiala, con su archivo `.sha256`, fuera del ordenador. El esquema de la base de datos sigue en 12: la actualización no aplica migraciones y por tanto no crea una copia `pre-migration`. Los catálogos oficiales, Clásico (5.800 frases), Junior (1.500 frases italianas) y Familia (1.301 frases italianas aptas), aparecen en el primer inicio sin modificar tus frases, cambios, exclusiones, historial ni preferencias; si no los quieres, desactívalos en Contenido → Catálogos. Para volver atrás, reinstala la versión anterior y restaura la copia hecha antes de actualizar: si con la nueva versión has guardado o importado frases, la versión anterior mostraría solo esas sobre los mismos datos. Con los paquetes para ordenador y con Docker, actualizar es sustituir el paquete o la imagen: consulta [DOWNLOADS.md](DOWNLOADS.md).

**Importaciones grandes y memoria.** Una importación de hasta 20.000 soluciones está cualificada con 768 MiB de memoria disponibles para el servidor. Con menos de unos 700 MiB no se garantiza importar archivos muy grandes: el juego lo rechaza antes de empezar y no modifica ningún dato.

### De 2.0.0-rc.1 a 2.0.0-rc.2

El esquema de la base de datos no cambia (12): la actualización no aplica migraciones y por tanto no crea una copia `pre-migration`. Sigue el procedimiento anterior; la instalación indica «ninguna migración que aplicar» y deja intactos `config.env`, sesiones, partidas y tus frases y ruedas propias. En Windows la rc.2 ya no necesita `--no-check`. Para volver a la rc.1, inicia la rc.1 desde su carpeta con el mismo directorio de datos (posible porque el esquema es el mismo; los cambios hechos con la rc.2 permanecen), o restaura la copia hecha antes de actualizar con `npm run restore -- <copia> --yes` desde la carpeta de la rc.1. No se prevé ni se promete ningún downgrade de la base: la vuelta segura es siempre restaurar una copia.

## 5. Volver a la versión anterior

Detén el servidor nuevo. Desde su carpeta ejecuta `npm run backup:list`. Si la actualización migró la base de datos, restaura la copia `pre-migration` de esa actualización según la sección 3. **Si no la migró (por ejemplo de la 2.0.0-rc.2 a la 2.3.0-rc.1), esa copia no existe: restaura la copia manual hecha justo antes de actualizar**, no una `pre-migration` más antigua. **Vuelve a la carpeta antigua antes de arrancar o ejecutar `npm run check`**. Regenera el servicio anterior si procede. Los cambios posteriores quedan solo en la copia `pre-restore`: restáurala con la versión nueva (obligatorio si la actualización migró la base de datos).

## 6. Arranque automático opcional en Linux y Pi

Instala primero de forma normal y detén el servidor en primer plano. Como usuario sin privilegios propietario de los datos, genera la unidad desde la aplicación. Puedes añadir `--user` y `--data-dir` antes de la redirección.

```bash
node bootstrap/scripts/scattafrase.mjs service > scattafrase.service
```

Revisa la ruta absoluta de Node y el usuario. Los secretos proceden de `config.env`. La unidad limita las escrituras a la carpeta de datos, se detiene con SIGTERM y solo reinicia tras un fallo. Para activarla ejecuta estos comandos.

```bash
sudo install -m 0644 scattafrase.service /etc/systemd/system/scattafrase.service
sudo systemctl daemon-reload
sudo systemctl enable scattafrase
sudo systemctl start scattafrase
systemctl status scattafrase
```

Consulta `journalctl -u scattafrase -f`. Tras cinco fallos en diez minutos, corrige la causa, ejecuta `sudo systemctl reset-failed scattafrase` y vuelve a arrancar. Regenera la unidad si cambian las rutas de la aplicación, Node o los datos. Para quitar solo el servicio usa estos comandos.

```bash
sudo systemctl disable --now scattafrase
sudo rm /etc/systemd/system/scattafrase.service
sudo systemctl daemon-reload
```

## 7. Pi por HDMI

El servicio solo arranca el servidor. Crea una partida desde el móvil del presentador. En el escritorio de la Pi abre `http://localhost:3000/board`, introduce el código y pulsa F11 para alternar la pantalla completa. Desactiva el apagado de pantalla en los ajustes. Cerrar el tablero de solo lectura no interrumpe la partida.

## 8. Traslado de datos y acceso privado

Detén el servidor y mueve toda la carpeta con `config.env` y `backups/`. Usa la nueva ruta en cada comando y regenera la unidad systemd si procede. Limita el servidor a una red local de confianza y protege la configuración. Sin contraseña del editor evita un proxy inverso local. Si solo aparecen direcciones locales, revisa la red y `SCATTAFRASE_PUBLIC_URL`. En el móvil, `localhost` apunta al propio móvil.

## Actualizar con un catálogo personal

Antes de actualizar un catálogo personal, crea una copia de seguridad y expórtalo. Los catálogos oficiales ya están activos: no hay que importarlos. Cuando importes tus propios archivos, revisa los conflictos y conserva los registros existentes para mantener tus cambios. Un archivo de importación admite hasta 20.000 soluciones y unos 40 MB, menos si el servidor tiene poca memoria (unos 22 MB con Docker y los 768 MB de los archivos Compose oficiales); si es mayor se rechaza con HTTP 413 `IMPORT_TOO_LARGE`. Tras cinco contraseñas erróneas el editor permite un intento cada 30 segundos por dirección e indica la espera real (`Retry-After`).

### Paso a la 2.3.0-rc.1: catálogos oficiales

En el primer arranque de la 2.3.0-rc.1 los cinco catálogos Clásico oficiales (italiano, inglés, español, francés, alemán) están activos aunque la carpeta de datos ya contenga frases tuyas, escritas a mano o con el editor. La actualización no modifica ni borra nada: frases personales, cambios, frases desactivadas o eliminadas, identificadores, historial de partidas y preferencias se mantienen, y un segundo arranque da el mismo resultado. Tus frases sin clasificar siguen en el público Clásico. Junior y Familia solo se usan si los eliges explícitamente en la configuración de la partida. Si no quieres un catálogo oficial, desactívalo en Contenido → Catálogos: seguirá desactivado en las actualizaciones posteriores.
