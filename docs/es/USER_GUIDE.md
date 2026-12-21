# ScattaFrase · Guía de juego

[Italiano](../USER_GUIDE.md) · [English](../en/USER_GUIDE.md) · [Français](../fr/USER_GUIDE.md) · **Español** · [Deutsch](../de/USER_GUIDE.md)

[Presentación](README.md) · [Instalación](INSTALL.md) · [Copias y actualizaciones](OPERATIONS.md) · [Presentación en italiano](../../README.md)

Versión **2.0.0-rc.2**

## Tu primera ronda

1. Instala el juego en un ordenador. Desde la carpeta del juego ejecuta `./bootstrap/start.sh` en macOS, Linux o Raspberry Pi OS, o `bootstrap\start.cmd` en el símbolo del sistema de Windows. Deja abierto el terminal. Conecta el televisor y los móviles a la misma red local. Durante la partida puedes jugar sin Internet.
2. En el dispositivo del presentador, abre la dirección de **Presentador** que muestra el terminal, por ejemplo `http://192.168.1.50:3000/host`. Crea la partida. Si aparecen varias redes, elige la de los móviles. Si cambias de red, vuelve a abrir el tablero.
3. En el televisor abre **Tablero** en `/board` e introduce el código de seis caracteres. Con un ordenador conectado por HDMI también puedes abrirlo desde el panel del presentador. Activa la pantalla completa. En el escritorio de la Pi, abre `http://localhost:3000/board`, pulsa F11 y desactiva la suspensión. Mantén la solución fuera de la vista del público.
4. Cada jugador escanea el QR o abre **Entrar** en `/join`, introduce el código y elige un nombre distinto de 2 a 20 caracteres. Cambiar solo las mayúsculas no sirve. Comprueba que haya al menos un jugador activo conectado. Ordena los turnos con las flechas de la sala.
5. Para probar, elige una ronda en modo **Clásico** con las frases italianas de ejemplo. El primer jugador activo gira la rueda. Si sale 500 € y la consonante elegida aparece dos veces, gana 1.000 € y conserva el turno. Puede comprar una vocal, volver a girar o pedir la palabra para resolver.
6. El jugador dice la respuesta en voz alta. El presentador la compara con la solución y la acepta o rechaza. Si acierta, suma el saldo de la ronda a su total. Entre rondas puedes empezar otra o confirmar la clasificación final.

## Idioma de la pantalla e idiomas de juego

Ajusta **Idioma de la interfaz** en cada navegador. Si dispone de almacenamiento local, recordará tu elección. El italiano es el idioma de reserva. Cambiar los menús de un móvil no modifica la partida. Todos ven el mismo panel. Las soluciones, pistas, etiquetas y nombres personalizados conservan su idioma original.

En **Idiomas de las frases**, pulsa **Añadir idioma** para combinar fuentes. En Contrarreloj, el tablero y los móviles solo muestran el primer idioma cuando se inicia el reloj. El idioma también puede cambiar al saltar una frase.

Los ejemplos incluidos están en italiano. Para jugar en inglés, añade o importa primero frases inglesas en **Contenidos**. Si mantienes la interfaz italiana, usa **Lingue delle frasi**.

| Objetivo | Selección |
|---|---|
| Solo italiano | Elige `it/facile`. |
| Solo inglés | Elige tu fuente inglesa, por ejemplo `en/easy`. |
| Ambos | Elige `it/facile`, luego **Aggiungi lingua** (Añadir idioma) y `en/easy`. |

Selecciona un nivel por idioma y todas las categorías o una etiqueta escrita igual en todas las fuentes. Para cambiar el nivel de un idioma secundario, quítalo y vuelve a añadirlo. Comprueba cuántas frases nuevas quedan en total y por idioma. Puedes cambiar la selección para la siguiente ronda.

