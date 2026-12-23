// ScattaFrase control panel (Windows and Linux). Served only on 127.0.0.1 by desktop-app.mjs. No dependency.
'use strict'

const T = {
  it: {
    needBoth: 'Seleziona insieme i due file della copia: quello che finisce con .tar.gz e quello con .sha256.', language: 'Lingua', lockedTitle: 'Apri ScattaFrase dal suo collegamento', lockedText: 'Questa pagina si apre da sola quando avvii ScattaFrase. Avvia di nuovo ScattaFrase (icona o ScattaFrase.exe): ritroverai la partita.',
    closedTitle: 'ScattaFrase è chiuso', closedText: 'Il gioco è stato fermato e i dati sono salvati. Puoi chiudere questa scheda.',
    importTitle: 'Dati di ScattaFrase trovati su questo computer', importText: 'Una versione precedente di ScattaFrase ha già partite, ruote o frasi. Vuoi usarne una COPIA? L\'originale non viene modificato.', importLocked: 'Quella versione è in esecuzione: chiudila prima di importare.', importYes: 'Importa una copia', importNo: 'Inizia da zero',
    errorTitle: 'ScattaFrase non è partito', retry: 'Riprova', diagnostics: 'Informazioni di diagnostica',
    playTitle: 'Gioca', newGame: 'Nuova partita', resume: 'Riprendi la partita', board: 'Tabellone (TV)', editor: 'Contenuti', adopted: 'ScattaFrase era già aperto: ti sei collegato al gioco in corso.',
    qrTitle: 'Codici QR', tabPlayers: 'Giocatori', tabHost: 'Presentatore (telefono)', qrJoinHelp: 'Inquadra il codice con il telefono, collegato alla stessa rete Wi‑Fi.', qrHostHelp: 'Per condurre la partita dal telefono. Non mostrarlo ai giocatori.',
    noLan: 'Nessuna rete locale: i telefoni non possono collegarsi. Collega il computer al Wi‑Fi o al cavo di casa.', network: 'Rete usata per i codici', auto: 'Automatica', netMissing: 'La rete scelta non è disponibile: uso quella automatica.', refresh: 'Aggiorna reti',
    kind_wifi: 'Wi‑Fi', kind_ethernet: 'cavo', kind_generic: 'rete locale', kind_other: 'altra rete', kind_virtual: 'virtuale', kind_vpn: 'VPN',
    dataTitle: 'Dati e copie di sicurezza', dataText: 'Partite, ruote e frasi restano su questo computer, fuori dalla cartella del programma. Una copia di sicurezza viene fatta anche prima di ogni aggiornamento.', backupCreate: 'Crea copia ora', restoreFile: 'Ripristina da file…', openData: 'Apri cartella dati', openBackups: 'Apri cartella copie', backupsCaption: 'Copie di sicurezza', colDate: 'Data', colReason: 'Motivo', colVersion: 'Versione', colState: 'Stato', colActions: 'Azioni', valid: 'integra', invalid: 'non valida', verify: 'Verifica', restore: 'Ripristina', noBackups: 'Nessuna copia ancora.',
    reason_manual: 'manuale', 'reason_pre-migration': 'prima di un aggiornamento', 'reason_pre-restore': 'prima di un ripristino', reason_scheduled: 'automatica',
    working: 'Attendere…', created: 'Copia creata.', verified: 'Copia verificata: integra.', restored: 'Ripristino completato. Il gioco è ripartito.', confirmRestore: 'Ripristinare questa copia? I dati attuali vengono prima salvati in una copia di sicurezza. Il gioco si ferma per qualche secondo.', confirmPlaying: 'ATTENZIONE: una partita è in corso e verrà interrotta.', uploadChecked: 'File verificato:', failed: 'Operazione non riuscita:',
    moreTitle: 'Altro', copy: 'Copia', copied: 'Copiato.', entryAdd: 'Aggiungi al menu delle applicazioni', entryRemove: 'Togli dal menu delle applicazioni',
    quit: 'Chiudi ScattaFrase', confirmQuit: 'Chiudere ScattaFrase? I telefoni verranno scollegati.', confirmQuitPlaying: 'Una partita è in corso. Chiudere comunque ScattaFrase? I dati restano salvati.',
    s_starting: 'Avvio in corso…', 's_import-offer': 'In attesa di una scelta', s_ready: 'Pronto', s_restoring: 'Ripristino in corso…', s_stopping: 'Chiusura…', s_error: 'Errore', s_stopped: 'Chiuso', s_playing: 'Partita in corso', noBrowser: 'Il browser non si è aperto da solo.',
    e_unknown: 'Errore imprevisto.', 'e_data-newer': 'I dati sono di una versione più recente di ScattaFrase: aggiorna il programma. I dati non sono stati toccati.', 'e_data-dir-unwritable': 'La cartella dei dati non è scrivibile.', 'e_disk-full': 'Il disco è pieno.', 'e_in-use': 'I dati sono già usati da un altro ScattaFrase.', 'e_port-unavailable': 'Nessuna porta di rete libera.', 'e_restore-in-progress': 'Un ripristino si è interrotto: ripristina di nuovo una copia qui sotto.', 'e_db-corrupt': 'Il database è danneggiato: ripristina una copia di sicurezza.', 'e_server-exited': 'Il gioco si è fermato inaspettatamente.', 'e_start-timeout': 'Il gioco non ha risposto in tempo.', 'e_missing-files': 'Mancano file del programma: estrai di nuovo l\'archivio.', 'e_backup-invalid': 'La copia non è valida o è danneggiata.', 'e_backup-newer': 'La copia è di una versione più recente.', 'e_busy': 'Un\'altra operazione è in corso.'
  },
  en: {
    needBoth: 'Select both files of the backup together: the one ending in .tar.gz and the one ending in .sha256.', language: 'Language', lockedTitle: 'Open ScattaFrase from its shortcut', lockedText: 'This page opens by itself when you start ScattaFrase. Start ScattaFrase again (icon or ScattaFrase.exe): your game is still there.',
    closedTitle: 'ScattaFrase is closed', closedText: 'The game was stopped and the data is saved. You can close this tab.',
    importTitle: 'ScattaFrase data found on this computer', importText: 'An earlier version of ScattaFrase already has games, wheels or phrases. Use a COPY of them? The original is not changed.', importLocked: 'That version is running: close it before importing.', importYes: 'Import a copy', importNo: 'Start fresh',
    errorTitle: 'ScattaFrase did not start', retry: 'Try again', diagnostics: 'Diagnostic information',
    playTitle: 'Play', newGame: 'New game', resume: 'Resume the game', board: 'Board (TV)', editor: 'Content', adopted: 'ScattaFrase was already open: you are connected to the running game.',
    qrTitle: 'QR codes', tabPlayers: 'Players', tabHost: 'Host (phone)', qrJoinHelp: 'Scan the code with a phone on the same Wi‑Fi network.', qrHostHelp: 'To run the game from a phone. Do not show it to the players.',
    noLan: 'No local network: phones cannot connect. Connect this computer to your home Wi‑Fi or cable.', network: 'Network used for the codes', auto: 'Automatic', netMissing: 'The chosen network is not available: using the automatic one.', refresh: 'Refresh networks',
    kind_wifi: 'Wi‑Fi', kind_ethernet: 'cable', kind_generic: 'local network', kind_other: 'other network', kind_virtual: 'virtual', kind_vpn: 'VPN',
    dataTitle: 'Data and backups', dataText: 'Games, wheels and phrases stay on this computer, outside the program folder. A backup is also made before every update.', backupCreate: 'Back up now', restoreFile: 'Restore from file…', openData: 'Open data folder', openBackups: 'Open backups folder', backupsCaption: 'Backups', colDate: 'Date', colReason: 'Reason', colVersion: 'Version', colState: 'State', colActions: 'Actions', valid: 'intact', invalid: 'not valid', verify: 'Verify', restore: 'Restore', noBackups: 'No backups yet.',
    reason_manual: 'manual', 'reason_pre-migration': 'before an update', 'reason_pre-restore': 'before a restore', reason_scheduled: 'automatic',
    working: 'Please wait…', created: 'Backup created.', verified: 'Backup verified: intact.', restored: 'Restore complete. The game restarted.', confirmRestore: 'Restore this backup? The current data is saved in a backup first. The game stops for a few seconds.', confirmPlaying: 'WARNING: a game is being played and will be interrupted.', uploadChecked: 'File verified:', failed: 'The operation failed:',
    moreTitle: 'More', copy: 'Copy', copied: 'Copied.', entryAdd: 'Add to the applications menu', entryRemove: 'Remove from the applications menu',
    quit: 'Close ScattaFrase', confirmQuit: 'Close ScattaFrase? Phones will be disconnected.', confirmQuitPlaying: 'A game is being played. Close ScattaFrase anyway? The data stays saved.',
    s_starting: 'Starting…', 's_import-offer': 'Waiting for a choice', s_ready: 'Ready', s_restoring: 'Restoring…', s_stopping: 'Closing…', s_error: 'Error', s_stopped: 'Closed', s_playing: 'Game in progress', noBrowser: 'The browser did not open by itself.',
    e_unknown: 'Unexpected error.', 'e_data-newer': 'The data belongs to a newer ScattaFrase: update the program. The data was not touched.', 'e_data-dir-unwritable': 'The data folder cannot be written.', 'e_disk-full': 'The disk is full.', 'e_in-use': 'The data is already used by another ScattaFrase.', 'e_port-unavailable': 'No free network port.', 'e_restore-in-progress': 'A restore was interrupted: restore a backup again below.', 'e_db-corrupt': 'The database is damaged: restore a backup.', 'e_server-exited': 'The game stopped unexpectedly.', 'e_start-timeout': 'The game did not answer in time.', 'e_missing-files': 'Program files are missing: extract the archive again.', 'e_backup-invalid': 'The backup is not valid or is damaged.', 'e_backup-newer': 'The backup is from a newer version.', 'e_busy': 'Another operation is running.'
  },
  fr: {
    needBoth: 'Sélectionnez ensemble les deux fichiers de la sauvegarde : celui qui finit par .tar.gz et celui en .sha256.', language: 'Langue', lockedTitle: 'Ouvrez ScattaFrase depuis son raccourci', lockedText: 'Cette page s\'ouvre toute seule au démarrage de ScattaFrase. Relancez ScattaFrase (icône ou ScattaFrase.exe) : la partie est toujours là.',
    closedTitle: 'ScattaFrase est fermé', closedText: 'Le jeu est arrêté et les données sont enregistrées. Vous pouvez fermer cet onglet.',
    importTitle: 'Données ScattaFrase trouvées sur cet ordinateur', importText: 'Une version précédente de ScattaFrase contient déjà des parties, des roues ou des phrases. Utiliser une COPIE ? L\'original n\'est pas modifié.', importLocked: 'Cette version est en cours d\'exécution : fermez-la avant d\'importer.', importYes: 'Importer une copie', importNo: 'Commencer à zéro',
    errorTitle: 'ScattaFrase n\'a pas démarré', retry: 'Réessayer', diagnostics: 'Informations de diagnostic',
    playTitle: 'Jouer', newGame: 'Nouvelle partie', resume: 'Reprendre la partie', board: 'Tableau (TV)', editor: 'Contenus', adopted: 'ScattaFrase était déjà ouvert : vous êtes connecté à la partie en cours.',
    qrTitle: 'Codes QR', tabPlayers: 'Joueurs', tabHost: 'Présentateur (téléphone)', qrJoinHelp: 'Scannez le code avec un téléphone connecté au même Wi‑Fi.', qrHostHelp: 'Pour animer la partie depuis un téléphone. Ne le montrez pas aux joueurs.',
    noLan: 'Aucun réseau local : les téléphones ne peuvent pas se connecter. Reliez l\'ordinateur au Wi‑Fi ou au câble de la maison.', network: 'Réseau utilisé pour les codes', auto: 'Automatique', netMissing: 'Le réseau choisi n\'est pas disponible : réseau automatique utilisé.', refresh: 'Actualiser les réseaux',
    kind_wifi: 'Wi‑Fi', kind_ethernet: 'câble', kind_generic: 'réseau local', kind_other: 'autre réseau', kind_virtual: 'virtuel', kind_vpn: 'VPN',
    dataTitle: 'Données et sauvegardes', dataText: 'Parties, roues et phrases restent sur cet ordinateur, hors du dossier du programme. Une sauvegarde est aussi faite avant chaque mise à jour.', backupCreate: 'Sauvegarder maintenant', restoreFile: 'Restaurer depuis un fichier…', openData: 'Ouvrir le dossier des données', openBackups: 'Ouvrir le dossier des sauvegardes', backupsCaption: 'Sauvegardes', colDate: 'Date', colReason: 'Motif', colVersion: 'Version', colState: 'État', colActions: 'Actions', valid: 'intacte', invalid: 'non valide', verify: 'Vérifier', restore: 'Restaurer', noBackups: 'Aucune sauvegarde pour l\'instant.',
    reason_manual: 'manuelle', 'reason_pre-migration': 'avant une mise à jour', 'reason_pre-restore': 'avant une restauration', reason_scheduled: 'automatique',
    working: 'Veuillez patienter…', created: 'Sauvegarde créée.', verified: 'Sauvegarde vérifiée : intacte.', restored: 'Restauration terminée. Le jeu a redémarré.', confirmRestore: 'Restaurer cette sauvegarde ? Les données actuelles sont d\'abord sauvegardées. Le jeu s\'arrête quelques secondes.', confirmPlaying: 'ATTENTION : une partie est en cours et sera interrompue.', uploadChecked: 'Fichier vérifié :', failed: 'L\'opération a échoué :',
    moreTitle: 'Plus', copy: 'Copier', copied: 'Copié.', entryAdd: 'Ajouter au menu des applications', entryRemove: 'Retirer du menu des applications',
    quit: 'Fermer ScattaFrase', confirmQuit: 'Fermer ScattaFrase ? Les téléphones seront déconnectés.', confirmQuitPlaying: 'Une partie est en cours. Fermer quand même ScattaFrase ? Les données restent enregistrées.',
    s_starting: 'Démarrage…', 's_import-offer': 'En attente d\'un choix', s_ready: 'Prêt', s_restoring: 'Restauration…', s_stopping: 'Fermeture…', s_error: 'Erreur', s_stopped: 'Fermé', s_playing: 'Partie en cours', noBrowser: 'Le navigateur ne s\'est pas ouvert tout seul.',
    e_unknown: 'Erreur inattendue.', 'e_data-newer': 'Les données viennent d\'une version plus récente : mettez le programme à jour. Les données n\'ont pas été modifiées.', 'e_data-dir-unwritable': 'Le dossier des données n\'est pas accessible en écriture.', 'e_disk-full': 'Le disque est plein.', 'e_in-use': 'Les données sont déjà utilisées par un autre ScattaFrase.', 'e_port-unavailable': 'Aucun port réseau libre.', 'e_restore-in-progress': 'Une restauration a été interrompue : restaurez à nouveau une sauvegarde ci-dessous.', 'e_db-corrupt': 'La base de données est endommagée : restaurez une sauvegarde.', 'e_server-exited': 'Le jeu s\'est arrêté de façon inattendue.', 'e_start-timeout': 'Le jeu n\'a pas répondu à temps.', 'e_missing-files': 'Des fichiers manquent : extrayez de nouveau l\'archive.', 'e_backup-invalid': 'La sauvegarde n\'est pas valide ou est endommagée.', 'e_backup-newer': 'La sauvegarde vient d\'une version plus récente.', 'e_busy': 'Une autre opération est en cours.'
  },
  es: {
    needBoth: 'Selecciona a la vez los dos archivos de la copia: el que termina en .tar.gz y el que termina en .sha256.', language: 'Idioma', lockedTitle: 'Abre ScattaFrase desde su acceso directo', lockedText: 'Esta página se abre sola al iniciar ScattaFrase. Vuelve a iniciar ScattaFrase (icono o ScattaFrase.exe): la partida sigue ahí.',
    closedTitle: 'ScattaFrase está cerrado', closedText: 'El juego se ha detenido y los datos están guardados. Puedes cerrar esta pestaña.',
    importTitle: 'Datos de ScattaFrase encontrados en este ordenador', importText: 'Una versión anterior de ScattaFrase ya tiene partidas, ruedas o frases. ¿Usar una COPIA? El original no se modifica.', importLocked: 'Esa versión está en ejecución: ciérrala antes de importar.', importYes: 'Importar una copia', importNo: 'Empezar de cero',
    errorTitle: 'ScattaFrase no se ha iniciado', retry: 'Reintentar', diagnostics: 'Información de diagnóstico',
    playTitle: 'Jugar', newGame: 'Nueva partida', resume: 'Reanudar la partida', board: 'Tablero (TV)', editor: 'Contenidos', adopted: 'ScattaFrase ya estaba abierto: estás conectado a la partida en curso.',
    qrTitle: 'Códigos QR', tabPlayers: 'Jugadores', tabHost: 'Presentador (teléfono)', qrJoinHelp: 'Escanea el código con un teléfono conectado a la misma red Wi‑Fi.', qrHostHelp: 'Para dirigir la partida desde un teléfono. No lo enseñes a los jugadores.',
    noLan: 'No hay red local: los teléfonos no pueden conectarse. Conecta el ordenador al Wi‑Fi o al cable de casa.', network: 'Red usada para los códigos', auto: 'Automática', netMissing: 'La red elegida no está disponible: se usa la automática.', refresh: 'Actualizar redes',
    kind_wifi: 'Wi‑Fi', kind_ethernet: 'cable', kind_generic: 'red local', kind_other: 'otra red', kind_virtual: 'virtual', kind_vpn: 'VPN',
    dataTitle: 'Datos y copias de seguridad', dataText: 'Partidas, ruedas y frases se quedan en este ordenador, fuera de la carpeta del programa. También se hace una copia antes de cada actualización.', backupCreate: 'Crear copia ahora', restoreFile: 'Restaurar desde archivo…', openData: 'Abrir carpeta de datos', openBackups: 'Abrir carpeta de copias', backupsCaption: 'Copias de seguridad', colDate: 'Fecha', colReason: 'Motivo', colVersion: 'Versión', colState: 'Estado', colActions: 'Acciones', valid: 'íntegra', invalid: 'no válida', verify: 'Verificar', restore: 'Restaurar', noBackups: 'Todavía no hay copias.',
    reason_manual: 'manual', 'reason_pre-migration': 'antes de una actualización', 'reason_pre-restore': 'antes de una restauración', reason_scheduled: 'automática',
    working: 'Espera…', created: 'Copia creada.', verified: 'Copia verificada: íntegra.', restored: 'Restauración completada. El juego se ha reiniciado.', confirmRestore: '¿Restaurar esta copia? Primero se guardan los datos actuales en una copia. El juego se detiene unos segundos.', confirmPlaying: 'ATENCIÓN: hay una partida en curso y se interrumpirá.', uploadChecked: 'Archivo verificado:', failed: 'La operación ha fallado:',
    moreTitle: 'Más', copy: 'Copiar', copied: 'Copiado.', entryAdd: 'Añadir al menú de aplicaciones', entryRemove: 'Quitar del menú de aplicaciones',
    quit: 'Cerrar ScattaFrase', confirmQuit: '¿Cerrar ScattaFrase? Los teléfonos se desconectarán.', confirmQuitPlaying: 'Hay una partida en curso. ¿Cerrar ScattaFrase de todos modos? Los datos quedan guardados.',
    s_starting: 'Iniciando…', 's_import-offer': 'Esperando una elección', s_ready: 'Listo', s_restoring: 'Restaurando…', s_stopping: 'Cerrando…', s_error: 'Error', s_stopped: 'Cerrado', s_playing: 'Partida en curso', noBrowser: 'El navegador no se abrió solo.',
    e_unknown: 'Error inesperado.', 'e_data-newer': 'Los datos son de una versión más reciente: actualiza el programa. Los datos no se han tocado.', 'e_data-dir-unwritable': 'No se puede escribir en la carpeta de datos.', 'e_disk-full': 'El disco está lleno.', 'e_in-use': 'Otro ScattaFrase ya usa los datos.', 'e_port-unavailable': 'No hay ningún puerto de red libre.', 'e_restore-in-progress': 'Una restauración se interrumpió: vuelve a restaurar una copia abajo.', 'e_db-corrupt': 'La base de datos está dañada: restaura una copia.', 'e_server-exited': 'El juego se detuvo inesperadamente.', 'e_start-timeout': 'El juego no respondió a tiempo.', 'e_missing-files': 'Faltan archivos del programa: vuelve a extraer el archivo.', 'e_backup-invalid': 'La copia no es válida o está dañada.', 'e_backup-newer': 'La copia es de una versión más reciente.', 'e_busy': 'Hay otra operación en curso.'
  },
  de: {
    needBoth: 'Wähle beide Dateien der Sicherung zusammen aus: die mit .tar.gz und die mit .sha256 am Ende.', language: 'Sprache', lockedTitle: 'ScattaFrase über die Verknüpfung öffnen', lockedText: 'Diese Seite öffnet sich beim Start von ScattaFrase von selbst. Starte ScattaFrase erneut (Symbol oder ScattaFrase.exe): das Spiel ist noch da.',
    closedTitle: 'ScattaFrase ist geschlossen', closedText: 'Das Spiel wurde beendet, die Daten sind gespeichert. Du kannst diesen Tab schließen.',
    importTitle: 'ScattaFrase-Daten auf diesem Computer gefunden', importText: 'Eine frühere Version von ScattaFrase hat bereits Spiele, Räder oder Sätze. Eine KOPIE davon verwenden? Das Original bleibt unverändert.', importLocked: 'Diese Version läuft gerade: schließe sie vor dem Import.', importYes: 'Kopie importieren', importNo: 'Neu beginnen',
    errorTitle: 'ScattaFrase ist nicht gestartet', retry: 'Erneut versuchen', diagnostics: 'Diagnoseinformationen',
    playTitle: 'Spielen', newGame: 'Neues Spiel', resume: 'Spiel fortsetzen', board: 'Spielbrett (TV)', editor: 'Inhalte', adopted: 'ScattaFrase war bereits geöffnet: du bist mit dem laufenden Spiel verbunden.',
    qrTitle: 'QR-Codes', tabPlayers: 'Spieler', tabHost: 'Moderator (Handy)', qrJoinHelp: 'Scanne den Code mit einem Handy im selben WLAN.', qrHostHelp: 'Zum Leiten des Spiels vom Handy. Nicht den Spielern zeigen.',
    noLan: 'Kein lokales Netz: Handys können sich nicht verbinden. Verbinde den Computer mit dem WLAN oder Kabel zu Hause.', network: 'Netz für die Codes', auto: 'Automatisch', netMissing: 'Das gewählte Netz ist nicht verfügbar: das automatische wird verwendet.', refresh: 'Netze aktualisieren',
    kind_wifi: 'WLAN', kind_ethernet: 'Kabel', kind_generic: 'lokales Netz', kind_other: 'anderes Netz', kind_virtual: 'virtuell', kind_vpn: 'VPN',
    dataTitle: 'Daten und Sicherungen', dataText: 'Spiele, Räder und Sätze bleiben auf diesem Computer, außerhalb des Programmordners. Vor jedem Update wird ebenfalls eine Sicherung erstellt.', backupCreate: 'Jetzt sichern', restoreFile: 'Aus Datei wiederherstellen…', openData: 'Datenordner öffnen', openBackups: 'Sicherungsordner öffnen', backupsCaption: 'Sicherungen', colDate: 'Datum', colReason: 'Grund', colVersion: 'Version', colState: 'Zustand', colActions: 'Aktionen', valid: 'intakt', invalid: 'ungültig', verify: 'Prüfen', restore: 'Wiederherstellen', noBackups: 'Noch keine Sicherungen.',
    reason_manual: 'manuell', 'reason_pre-migration': 'vor einem Update', 'reason_pre-restore': 'vor einer Wiederherstellung', reason_scheduled: 'automatisch',
    working: 'Bitte warten…', created: 'Sicherung erstellt.', verified: 'Sicherung geprüft: intakt.', restored: 'Wiederherstellung abgeschlossen. Das Spiel wurde neu gestartet.', confirmRestore: 'Diese Sicherung wiederherstellen? Die aktuellen Daten werden zuerst gesichert. Das Spiel hält einige Sekunden an.', confirmPlaying: 'ACHTUNG: ein Spiel läuft und wird unterbrochen.', uploadChecked: 'Datei geprüft:', failed: 'Der Vorgang ist fehlgeschlagen:',
    moreTitle: 'Mehr', copy: 'Kopieren', copied: 'Kopiert.', entryAdd: 'Zum Anwendungsmenü hinzufügen', entryRemove: 'Aus dem Anwendungsmenü entfernen',
    quit: 'ScattaFrase schließen', confirmQuit: 'ScattaFrase schließen? Die Handys werden getrennt.', confirmQuitPlaying: 'Ein Spiel läuft. ScattaFrase trotzdem schließen? Die Daten bleiben gespeichert.',
    s_starting: 'Wird gestartet…', 's_import-offer': 'Wartet auf eine Auswahl', s_ready: 'Bereit', s_restoring: 'Wird wiederhergestellt…', s_stopping: 'Wird geschlossen…', s_error: 'Fehler', s_stopped: 'Geschlossen', s_playing: 'Spiel läuft', noBrowser: 'Der Browser hat sich nicht von selbst geöffnet.',
    e_unknown: 'Unerwarteter Fehler.', 'e_data-newer': 'Die Daten stammen von einer neueren Version: aktualisiere das Programm. Die Daten wurden nicht verändert.', 'e_data-dir-unwritable': 'Der Datenordner ist nicht beschreibbar.', 'e_disk-full': 'Die Festplatte ist voll.', 'e_in-use': 'Die Daten werden bereits von einem anderen ScattaFrase verwendet.', 'e_port-unavailable': 'Kein freier Netzwerkport.', 'e_restore-in-progress': 'Eine Wiederherstellung wurde unterbrochen: stelle unten erneut eine Sicherung wieder her.', 'e_db-corrupt': 'Die Datenbank ist beschädigt: stelle eine Sicherung wieder her.', 'e_server-exited': 'Das Spiel wurde unerwartet beendet.', 'e_start-timeout': 'Das Spiel hat nicht rechtzeitig geantwortet.', 'e_missing-files': 'Programmdateien fehlen: entpacke das Archiv erneut.', 'e_backup-invalid': 'Die Sicherung ist ungültig oder beschädigt.', 'e_backup-newer': 'Die Sicherung stammt von einer neueren Version.', 'e_busy': 'Ein anderer Vorgang läuft.'
  }
}

