/* ScattaFrase Windows launcher: strings in the five interface languages (order: it, en, fr, es, de).
   Sources are UTF-8 (compiled with -finput-charset=UTF-8, wide literals become UTF-16). */
#ifndef SCATTAFRASE_STRINGS_H
#define SCATTAFRASE_STRINGS_H

enum {
    S_OPEN, S_QUIT, S_RETRY,
    S_ST_STARTING, S_ST_READY, S_ST_RESTORING, S_ST_STOPPING, S_ST_ERROR,
    S_HOSTEXIT, S_STARTFAIL,
    S_CONFIRM_QUIT, S_MISSING, S_ZIPHINT, S_FATAL,
    S_COUNT
};

#define LANG_COUNT 5
static const char *const LANG_CODES[LANG_COUNT] = { "it", "en", "fr", "es", "de" };

static const wchar_t *const STR[S_COUNT][LANG_COUNT] = {
    [S_OPEN] = { L"Apri ScattaFrase", L"Open ScattaFrase", L"Ouvrir ScattaFrase", L"Abrir ScattaFrase", L"ScattaFrase öffnen" },
    [S_QUIT] = { L"Chiudi ScattaFrase", L"Close ScattaFrase", L"Fermer ScattaFrase", L"Cerrar ScattaFrase", L"ScattaFrase schließen" },
    [S_RETRY] = { L"Riprova", L"Try again", L"Réessayer", L"Reintentar", L"Erneut versuchen" },
    [S_ST_STARTING] = { L"Avvio in corso…", L"Starting…", L"Démarrage…", L"Iniciando…", L"Wird gestartet…" },
    [S_ST_READY] = { L"ScattaFrase è pronto. Il pannello di controllo si apre nel browser.", L"ScattaFrase is ready. The control panel opens in your browser.", L"ScattaFrase est prêt. Le panneau de contrôle s’ouvre dans le navigateur.", L"ScattaFrase está listo. El panel de control se abre en el navegador.", L"ScattaFrase ist bereit. Das Bedienfeld öffnet sich im Browser." },
    [S_ST_RESTORING] = { L"Ripristino dei dati in corso…", L"Restoring your data…", L"Restauration des données…", L"Restaurando los datos…", L"Daten werden wiederhergestellt…" },
    [S_ST_STOPPING] = { L"Chiusura…", L"Closing…", L"Fermeture…", L"Cerrando…", L"Wird beendet…" },
    [S_ST_ERROR] = { L"Errore (%ls). Premi Riprova.", L"Error (%ls). Press Try again.", L"Erreur (%ls). Appuyez sur Réessayer.", L"Error (%ls). Pulsa Reintentar.", L"Fehler (%ls). Wählen Sie „Erneut versuchen“." },
    [S_HOSTEXIT] = { L"ScattaFrase si è fermato in modo inatteso. I dati sono al sicuro: premi Riprova.", L"ScattaFrase stopped unexpectedly. Your data is safe: press Try again.", L"ScattaFrase s’est arrêté de façon inattendue. Vos données sont en sécurité : appuyez sur Réessayer.", L"ScattaFrase se detuvo de forma inesperada. Tus datos están a salvo: pulsa Reintentar.", L"ScattaFrase wurde unerwartet beendet. Ihre Daten sind sicher: Wählen Sie „Erneut versuchen“." },
    [S_STARTFAIL] = { L"Non riesco ad avviare ScattaFrase (errore di Windows %lu). Premi Riprova.", L"ScattaFrase could not be started (Windows error %lu). Press Try again.", L"Impossible de démarrer ScattaFrase (erreur Windows %lu). Appuyez sur Réessayer.", L"No se pudo iniciar ScattaFrase (error de Windows %lu). Pulsa Reintentar.", L"ScattaFrase konnte nicht gestartet werden (Windows-Fehler %lu). Wählen Sie „Erneut versuchen“." },
    [S_CONFIRM_QUIT] = { L"È in corso una partita. Se chiudi ScattaFrase la partita si interrompe (i dati restano salvati). Vuoi chiudere?", L"A game is in progress. Closing ScattaFrase stops it (your data stays saved). Close anyway?", L"Une partie est en cours. Fermer ScattaFrase l’interrompt (vos données restent enregistrées). Fermer quand même ?", L"Hay una partida en curso. Si cierras ScattaFrase se interrumpe (tus datos quedan guardados). ¿Cerrar de todos modos?", L"Ein Spiel läuft gerade. Beim Schließen von ScattaFrase wird es unterbrochen (Ihre Daten bleiben gespeichert). Trotzdem schließen?" },
    [S_MISSING] = { L"Non trovo i file di ScattaFrase accanto a ScattaFrase.exe.\n\nEstrai prima TUTTO l’archivio ZIP in una cartella (tasto destro sullo ZIP, poi “Estrai tutto…”) e avvia ScattaFrase.exe da lì.", L"The ScattaFrase files are missing next to ScattaFrase.exe.\n\nFirst extract the WHOLE ZIP archive into a folder (right-click the ZIP, then “Extract All…”) and start ScattaFrase.exe from there.", L"Les fichiers de ScattaFrase sont introuvables à côté de ScattaFrase.exe.\n\nExtrayez d’abord TOUTE l’archive ZIP dans un dossier (clic droit sur le ZIP, puis « Extraire tout… ») et lancez ScattaFrase.exe depuis ce dossier.", L"No encuentro los archivos de ScattaFrase junto a ScattaFrase.exe.\n\nPrimero extrae TODO el archivo ZIP en una carpeta (clic derecho en el ZIP y «Extraer todo…») y ejecuta ScattaFrase.exe desde allí.", L"Die Dateien von ScattaFrase fehlen neben ScattaFrase.exe.\n\nEntpacken Sie zuerst das GESAMTE ZIP-Archiv in einen Ordner (Rechtsklick auf das ZIP, dann „Alle extrahieren…“) und starten Sie ScattaFrase.exe von dort." },
    [S_ZIPHINT] = { L"\n\nSembra che il programma sia stato avviato dall’interno dello ZIP: non funziona da lì.", L"\n\nIt looks like the program was started from inside the ZIP: it does not work from there.", L"\n\nLe programme semble avoir été lancé depuis l’intérieur du ZIP : il ne fonctionne pas ainsi.", L"\n\nParece que el programa se ejecutó desde dentro del ZIP: así no funciona.", L"\n\nDas Programm wurde offenbar direkt aus dem ZIP gestartet: so funktioniert es nicht." },
    [S_FATAL] = { L"ScattaFrase non può continuare.\n\nCodice: %ls\n\nI tuoi dati non sono stati modificati da questo errore.", L"ScattaFrase cannot continue.\n\nCode: %ls\n\nYour data was not changed by this error.", L"ScattaFrase ne peut pas continuer.\n\nCode : %ls\n\nVos données n’ont pas été modifiées par cette erreur.", L"ScattaFrase no puede continuar.\n\nCódigo: %ls\n\nTus datos no se han modificado por este error.", L"ScattaFrase kann nicht fortfahren.\n\nCode: %ls\n\nIhre Daten wurden durch diesen Fehler nicht verändert." },
};

#endif