Con 30 frases italianas y 10 inglesas disponibles, la primera tiene un 75 % de probabilidades de salir en italiano. Las probabilidades cambian con cada sorteo y el idioma puede repetirse. Si se agota una fuente, las demás siguen disponibles. Amplía los filtros o permite expresamente repetir entre rondas. En un mismo contrarreloj nunca se repite una frase.

El teclado depende del idioma de la frase. La Y es consonante. Los acentos habituales comparten tecla con la letra base. La Ñ española se distingue de la N y la ẞ alemana de la S. La flecha junto a A E I O U abre las vocales alemanas Ä Ö Ü o las francesas Œ Æ. Cada una tiene tecla propia y ocupa una casilla. Comprar A no descubre Ä.

## Jugar sin presentador

En el ordenador del televisor, abre **Presentador** y elige el modo automático. Indica cuántas rondas repetir con la misma configuración (en blanco, una) o elige el plan completo. Al empezar, el ordenador muestra el tablero. Cada jugador escribe y envía la solución desde el móvil. No hay reconocimiento de voz. El reloj corre mientras escribes. El servidor evalúa la respuesta al recibirla. Respeta las letras, los caracteres especiales y las cifras. Se ignoran las mayúsculas, los acentos comunes, los espacios y la puntuación.

| Control del ordenador | Función |
|---|---|
| Alt + Intro (Opción + Retorno en Mac) | Empezar desde la configuración, fuera de los campos de texto. |
| Espacio | Pausar o reanudar cuando se permita. Si un botón tiene el foco, tiene prioridad. |
| Ctrl + S o Comando + S | Confirmar el guardado en el servidor y ver la hora. No se descarga ningún archivo. |
| Pasar turno | En modos con rueda y otro jugador, confirmar que se descarta la acción actual. |
| Terminar ronda | Confirmar el cierre anticipado. En el resumen se puede terminar la partida. |

Si tienes que salir, pausa antes de guardar. Cerrar la pestaña deja los relojes en marcha. Vuelve en el mismo navegador. Tras el resultado, espera seis segundos para la siguiente ronda o la clasificación. Si se agotan las frases, la partida puede acabar antes.

- Con rueda, si un jugador se desconecta, pierde el turno a los 30 segundos si hay otro jugador activo conectado.
- En **Descubre y adivina**, cada ciclo comienza tras tres segundos. Se abre la primera casilla oculta si queda al menos otra oculta. Cada jugador dispone de 20 segundos.
- **Flash** muestra el panel tres veces. **Flash progresivo** sigue los pasos configurados. Tras cada destello hay 15 segundos para enviar la respuesta. El último plazo cierra la ronda.
- **Contrarreloj** empieza tras tres segundos. Prepara una ronda por participante.

## Preparar un plan

Elige idiomas y niveles. Previsualiza una de las seis plantillas o crea de 1 a 50 filas añadiendo los ajustes de cada ronda. Puedes aplicar los idiomas y niveles a todas las filas, luego cargar una fila, editarla y sustituirla. La flecha hacia arriba cambia el orden. Si falta una fuente, sustituye la fila con una configuración válida. Revisa las cantidades, especialmente si varias etiquetas incluyen las mismas frases.

Por ejemplo, combina una ronda clásica en italiano, una de Flash en inglés y un contrarreloj bilingüe. El presentador carga e inicia cada fila. En automático, selecciona el plan completo. La vista previa determina el orden aunque no lo guardes. Los contrarrelojes de las plantillas necesitan tres frases distintas.

Pon nombre al plan y guárdalo antes de salir. Se conserva al transferir el rol de presentador y en partidas vinculadas. Para llevarlo a otro servidor, exporta el JSON, ábrelo en la nueva sala, revísalo y guárdalo. Las listas locales antiguas se recuperan en el navegador original. Los antiguos ajustes de ejemplo usan niveles italianos. El plan guarda referencias, así que el servidor de destino necesita los contenidos correspondientes.

## Seis modos con presentador

### Clásico

Gira mientras queden consonantes. Si sale una cantidad o el bote, elige y confirma una sola consonante. Cada aparición paga esa cantidad y conservas el turno. Una consonante ausente o repetida consume el giro, da cero y pasa el turno. Las ya usadas siguen disponibles para seleccionar.