const $ = (id) => document.getElementById(id)
const LANGS = Object.keys(T)
let lang = 'it'
let last = null
let qrTarget = 'join'
let qrSource = ''
let closed = false

function pickLanguage(serverLang) {
  try {
    const saved = localStorage.getItem('scattafrase.panel.lang')
    if (LANGS.includes(saved)) return saved
  } catch {
    // storage disabled
  }
  if (LANGS.includes(serverLang)) return serverLang
  const browser = (navigator.language || 'it').slice(0, 2).toLowerCase()
  return LANGS.includes(browser) ? browser : 'en'
}

const t = (keyName) => T[lang][keyName] ?? T.en[keyName] ?? keyName

function translate() {
  document.documentElement.lang = lang
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t(node.dataset.t)
  $('lang').value = lang
  $('lang').setAttribute('aria-label', t('language'))
  if (last) render(last)
}

async function api(path, { method = 'GET', body, raw } = {}) {
  // The custom header proves the call comes from this page (another local port cannot add it without CORS).
  const options = { method, headers: { 'X-ScattaFrase-Panel': '1' }, credentials: 'same-origin' }
  if (raw) {
    options.headers['Content-Type'] = 'application/octet-stream'
    options.body = raw
  } else if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify(body)
  }
  const response = await fetch(path, options)
  const data = await response.json().catch(() => ({}))
  return { status: response.status, data }
}

