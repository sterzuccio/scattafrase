# ScattaFrase

[Italiano](../../README.md) · [English](../en/README.md) · [Français](../fr/README.md) · **Español** · [Deutsch](../de/README.md)

> Gira la rueda. Descubre las letras. Adivina la frase.

Un juego de palabras multijugador sin conexión para televisor, ordenador y smartphone, para jugar en la red local.

![El Board durante una manga](../images/board-round.png)

[![Release](https://img.shields.io/github/v/release/sterzuccio/scattafrase?include_prereleases&sort=semver&label=release)](https://github.com/sterzuccio/scattafrase/releases) [![CI](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml) [![CodeQL](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml) [![Node.js 24](https://img.shields.io/badge/node-24%20LTS-339933)](https://nodejs.org/) [![Licencia: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/licencia-PolyForm%20Noncommercial%201.0.0-blue)](../../LICENSE) ![5 languages](https://img.shields.io/badge/UI-it%20%7C%20en%20%7C%20fr%20%7C%20es%20%7C%20de-informational)

> **Versión candidata 2.0.0-rc.2** — [descarga la versión preliminar](https://github.com/sterzuccio/scattafrase/releases/tag/v2.0.0-rc.2). Todavía no es la versión estable.

ScattaFrase es un proyecto independiente con diseño propio. No está afiliado, patrocinado ni respaldado por ningún programa de televisión, cadena o titular de marcas. El nombre se mantiene en italiano en todos los idiomas.

[Descarga](#descarga) · [Instalación](#instalación) · [Cómo se juega](#cómo-se-juega) · [Documentación](#documentación) · [Avisos](#avisos-y-sugerencias) · [Licencia](#licencia)

## Funciones principales

- Multijugador en red local (Wi-Fi o cable), sin cuentas y sin Internet durante el juego.
- **Board** para el televisor: tablero 16:9 legible a distancia, de solo lectura.
- **Host** (presentador): panel de dirección desde móvil u ordenador (partida, mangas, pistas, jugadores, juicio de las respuestas), o partida **sin presentador**.
- **Jugadores** desde el navegador del smartphone, sin instalar apps: se entra con el QR del Board o con el código de la partida.
- Seis modos de juego, interfaz en cinco idiomas (italiano, inglés, francés, español, alemán) y efectos de sonido sintetizados que funcionan sin conexión.
- El estado del juego lo decide el servidor: rueda, letras y puntuaciones no dependen de los móviles, y la solución solo llega al Board y a los jugadores cuando se ha acertado.
- Partidas y sesiones persistentes: tras recargar la página o reiniciar el servidor, el jugador vuelve como el mismo jugador.
- Editor de **Contenidos** para frases, pistas y ruedas, con importación, exportación, copia de seguridad y restauración.
- Datos separados de la aplicación, copia de seguridad completa, actualización y reversión; servicio systemd opcional en Linux.

## Cómo se juega

1. El ordenador servidor ejecuta el juego; el televisor, el presentador y los jugadores abren una página del servidor en el navegador, todos en la misma red local.
2. El presentador crea la partida; el Board muestra un código y un QR, y los jugadores entran desde el móvil eligiendo un nombre.
3. Cada manga muestra una categoría y una frase oculta. Se gira la rueda, se piden letras, se resuelve la frase; el servidor gestiona turnos, tiempos y puntuaciones.
4. Solo el presentador ve la solución y juzga las respuestas, o las juzga el propio servidor en las partidas sin presentador.

Reglas completas: [**guía de usuario**](USER_GUIDE.md).

## Modos de juego

| Modo | En breve |
|---|---|
| **Classic** | Se gira la rueda (24 sectores con bonus y penalizaciones), se piden consonantes, se compran vocales y se responde. |
| **Letras ocultas** | Como Classic, pero las letras ya pedidas no se muestran: hay que recordarlas. |
| **Descubre y adivina** | El presentador descubre letras y cada jugador tiene unos segundos para responder; premio fijo, sin rueda. |
| **Flash** | Unas casillas aparecen un instante; responde quien se reserva primero. |
| **Flash progresivo** | Flash por pasos: cada paso muestra más casillas pero el premio baja. |
| **Cronometrado** | Un jugador corre contra el reloj en varias frases, con revelaciones automáticas, bonus y penalizaciones. |

## Capturas

Capturas reales con datos de ejemplo (interfaz en italiano).

![Inicio](../images/home.png)
![Board en el vestíbulo: código y QR para entrar](../images/board-lobby.png)
![Presentador durante una manga](../images/host-round.png)
![Jugador: el turno en el móvil](../images/player-turn.png)
![Editor de contenidos](../images/editor.png)

## Descarga

**Ya está disponible la segunda versión candidata pública: [ScattaFrase 2.0.0-rc.2](https://github.com/sterzuccio/scattafrase/releases/tag/v2.0.0-rc.2)** (versión preliminar, todavía no la estable).

- Paquete oficial: [`scattafrase-2.0.0-rc.2.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.0.0-rc.2/scattafrase-2.0.0-rc.2.tar.gz) y [`SHA256SUMS`](https://github.com/sterzuccio/scattafrase/releases/download/v2.0.0-rc.2/SHA256SUMS). Es un paquete de código fuente que se instala con los scripts incluidos, no un instalador ejecutable.
- Las descargas automáticas «Source code» de GitHub contienen todo el repositorio y **no** son el paquete oficial.
- Verificación: `sha256sum --check --ignore-missing SHA256SUMS` (macOS: `shasum -a 256 --check --ignore-missing SHA256SUMS`).
- Instalación: extrae el archivo y ejecuta `./bootstrap/install.sh` y `./bootstrap/start.sh` (véase [Instalación](#instalación)).

Es una versión candidata: comunica problemas y sugerencias con los [formularios](https://github.com/sterzuccio/scattafrase/issues/new/choose).

## Instalación

Instala el juego **solo en el ordenador que hará de servidor**: el televisor y los móviles solo necesitan un navegador.

### Requisitos

- [Node.js](https://nodejs.org/en/download) **24 LTS de 64 bits** (24.15 o posterior de la serie 24) con npm 11.
- Unos 600 MB para el juego, más espacio para los datos. Internet solo hace falta durante la instalación, para descargar las dependencias.
- Un navegador moderno en el televisor, el presentador y los móviles, y una red local compartida.

### Desde un archivo de versión

Con el archivo y `SHA256SUMS` en la misma carpeta (Linux; en macOS usa `shasum -a 256 -c SHA256SUMS`):

```bash
sha256sum -c SHA256SUMS &&
  mkdir -p "$HOME/scattafrase" &&
  tar -xzf scattafrase-<versión>.tar.gz -C "$HOME/scattafrase" &&
  cd "$HOME/scattafrase/scattafrase-<versión>" &&
  ./bootstrap/install.sh &&
  ./bootstrap/start.sh
```

Para arrancar de nuevo, ejecuta `./bootstrap/start.sh` desde la misma carpeta. Para Windows, el directorio de datos, la configuración y la resolución de problemas, véase [Instalación](INSTALL.md).

### Desde el código fuente

```bash
git clone https://github.com/sterzuccio/scattafrase.git
cd scattafrase
npm ci --omit=dev --no-audit --no-fund
npm run release:pack
npm run release:verify -- dist/scattafrase-<versión>.tar.gz
cd dist
```

Ahora estás en la carpeta con el archivo y el fichero de control: continúa con los comandos de la sección anterior. En Windows usa `npm.cmd` en lugar de `npm`.

## Red local y conexión de los dispositivos

Tras el arranque, el servidor muestra las direcciones que hay que usar. Con el puerto predeterminado:

- **Board** (televisor): `http://<dirección-del-servidor>:3000/board` y luego el código de la partida;
- **Host**: `http://<dirección-del-servidor>:3000/host`, que debe mantenerse privado porque muestra las soluciones;
- **Jugadores**: escanean el QR del Board o abren `/join` y escriben el código.

En el ordenador servidor puedes usar `localhost`; los demás dispositivos necesitan la dirección de la red local que se muestra al arrancar (por ejemplo `192.168.1.50`). Evita las redes de invitados que aíslan los dispositivos y permite que Node.js acepte conexiones en la red privada. El estado del servidor está en `/api/health` (`"status":"ready"`, versión y esquema).

## Catálogo disponible

El catálogo incluido es **solo italiano**: 3.000 frases con cuatro pistas cada una, en 30 categorías y tres niveles de dificultad. La página de **Contenidos** permite añadir frases y ruedas propias, también en otros idiomas; el catálogo italiano es el único que se distribuye. Información y alcance de los derechos: [catálogo](https://github.com/sterzuccio/scattafrase/blob/main/docs/content/README.md).

## Documentación

La documentación está disponible en cinco idiomas.

| Idioma | Resumen | Instalación | Operación | Guía de usuario |
|---|---|---|---|---|
| Italiano | [README](../../README.md) | [INSTALL](../INSTALL.md) | [OPERATIONS](../OPERATIONS.md) | [USER_GUIDE](../USER_GUIDE.md) |
| English | [README](../en/README.md) | [INSTALL](../en/INSTALL.md) | [OPERATIONS](../en/OPERATIONS.md) | [USER_GUIDE](../en/USER_GUIDE.md) |
| Français | [README](../fr/README.md) | [INSTALL](../fr/INSTALL.md) | [OPERATIONS](../fr/OPERATIONS.md) | [USER_GUIDE](../fr/USER_GUIDE.md) |
| Español | este archivo | [INSTALL](INSTALL.md) | [OPERATIONS](OPERATIONS.md) | [USER_GUIDE](USER_GUIDE.md) |
| Deutsch | [README](../de/README.md) | [INSTALL](../de/INSTALL.md) | [OPERATIONS](../de/OPERATIONS.md) | [USER_GUIDE](../de/USER_GUIDE.md) |

Otros documentos: [Dependencias](../DEPENDENCIES.md) · [Licencias de terceros](../THIRD_PARTY_LICENSES.md) · [Changelog](../../CHANGELOG.md).

## Plataformas y límites conocidos

| Plataforma | Estado |
|---|---|
| macOS en Apple Silicon (arm64) | verificada en ejecución |
| Linux x64 (contenedor) | verificada en ejecución |
| Raspberry Pi 4 y 5 con Raspberry Pi OS de 64 bits | compatible sobre el papel, **aún no validada** en hardware físico |
| Windows 10/11 nativo | scripts `.cmd` y PowerShell ejecutados en un runner Windows Server alojado, **no en un equipo Windows 10/11 ni en una red física**; `--no-check` ya no es necesario desde 2.0.0-rc.2 (2.0.0-rc.1 lo exigía) |
| macOS en Intel | **aún no validado** |
| Raspberry Pi OS de 32 bits, armv7, Pi 3 o anteriores | no compatibles |

Una velada completa con un televisor y móviles reales aún no se ha validado. Se agradecen los avisos de quienes prueben estas configuraciones. No hay instaladores ni imágenes de Docker.

## Avisos y sugerencias

Para un fallo, una propuesta, una sugerencia, un error del catálogo o de la documentación, abre una [incidencia](https://github.com/sterzuccio/scattafrase/issues/new/choose) con el formulario adecuado. Indica la versión (de `/api/health`), el sistema, el navegador, el dispositivo y el modo de juego. No adjuntes contraseñas, tokens, bases de datos, copias de seguridad, `config.env` ni direcciones privadas.

## Seguridad

- Usa ScattaFrase solo en una **red local de confianza**. No está pensado para exponerse a Internet: sin redirección de puertos en el router, túneles ni acceso remoto.
- No hay cuentas: quien esté en la red y conozca la dirección puede abrir el Board y el vestíbulo; la identidad del presentador y de los jugadores la decide el servidor mediante sesiones del navegador.
- Sin `SCATTAFRASE_EDITOR_PASSWORD` el editor de contenidos solo se abre desde el ordenador servidor; con la contraseña (al menos 10 caracteres) todo acceso la exige. Con un proxy inverso local, define antes la contraseña.
- `config.env` contiene el secreto de las sesiones y las copias de seguridad contienen datos de juego: no las publiques.

Para comunicar una vulnerabilidad usa el aviso privado de GitHub, nunca una incidencia pública: véase [SECURITY.md](https://github.com/sterzuccio/scattafrase/blob/main/SECURITY.md).

## Contribuir

En esta primera fase se agradecen avisos, propuestas y sugerencias. Las contribuciones externas de código, catálogo y traducciones no se aceptan de forma ordinaria. Detalles en [CONTRIBUTING.md](https://github.com/sterzuccio/scattafrase/blob/main/CONTRIBUTING.md).

## Desarrollo

Pila: Node.js 24 LTS, Nuxt 4, Vue 3, TypeScript, Socket.IO, SQLite (`better-sqlite3`), Vitest, Playwright. npm es el único gestor de paquetes y las dependencias se instalan solo desde el lockfile (`npm ci`); los scripts de instalación de las dependencias están bloqueados salvo decisión explícita ([Dependencias](../DEPENDENCIES.md)).

```bash
npm run setup        # .env con secreto generado, npm ci, Chromium para las pruebas, comprobaciones, migraciones
npm run dev          # servidor de desarrollo en 0.0.0.0:3000, accesible desde la red local
npm run test:gate    # comprobaciones, catálogo, typecheck, pruebas unitarias y de integración, build, E2E
```

No expongas el servidor de desarrollo fuera de tu red local.

## Licencia

ScattaFrase es **source-available para uso no comercial** con la licencia **PolyForm Noncommercial 1.0.0** (no es una licencia de código abierto aprobada por la OSI). El uso comercial requiere una autorización aparte del titular. Texto completo: [`LICENSE`](../../LICENSE); detalles y alcance: [`NOTICE.md`](../../NOTICE.md). Las dependencias de terceros conservan sus propias licencias: [licencias de terceros](../THIRD_PARTY_LICENSES.md).

El catálogo original de frases y pistas y los demás componentes originales se ofrecen con la misma licencia, dentro de los derechos que el titular posee realmente, que puede conceder licencias comerciales aparte. Quedan fuera los hechos, el material de dominio público, los refranes tradicionales, los títulos y nombres propios, el material de terceros, las fuentes y los iconos. No se concede ninguna licencia de marca.

## Changelog

Historial de versiones: [`CHANGELOG.md`](../../CHANGELOG.md).

Copyright © 2026 Stefano Foresta.