Las vocales cuestan 500 € por defecto, ajustables de 0 a 100.000 €. Necesitas saldo suficiente en la ronda o una vocal gratis. Pagas aunque falles. Si aciertas, conservas el turno sin ganar dinero. Si fallas, pasa al siguiente. No puedes volver a comprar una vocal usada. Incluso tras descubrir la última casilla debes resolver. Una respuesta errónea pasa el turno. Solo quien resuelve suma su saldo de ronda al total.

### Letras usadas ocultas

Solo el presentador ve la lista de letras usadas. Se aplican las reglas clásicas. Por defecto, repetir consonante gasta el giro y repetir vocal cuesta su precio o el bono. En ambos casos pierdes el turno. Con el aviso, elige otra letra sin pagar ni perder el giro pendiente.

### Descubre y adivina

Antes de cada ciclo, el presentador puede mostrar todas las apariciones de una letra, una casilla numerada o una letra al azar. Ajusta de 3 a 300 segundos por jugador (20 por defecto) e inicia el ciclo. El primer turno va rotando. Pedir la palabra congela el reloj. Un fallo, un pase o el fin del tiempo da al siguiente jugador su tiempo completo. El presentador puede juzgar directamente o cerrar el ciclo antes. Prepara e inicia el siguiente manualmente. Solo el ganador recibe el premio fijo, inicialmente 1.000 €.

### Flash

El presentador muestra brevemente las mismas casillas aleatorias tantas veces como quiera. Elige de 1 a 20 casillas y de 1 a 15 segundos, inicialmente cinco durante tres segundos. Siempre queda una letra oculta. Cualquier jugador activo puede pedir la palabra incluso antes del primer destello. La primera petición aceptada oculta el destello y reserva la respuesta. Un fallo impide volver a responder hasta el siguiente destello. El ganador recibe el premio fijo, inicialmente 1.000 €.

### Flash progresivo

Configura de 1 a 6 pasos con casillas adicionales y premios que no aumenten. Por defecto se añaden 3, 2 y 1 casillas por 5.000 €, 3.000 € y 1.500 €. Cada destello temporal incluye las casillas anteriores. El presentador activa cada paso una vez. Antes del primero, resolver da 0 €. Tras el último se mantiene su premio. Un fallo bloquea al jugador hasta el siguiente paso. Si nadie puede responder, termina la ronda.

### Contrarreloj

Un jugador dispone de 30 a 600 segundos para resolver de 1 a 20 frases, inicialmente 90 segundos para cinco. Puedes cambiar de participante antes de empezar. El tablero y los móviles reciben la primera frase al arrancar el reloj. Cada 2 a 30 segundos (cinco por defecto) se abre una casilla aleatoria. Siempre queda una oculta. Pedir la palabra detiene el tiempo y las revelaciones mientras se juzga.

Acertar suma inmediatamente el premio (1.000 € por defecto), añade el tiempo extra (cero por defecto) y avanza. Fallar resta cinco segundos por defecto y mantiene la frase. Saltar, si se permite, también cuesta cinco segundos por defecto. La frase cuenta para el límite y no vuelve. Cada ajuste de tiempo admite de 0 a 60 segundos. La ronda termina al agotarse el tiempo o las frases, al alcanzar el límite, al quedar inactivo el participante o por cierre anticipado. Se conservan los puntos. Las frases sin resolver quedan ocultas. Terminar antes de iniciar el reloj libera la frase reservada.

## Rueda y bonos

La rueda estándar tiene 24 sectores, incluido un bote de 2.000 €. También hay una variante de ocho. La bancarrota borra el saldo de ronda y la bancarrota total borra además el acumulado. Ambas pasan el turno, igual que el sector de pérdida de turno.