const errorText = (error) => {
  if (!error) return t('e_unknown')
  const code = typeof error === 'string' ? error : error.code
  return T[lang][`e_${code}`] ?? T.en[`e_${code}`] ?? `${t('e_unknown')} (${code})`
}

function show(id, visible) {
  $(id).hidden = !visible
}

function render(state) {
  last = state
  const phase = state.phase
  const status = phase === 'ready' && state.game.playing ? t('s_playing') : t(`s_${phase}`)
  $('status').textContent = state.noBrowser ? `${status} · ${t('noBrowser')}` : status
  show('import', phase === 'import-offer')
  show('error', phase === 'error')
  show('play', phase === 'ready')
  show('qr', phase === 'ready')
  show('data', phase !== 'import-offer' && phase !== 'stopped')
  show('more', true)
  $('version').textContent = `ScattaFrase ${state.version}`
  if (phase === 'import-offer' && state.source) {
    $('importPath').textContent = state.source.pathDisplay
    show('importBusy', state.source.lockActive)
    $('importYes').disabled = state.source.lockActive || Boolean(state.busy)
  }
  if (phase === 'error') $('errorText').textContent = errorText(state.error)
  const { local: links } = state
  if (phase === 'ready' && links) {
    $('playLink').textContent = state.game.resumable ? t('resume') : t('newGame')
    $('playLink').href = links.host
    $('boardLink').href = links.board
    $('editorLink').href = links.editor
    show('adopted', state.adopted)
    renderNetwork(state)
  }
  $('dataDir').textContent = state.dataDir
  const entry = $('entry')
  entry.hidden = !state.desktopEntry.available
  if (state.desktopEntry.available) entry.textContent = state.desktopEntry.installed ? t('entryRemove') : t('entryAdd')
  for (const id of ['backupCreate', 'uploadButton']) $(id).disabled = Boolean(state.busy) || phase === 'restoring'
}

function renderNetwork(state) {
  const { lan } = state
  const available = Boolean(lan?.available && lan.join)
  show('noLan', !available)
  show('qrPanel', available)
  show('netMissing', Boolean(lan?.preferenceMissing))
  const select = $('network')
  const options = [['auto', t('auto')], ...(lan?.interfaces ?? []).map((item) => [item.name, `${item.name} · ${t(`kind_${item.kind}`)} · ${item.address}`])]
  const signature = JSON.stringify(options) + lang
  if (select.dataset.signature !== signature) {
    select.replaceChildren(...options.map(([value, label]) => new Option(label, value)))
    select.dataset.signature = signature
  }
  select.value = lan?.preference && options.some(([value]) => value === lan.preference) ? lan.preference : 'auto'
  if (available) {
    const address = qrTarget === 'host' ? lan.host : lan.join
    const source = `${qrTarget}|${address}`
    if (source !== qrSource) {
      qrSource = source
      $('qrImage').src = `/api/qr?target=${qrTarget}&v=${encodeURIComponent(address)}`
    }
    $('qrImage').alt = `QR: ${address}`
    $('qrText').textContent = address
    $('qrHelp').textContent = qrTarget === 'host' ? t('qrHostHelp') : t('qrJoinHelp')
  }
  $('tabJoin').setAttribute('aria-selected', String(qrTarget === 'join'))
  $('tabHost').setAttribute('aria-selected', String(qrTarget === 'host'))
}