Cada sector de bono activo solo se adjudica una vez por ronda y te deja continuar. Los desactivados y agotados siguen visibles pero quedan fuera del sorteo. Se renuevan en la ronda siguiente. Los bonos ganados se conservan aunque ya no se ofrezcan.

- **Escudo** protege automáticamente los saldos ante ambas bancarrotas. Gastas un escudo y pierdes el turno.
- **Comodín** permite elegir una casilla oculta numerada. Confirma en el móvil o pide al presentador que confirme el número. Aparecen todas las letras iguales y cuentan como usadas. Conservas el turno sin coste ni premio. Cancela antes de confirmar para conservarlo.
- **Vocal gratis** sustituye el pago incluso si fallas.
- **Doble** se activa antes del giro. Duplica el próximo acierto sobre dinero o bote. Una vez asociado a una cantidad se consume incluso si fallas, pierdes el giro o se anula. Un bono lo mantiene activo. Una bancarrota o pérdida del turno antes de quedar asociado lo devuelve sin gastar.

## Dirigir la partida

El presentador puede ocultar la solución privada, consultar la vista previa del tablero y gestionar las pistas. Actívalas y elige manualmente, al azar o por orden. Por orden se toma la primera pista activa sin usar. Puedes ocultarla o confirmar su reutilización. La selección se borra al cambiar de frase.

Para pausar a todos, termina primero cualquier elección de consonante, comodín, veredicto o destello pendiente. Puedes cambiar nombres, desactivar temporalmente, reactivar o eliminar definitivamente a un jugador. Corrige por separado la ronda y el total. Solo se pueden deshacer ciertas correcciones, ajustes recientes y pases de turno con rueda.

- Para admitir a alguien tarde, reabre el acceso entre rondas. Entra al final, sin puntos ni bonos.
- Para cambiar de dispositivo, abre el mismo rol en el nuevo y solicita un código de transferencia con el código de partida. En el dispositivo original del presentador, comprueba la identidad, selecciona el rol exacto y aprueba el cambio. Completa el proceso en el nuevo en dos minutos. La sesión anterior pierde acceso.
- Si falla el QR, revisa la dirección de red, el cortafuegos y el aislamiento de la red de invitados. Solo el servidor puede usar su propio `localhost`. Vuelve en el mismo navegador sin borrar las cookies. Si nadie tiene el turno, reactiva a un jugador y asígnaselo cuando se solicite.
- Terminar sin ganador no revela nada. Entre rondas revisa los totales y confirma la clasificación. Los empates comparten puesto (1, 1, 3). Los desactivados mantienen su puesto y los eliminados aparecen aparte. Invita a los jugadores que puedan participar a una revancha o crea una partida abierta con un código nuevo. La revancha reinicia puntos y bonos. El presentador puede consultar las últimas 50 partidas terminadas de la serie.

## Gestionar contenidos y apagar el servidor

Abre `/contenuti` en el ordenador servidor. Si defines `SCATTAFRASE_EDITOR_PASSWORD` en el archivo `config.env` del directorio de datos, reinicia. Cada dispositivo deberá iniciar sesión por separado en el editor. Evita que los jugadores vean las soluciones.

1. Elige idioma y nivel. Introduce una solución (hasta 200 caracteres, cuatro filas de 20 casillas sin cortar palabras), al menos una etiqueta y hasta diez pistas de ayuda creciente. Desactivar una frase la excluye de los sorteos. Moverla conserva su identificador.
2. Crea o edita ruedas de hasta 64 sectores. La estándar y la última utilizable están protegidas.
3. Exporta primero tu biblioteca. Previsualiza un paquete con versión, un archivo de frases o una rueda. Para las frases, indica idioma y nivel de destino. Si falla algún registro, corrígelo y vuelve a previsualizar. Conserva los registros existentes para mantener tus cambios. Revisa los conflictos antes de sustituir. Confirma para guardar. El panel en curso no cambia. Los siguientes sorteos ya pueden usar las modificaciones.
4. El editor guarda las últimas 20 copias de contenidos. Antes de restaurar, guarda la biblioteca actual automáticamente. Para partidas y puntuaciones, usa una copia completa de datos y detén el servidor antes de restaurar.