async function refresh() {
  if (closed) return
  try {
    const { status, data } = await api('/api/state')
    if (status === 401) return lockedView()
    if (status === 200) render(data)
  } catch {
    // the app host is gone: it was closed
    if (last && ['stopping', 'stopped'].includes(last.phase)) closedView()
  }
}

function lockedView() {
  closed = true
  for (const section of document.querySelectorAll('main > section, main > footer')) section.hidden = true
  show('locked', true)
}

function closedView() {
  closed = true
  for (const section of document.querySelectorAll('main > section, main > footer')) section.hidden = true
  show('closed', true)
  $('status').textContent = t('s_stopped')
}

function message(text) {
  $('dataMsg').textContent = text
}

const dateOf = (iso) => {
  try {
    return new Date(iso).toLocaleString(lang)
  } catch {
    return iso ?? ''
  }
}

async function loadBackups() {
  const { status, data } = await api('/api/backups')
  const body = $('backups').tBodies[0]
  if (status !== 200) return message(`${t('failed')} ${errorText(data.error)}`)
  if (!data.items.length) {
    const row = body.insertRow()
    const cell = row.insertCell()
    cell.colSpan = 5
    cell.textContent = t('noBackups')
    body.replaceChildren(row)
    return
  }
  body.replaceChildren(
    ...data.items.map((item) => {
      const row = document.createElement('tr')
      for (const text of [dateOf(item.createdAt), t(`reason_${item.reason}`), item.appVersion ?? '', item.valid ? t('valid') : t('invalid')]) row.insertCell().textContent = text
      const actions = row.insertCell()
      const wrap = document.createElement('div')
      wrap.className = 'row'
      const verify = document.createElement('button')
      verify.textContent = t('verify')
      verify.setAttribute('aria-label', `${t('verify')} ${dateOf(item.createdAt)}`)
      verify.addEventListener('click', () => verifyBackup({ id: item.id }))
      const restore = document.createElement('button')
      restore.textContent = t('restore')
      restore.setAttribute('aria-label', `${t('restore')} ${dateOf(item.createdAt)}`)
      restore.disabled = !item.valid
      restore.addEventListener('click', () => restoreBackup({ id: item.id }))
      wrap.append(verify, restore)
      actions.append(wrap)
      return row
    })
  )
}

async function verifyBackup(target) {
  message(t('working'))
  const { status, data } = await api('/api/backups/verify', { method: 'POST', body: target })
  message(status === 200 ? t('verified') : `${t('failed')} ${errorText(data.error)}`)
}

async function restoreBackup(target) {
  const warning = last?.game?.playing ? `${t('confirmPlaying')}\n\n` : ''
  if (!window.confirm(warning + t('confirmRestore'))) return
  message(t('working'))
  const { status, data } = await api('/api/backups/restore', { method: 'POST', body: { ...target, confirm: true } })
  message(status === 200 ? t('restored') : `${t('failed')} ${errorText(data.error)}`)
  await loadBackups()
}

async function start() {
  // The key arrives in the fragment (never sent to a server); exchange it for a cookie, then forget it.
  const match = /^#k=([0-9a-f]{64})$/.exec(location.hash)
  if (match) {
    await api('/api/session', { method: 'POST', body: { key: match[1] } })
    history.replaceState(null, '', '/')
  }
  const { status, data } = await api('/api/state')
  if (status === 401) {
    lang = pickLanguage(null)
    translate()
    return lockedView()
  }
  lang = pickLanguage(data.lang)
  translate()
  render(data)
  loadBackups()
  setInterval(refresh, 1500)

  $('lang').addEventListener('change', (event) => {
    lang = event.target.value
    try {
      localStorage.setItem('scattafrase.panel.lang', lang)
    } catch {
      // storage disabled
    }
    translate()
    loadBackups()
  })
  $('importYes').addEventListener('click', async () => {
    const { status, data: result } = await api('/api/import', { method: 'POST', body: { decision: 'import' } })
    if (status !== 200) $('importPath').textContent = `${t('failed')} ${errorText(result.error)}`
    refresh()
  })
  $('importNo').addEventListener('click', async () => {
    await api('/api/import', { method: 'POST', body: { decision: 'skip' } })
    refresh()
  })
  $('retry').addEventListener('click', async () => {
    await api('/api/retry', { method: 'POST', body: {} })
    refresh()
  })
  const diagnostics = async () => {
    const { data: result } = await api('/api/diagnostics')
    $('diagText').textContent = result.text ?? ''
    show('diagText', true)
    show('copyDiag', true)
    $('diagText').focus()
  }
  $('diag').addEventListener('click', diagnostics)
  $('showDiag').addEventListener('click', diagnostics)
  $('copyDiag').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('diagText').textContent)
      $('copyDiag').textContent = t('copied')
    } catch {
      // clipboard refused: the text stays selectable
    }
  })
  for (const [id, target] of [
    ['tabJoin', 'join'],
    ['tabHost', 'host']
  ]) {
    $(id).addEventListener('click', () => {
      qrTarget = target
      if (last) render(last)
    })
  }
  $('network').addEventListener('change', async (event) => {
    const { data: result } = await api('/api/network', { method: 'POST', body: { interface: event.target.value } })
    if (result?.phase) render(result)
  })
  $('netRefresh').addEventListener('click', async () => {
    const { data: result } = await api('/api/network/refresh', { method: 'POST', body: {} })
    if (result?.phase) render(result)
  })
  $('backupCreate').addEventListener('click', async () => {
    message(t('working'))
    const { status: code, data: result } = await api('/api/backups/create', { method: 'POST', body: {} })
    message(code === 200 ? t('created') : `${t('failed')} ${errorText(result.error)}`)
    loadBackups()
  })
  $('uploadButton').addEventListener('click', () => $('upload').click())
  $('upload').addEventListener('change', async (event) => {
    // The archive (.tar.gz) and its checksum file (.tar.gz.sha256), chosen together.
    const files = [...(event.target.files ?? [])].sort((a, b) => a.name.length - b.name.length)
    event.target.value = ''
    if (!files.length) return
    if (!files.some((file) => file.name.endsWith('.tar.gz')) || !files.some((file) => file.name.endsWith('.sha256'))) return message(t('needBoth'))
    message(t('working'))
    let upload = null
    for (const file of files) {
      const query = `name=${encodeURIComponent(file.name)}${upload ? `&upload=${upload}` : ''}`
      const { status: code, data: result } = await api(`/api/backups/upload?${query}`, { method: 'POST', raw: file })
      if (code !== 200) return message(`${t('failed')} ${errorText(result.error)}`)
      upload = result.upload
    }
    const { status: code, data: result } = await api('/api/backups/verify', { method: 'POST', body: { upload } })
    if (code !== 200) return message(`${t('failed')} ${errorText(result.error)}`)
    message(`${t('uploadChecked')} ${files.map((file) => file.name).join(', ')}`)
    await restoreBackup({ upload })
  })
  $('openData').addEventListener('click', () => api('/api/open-folder', { method: 'POST', body: { which: 'data' } }))
  $('openBackups').addEventListener('click', () => api('/api/open-folder', { method: 'POST', body: { which: 'backups' } }))
  $('entry').addEventListener('click', async () => {
    const { data: result } = await api('/api/desktop-entry', { method: 'POST', body: { install: !last?.desktopEntry?.installed } })
    if (result?.phase) render(result)
  })
  $('quit').addEventListener('click', async () => {
    if (!window.confirm(last?.game?.playing ? t('confirmQuitPlaying') : t('confirmQuit'))) return
    await api('/api/quit', { method: 'POST', body: {} }).catch(() => null)
    closedView()
  })
}

document.addEventListener('DOMContentLoaded', () => {
  start().catch(() => lockedView())
})