El archivo `scattafrase-content.json` incluye frases, pistas y ruedas. Excluye partidas y contraseñas. La estrategia de importación se aplica a todos los conflictos del archivo. Eliminar contenido requiere confirmación y retira el identificador. Si quieres volver a usar una frase, desactívala.

Para salir, pulsa Ctrl+C en el terminal del servidor. Consulta la [guía de operaciones](OPERATIONS.md) para los servicios y la recuperación.

## Solución de problemas

| Problema | Qué comprobar |
|---|---|
| Un teléfono no abre la página Join o el QR | El teléfono debe estar en la **misma Wi-Fi** que el servidor (no con datos móviles, ni en una red de invitados que aísle los dispositivos). Abre a mano la dirección **Join** que se imprime al iniciar y escribe el código de la partida. |
| El tablero no se conecta | Comprueba el código de 6 caracteres sobre el QR en el panel del anfitrión. «Partida no encontrada» indica un código erróneo. El televisor también debe alcanzar la dirección del servidor. |
| «Servidor inaccesible» o «Conexión perdida: reconectando…» | El servidor se detuvo o el dispositivo salió de la red. Vuelve a iniciar el juego en el servidor; las páginas se reconectan solas. |
| Un jugador recargó la página o cambió de teléfono | Recargar en el mismo navegador devuelve a la partida con la misma puntuación. En un teléfono nuevo usa **Reanudar en este dispositivo** y pide al anfitrión que transfiera el puesto. |
| El editor dice que solo está disponible desde el ordenador del juego | Sin contraseña, el editor solo se abre en el servidor, en `http://localhost:3000/contenuti`. Para usarlo desde otros dispositivos define la contraseña del editor. |
| No se oye nada | Activa los efectos en el tablero y revisa el volumen del tablero y del televisor. Si el navegador bloquea el audio puedes seguir jugando. |
| «No hay frases nuevas con los filtros actuales» | Las frases de ese grupo se han agotado en esta partida: amplía los filtros, permite repeticiones o añade frases en Contenidos. |

Para instalación, arranque, puerto ocupado o carpeta de datos, consulta [INSTALL.md](INSTALL.md). Para copias de seguridad, restauración y actualizaciones, consulta [OPERATIONS.md](OPERATIONS.md).

## Glosario

**Anfitrión (Host)**: quien dirige la partida; ve la solución y juzga las respuestas. **Tablero (Board)**: la pantalla de solo lectura en el televisor. **Jugador (Player)**: quien juega desde su teléfono. **Servidor**: el ordenador o Raspberry Pi que ejecuta ScattaFrase. **Vestíbulo (Lobby)**: la fase previa al inicio en la que entran los jugadores. **Código de partida**: los 6 caracteres que se muestran con el QR. **Manga**: una frase en un modo. **Carpeta de datos**: la carpeta del servidor con partidas, contenidos, configuración y copias de seguridad.

## ¿Cuántos jugadores?

ScattaFrase no impone un número máximo de jugadores. Se probaron de 2 a 32 jugadores en el mismo ordenador (y una partida continua de 30 minutos con 16 jugadores, sin pérdidas ni ralentizaciones): el servidor lo soporta sin dificultad.

El límite práctico es el Tablero: en una televisión Full HD los nombres siguen legibles hasta **16 jugadores** (recomendado); de 17 a 20 se abrevian y por encima de 20 el Tablero deja de ser legible (en pantallas 4K caben unos 20).

La entrada tiene un límite por dirección de red: 40 de golpe y luego 1 por segundo. Los teléfonos tras el mismo router o repetidor cuentan como una sola dirección, así que un grupo numeroso puede tener que esperar unos segundos. Las pruebas se hicieron en el propio ordenador, no con teléfonos reales por Wi-Fi: una red débil o saturada puede ralentizar los teléfonos aunque el servidor esté libre.
