# ScattaFrase — Guida Utente

**Italiano** · [English](en/USER_GUIDE.md) · [Français](fr/USER_GUIDE.md) · [Español](es/USER_GUIDE.md) · [Deutsch](de/USER_GUIDE.md)

Questa guida descrive ScattaFrase 2.3.0-rc.1. È pensata per chi organizza una serata di gioco e per chi conduce, senza bisogno di conoscenze tecniche.

- Prima installazione del gioco sul computer o sul Raspberry Pi: [INSTALL.md](INSTALL.md).
- Avvio automatico, backup, ripristino, aggiornamenti: [OPERATIONS.md](OPERATIONS.md).

Nella guida `indirizzo-del-server` indica l'indirizzo che il gioco stampa all'avvio, per esempio `192.168.1.50:3000`. Pulsanti e titoli sono riportati in **grassetto** esattamente come compaiono sullo schermo; il grassetto serve anche a evidenziare i punti importanti.

## Il modo più semplice per iniziare

Scegli la riga che corrisponde al computer che farà da server. TV e telefoni non installano nulla: aprono una pagina nel browser, collegati alla stessa rete Wi‑Fi o cavo. I pacchetti per computer (macOS, Windows, Linux) e Docker sono sperimentali: quali scaricare e come aprirli è spiegato in [DOWNLOADS.md](DOWNLOADS.md).

- **Mac con chip Apple**: apri il file `.dmg`, trascina ScattaFrase in Applicazioni e aprila. Se macOS dice che non può verificare lo sviluppatore, apri *Impostazioni di Sistema → Privacy e sicurezza* e premi **Apri comunque**. Consenti le connessioni in arrivo quando richiesto, altrimenti i telefoni non entrano.
- **Windows a 64 bit**: estrai la cartella ZIP e apri `ScattaFrase.exe`. Se compare «PC protetto da Windows», premi *Ulteriori informazioni → Esegui comunque*. Nel messaggio del firewall consenti l'accesso alla rete privata.
- **Linux a 64 bit**: estrai l'archivio e avvia `ScattaFrase` (oppure `ScattaFrase.desktop`). Si apre un pannello nel browser.
- **NAS, mini PC o Raspberry Pi 4/5**: usa Docker: l'immagine si scarica senza account e Docker sceglie da solo la versione giusta. Passo per passo: [DOCKER.md](DOCKER.md).
- **Pacchetto sorgente** (richiede Node.js 24): vedi [INSTALL.md](INSTALL.md).

**La sequenza più semplice per provare su TV e telefoni**

1. Collega computer, TV e telefoni alla stessa rete.
2. Avvia ScattaFrase e premi **Nuova partita**: il presentatore si apre nel browser.
3. Premi **Apri tabellone** e porta la finestra sulla TV (oppure apri l'indirizzo del Board dal browser della TV).
4. Ogni giocatore inquadra il QR con il telefono e scrive il proprio nome.
5. Scegli pubblico, lingua e modalità, poi premi **AVVIA PARTITA**.

Chiudere il browser non ferma il gioco: per fermarlo usa **Esci da ScattaFrase** (o Ctrl+C nel terminale).

## Giocare senza presentatore

Se volete giocare tutti, aprite **Host** sul PC collegato alla TV. Il PC diventa il tabellone dopo l’avvio. Tenete a portata di mano tastiera e mouse.

1. Premete **CREA PARTITA** e collegate i telefoni alla stessa rete. Se compaiono più indirizzi in **Rete dei telefoni**, scegliete quello della rete condivisa. Cambiano QR e link. Riaprite l’eventuale Board su un altro schermo dopo la scelta.
2. Inquadrate il QR, scegliete nomi diversi e controllate il numero dei concorrenti collegati. Se il primo telefono non entra, controllate di non essere sulla rete ospiti isolata.
3. In **Configura la partita** selezionate **Senza presentatore**, modalità, frasi e numero di manche. Con il campo vuoto si gioca una manche. Per una prima prova con le frasi incluse, scegliete Classic e una manche. Per cambiare modalità a ogni manche, potete invece spuntare **Esegui tutta la scaletta** e [preparare le righe](#preparare-una-scaletta-con-il-presentatore).
4. Avviate dal PC. Dal telefono di turno usate i soliti comandi e premete **SCRIVI SOLUZIONE**. Scrivete la frase e premete **Invia soluzione**. Accenti, maiuscole, spazi e punteggiatura non contano. Lettere e numeri devono essere esatti. Non c’è riconoscimento vocale.
5. Il tempo continua mentre scrivete. Vale l’invio ricevuto dal server. Se cambia la frase, il passo Flash o il turno, ricontrollate prima di rispondere. Dopo sei secondi dal risultato parte la manche successiva con la configurazione ripetuta o con la prossima riga, oppure la classifica finale se sono finite le manche o le frasi.

| Comando sul PC | Effetto |
|---|---|
| **AVVIA PARTITA** o Alt + Invio (⌥ + Invio su Mac) | Avvia dopo la configurazione. Per la scorciatoia uscite dai campi di testo. |
| **Pausa** o **Riprendi** con Spazio | Sospende o riprende nei momenti ammessi. Se un pulsante ha il fuoco, Spazio aziona quel pulsante. |
| **Salva** o ⌘ S su Mac, Ctrl + S sugli altri PC | Conferma il salvataggio corrente sul server e mostra l’ora. Il gioco salva già ogni azione. Non crea un file da scaricare né una versione da ripristinare. |
| **Passa turno** | Nelle modalità con ruota e più concorrenti, chiede conferma prima di scartare l’azione in corso. |
| **Termina manche** | Chiude con conferma. La classifica anticipata è disponibile durante il riepilogo. |

Per interrompere la serata **prima mettete in pausa**, poi salvate. Riaprite Host nello stesso browser sullo stesso server. Chiudere la scheda da solo lascia attivi i timer.

- **Classic e Lettere nascoste** seguono le azioni dei concorrenti. Se il telefono di turno resta scollegato per 30 secondi e un altro concorrente attivo è connesso, il turno passa. Il Jolly si sceglie toccando la tessera.
- **Scopri e indovina** attende tre secondi prima di ogni giro e scopre la prima tessera nascosta, lasciandone almeno una coperta. Ogni turno dura 20 secondi. Dopo l’ultimo giro la manche si chiude.
- **Flash** ripropone le stesse tessere per tre apparizioni. **Flash Progressive** esegue i passi configurati. Dopo ogni apparizione restano 15 secondi per inviare la soluzione. Un errore esclude fino alla prossima apparizione. Dopo l’ultima finestra si chiude la manche.
- **A tempo** parte dopo tre secondi. Contano le impostazioni della corsa. Per dare una corsa a testa a tre concorrenti, impostate tre manche e verificate le frasi disponibili.

Le sezioni sulla conduzione a voce, sui giudizi e sui comandi riservati al presentatore descrivono il percorso manuale, che resta quello predefinito.

## 1. Cos'è ScattaFrase

ScattaFrase è un gioco da festa con ruota e frasi da indovinare, per giocare insieme nella stessa stanza:

- un **server**, cioè un computer o un Raspberry Pi su cui gira ScattaFrase, tiene la partita;
- il **Board** è il tabellone sulla TV, che tutti guardano;
- l'**Host** è chi conduce: crea la partita, prepara le manche, giudica le risposte;
- i **giocatori** (Player) giocano dal proprio smartphone.

Board, Host e giocatori usano solo il **browser** (Chrome, Safari, Firefox, Edge…): non si installano app. Tutti i dispositivi devono essere collegati alla stessa **rete locale** (lo stesso Wi-Fi di casa, per esempio). Durante il gioco **non serve Internet**.

## 2. Cosa serve per giocare

| Ruolo | Dispositivo | Cosa fa |
|---|---|---|
| **Server** | un computer (macOS, Windows, Linux), un Raspberry Pi 4/5 o un NAS con Docker, con ScattaFrase installato | esegue il gioco e conserva partite, punteggi e contenuti |
| **Board** | una TV o un monitor con un browser, oppure collegato via HDMI a un computer o al Raspberry Pi | mostra il tabellone: frase, ruota, turni, punteggi |
| **Host** | un telefono, un tablet o un computer | conduce la partita e vede la soluzione |
| **Giocatori** | uno smartphone o tablet a testa | entrano nella partita e giocano |

Il server può essere anche il computer collegato alla TV: in quel caso il Board si apre direttamente sul server.

Servono inoltre:

- una rete locale (Wi-Fi o cavo) a cui sono collegati tutti i dispositivi; alcune reti Wi-Fi "ospiti" isolano i dispositivi tra loro e impediscono il gioco;
- almeno **un giocatore** per avviare la partita;
- le **frasi** da indovinare: la versione 2.3.0-rc.1 include 7.300 frasi: 5.800 per il Classico in cinque lingue e 1.500 Junior italiane. Puoi aggiungere le tue dalla pagina **Contenuti** (a mano o importando un file, [sezione 20](#20-gestire-frasi-suggerimenti-e-ruote--contenuti)).

## 3. Avviare ScattaFrase

Se il gioco non è ancora installato, segui prima [INSTALL.md](INSTALL.md).

Sul server, dalla cartella del gioco:

```bash
./bootstrap/start.sh
```

(Su Linux e Raspberry Pi il gioco può anche partire da solo all'accensione con il servizio systemd: vedi [OPERATIONS.md](OPERATIONS.md#6-avvio-automatico-con-systemd-opzionale-linux-e-raspberry-pi-os).)

Il gioco stampa gli indirizzi da usare, per esempio:

```text
ScattaFrase 2.3.0-rc.1
  Host (regia):      http://192.168.1.50:3000/host
  Board (schermo):   http://192.168.1.50:3000/board
  Join (giocatori):  http://192.168.1.50:3000/join
  Contenuti:         http://localhost:3000/contenuti (solo da questo computer)
```

- **Host**: da aprire sul dispositivo di chi conduce.
- **Board**: da aprire sulla TV.
- **Join**: la pagina per i giocatori; di solito non serve digitarla, perché i giocatori inquadrano il QR.
- **Contenuti**: l'editor di frasi e ruote (vedi la [sezione 20](#20-gestire-frasi-suggerimenti-e-ruote--contenuti)).

Gli indirizzi con il numero (`192.168.…`) funzionano da tutti i dispositivi della rete. `localhost` funziona solo sul server stesso. Aprendo l'indirizzo del server senza percorso (per esempio `http://192.168.1.50:3000`) compare una pagina iniziale con i pulsanti **Board**, **Host**, **Join** e **Contenuti**.

Il server resta acceso finché la finestra resta aperta. Per fermarlo: **Ctrl+C** nella finestra del server. Partite e punteggi restano salvati.

## 4. Aprire il tabellone sul televisore

Il Board si apre in tre modi:

1. Sulla TV (o sul computer collegato alla TV) apri l'indirizzo **Board**. La pagina dice "Apri il Board dal pannello Host oppure inserisci il codice della partita.": scrivi il codice nel campo **Codice partita** e premi **Apri lobby**.
2. Apri direttamente `http://indirizzo-del-server/board?code=CODICE`.
3. Dal pannello Host premi **Apri il Board**: si apre una nuova scheda con il Board di quella partita. È comodo quando il dispositivo dell'Host è anche quello collegato alla TV.

**Schermo intero**: il gioco non ha un pulsante proprio; usa lo schermo intero del browser (sui computer di solito **F11**; per uscire di nuovo **F11**). Il gioco non configura un avvio automatico del browser né una modalità "kiosk".

**Raspberry Pi collegato alla TV**: sul desktop del Pi apri il browser su `http://localhost:3000/board`, inserisci il codice e premi **F11**. Ricordati di disattivare lo spegnimento automatico dello schermo. Procedura completa: [OPERATIONS.md](OPERATIONS.md#7-board-a-schermo-intero-sullhdmi-del-raspberry-pi).

Il Board è **in sola lettura**: non ha comandi e si può chiudere e riaprire in qualunque momento senza effetti sulla partita. Se sul dispositivo è attiva la riduzione delle animazioni, la ruota salta direttamente al risultato.

## 5. Creare una partita

1. Sul dispositivo dell'Host apri l'indirizzo **Host**. Compare **Nuova partita** con il pulsante **CREA PARTITA**.
2. Premi **CREA PARTITA**. Compare il pannello **Lobby aperta** con:
   - il **codice della partita** di 6 caratteri;
   - il **QR code** che i giocatori inquadrano;
   - **Link per i giocatori:**, lo stesso indirizzo del QR;
   - **Apri il Board**.
3. Porta il Board sulla TV (sezione 4). In lobby il Board mostra il titolo, il QR, il link, il codice e l'elenco **Giocatori nella lobby**; in basso indica **Host collegato** o **Host non collegato**.
4. Nel pannello Host, sotto **Giocatori**, compaiono i giocatori man mano che entrano. Finché non c'è nessuno si legge "Nessun giocatore ancora: fai inquadrare il QR code."
5. Più in basso ci sono **Configura la partita** (la prima manche, [sezione 8](#8-preparare-una-manche)), **Costo vocale** e **Suggerimenti**.
6. Quando tutti sono entrati, imposta la prima manche e premi **AVVIA PARTITA**.

Se il pannello mostra l'avviso "Nessuna rete locale rilevata: i telefoni non possono raggiungere questo indirizzo…", il server non è collegato a una rete: collegalo al Wi-Fi o al cavo e riapri la pagina Host (vedi anche la [sezione 23](#23-problemi-comuni)).

**Il browser dell'Host resta legato alla partita** per 30 giorni dalla sua creazione. Ricaricando la pagina o riaprendo l'indirizzo **Host** dallo stesso browser si torna alla stessa partita, anche dopo un riavvio del server. Per lo stesso motivo da quel browser non si può creare una seconda partita: vedi la [sezione 24](#24-fine-partita--fine-sessione). Se devi cambiare dispositivo, conserva l’accesso a quello attuale per autorizzare il passaggio.

## 6. Far entrare i giocatori

1. Ogni giocatore inquadra il **QR** sul Board (o sul pannello Host) con la fotocamera del telefono e apre il link. In alternativa apre l'indirizzo **Join**, scrive il **Codice partita** (lo trova sul Board, accanto al QR, e nel pannello Host) e preme **CONTINUA**.
2. Nella pagina **Partita CODICE** scrive **Il tuo nome** e preme **ENTRA**. Il nome deve avere da 2 a 20 caratteri ed essere unico nella partita (maiuscole e minuscole non contano: "Mario" e "mario" sono lo stesso nome).
3. Il telefono mostra "Ciao *nome*", **Sei nella lobby** e "In attesa che l'Host avvii la partita.", con l'elenco dei giocatori. Il proprio nome è segnato con "(tu)".

Messaggi possibili all'ingresso:

| Messaggio | Cosa fare |
|---|---|
| "Il codice partita deve avere 6 caratteri." | ricontrolla il codice sul Board (spazi e trattini non contano) |
| "Partita non trovata o non più disponibile." | il codice è sbagliato o la partita non esiste più |
| "Questo nome è già usato in questa partita." | scegli un altro nome |
| "La partita è già iniziata." | Chiedi al presentatore di aprire gli ingressi fra due manche. In una rivincita serve anche l’invito. |
| "Server non raggiungibile: controlla la rete e riprova." | il telefono non è nella rete del server, o il server è fermo |
| "Troppe richieste: attendi qualche secondo." | aspetta un attimo e riprova |

**Ricaricare la pagina o perdere la connessione non fa uscire dalla partita.** Il telefono ricorda il giocatore (per 30 giorni dall'ingresso): ricaricando, chiudendo e riaprendo il browser, o dopo un riavvio del server, riaprendo il link (o lo stesso QR) **dallo stesso browser** si torna nella partita come lo stesso giocatore, con i propri punti e bonus. Mentre la connessione manca compare "Connessione persa: riconnessione in corso…" e la pagina si ricollega da sola. Per conservare il posto su un altro telefono segui la procedura di trasferimento qui sotto. Evita la navigazione privata: chiudendo la finestra privata il telefono dimentica il giocatore.

### Cambiare telefono mantenendo il posto

1. Sul nuovo dispositivo collegati allo stesso server. Apri **Host** se presenti la partita, oppure **Entra** se giochi. In un browser libero scegli **Riprendi su questo dispositivo**, inserisci il codice partita e premi **Genera codice di trasferimento**.
2. Mostra il codice generato al presentatore. Dal dispositivo già autorizzato, il presentatore apre **Autorizza cambio dispositivo** in lobby, nelle impostazioni o durante la pausa. Controlla di persona il telefono, seleziona il nome esatto oppure **Presentatore · controllo completo**, inserisce il codice, spunta la conferma e preme **Autorizza trasferimento**.
3. Sul nuovo telefono premi **Completa trasferimento** entro due minuti dalla generazione. Il vecchio accesso viene revocato. Punti, bonus, turno ed eventuale risposta in attesa restano al loro posto.

Se il codice scade o il server si riavvia, genera un codice nuovo. Per trasferire il controllo del presentatore serve ancora il suo accesso originale. Il codice della partita da solo non consente di prendere il suo posto.

### Accogliere chi arriva tardi

Tra due manche il presentatore sceglie **Apri ingressi** e mostra il QR o il codice della partita. Controlla i nomi e premi **Chiudi ingressi**, oppure avvia la manche successiva per chiudere automaticamente. Chi arriva si aggiunge in coda, con zero punti e senza bonus, e può già aprire la prossima manche se gli spetta per rotazione. La rivincita resta riservata agli invitati.

Prima di iniziare, confronta i nomi in lobby con il numero di **concorrenti attivi collegati**. Un telefono disconnesso resta iscritto e può ancora ricevere il turno. Per partire serve almeno un concorrente attivo. Se il QR non funziona, apri **Il QR non apre la partita?** sul pannello Host e verifica che la rete permetta ai dispositivi di comunicare.

In lobby il presentatore può usare **↑** e **↓** per spostare un partecipante di un posto. Il primo attivo apre la prima manche nelle modalità a turno. Gli scollegati e i disabilitati conservano il posto, gli eliminati sono esclusi. La rotazione segue il nuovo ordine. Dopo l’avvio i posti sono bloccati, anche fra manche. Chi viene ammesso più tardi si aggiunge in coda senza punti o bonus. In Flash e Flash Progressive conta sempre la prima prenotazione valida.

## 7. Ruoli durante la partita

Le regole le applica il **server**: ruota, lettere, punteggi e tempi sono decisi lì, non dai telefoni. Ogni pulsante è una richiesta, che il server accetta o rifiuta. Per questo un'azione fuori turno viene rifiutata ("Non è il tuo turno.") e tutti gli schermi mostrano sempre la stessa situazione.

### Host

Per interrompere la manche per tutti premi **Pausa**. Il tabellone e i telefoni nascondono il gioco. Premi **Riprendi partita** per proseguire dallo stesso punto, anche dopo un riavvio del server. In **Scopri e indovina** resta il tempo residuo del turno. In **A tempo** resta anche l’attesa prima della prossima lettera.

Se il pulsante manca, completa la chiamata della consonante, la scelta Jolly o il giudizio, oppure aspetta che scompaia il flash. **Disabilita** riguarda un singolo giocatore e può fargli perdere il turno o terminare la sua corsa.

L'Host conduce la partita dal pannello Host, che durante il gioco ha quattro schede:

| Scheda | Contenuto |
|---|---|
| **Manche** | la manche in corso: **Soluzione (solo Host)** (con **Nascondi** / **Mostra**, per non farla vedere a chi è vicino), **Anteprima Board**, **Lettere usate**, i comandi della modalità, **Termina manche**; a manche finita, la preparazione della successiva |
| **Suggerimenti** | interruttore dei suggerimenti e scelta del suggerimento da mostrare |
| **Giocatori** | rinomina, pausa, eliminazione, correzione dei punteggi ([sezione 19](#19-gestione-dei-giocatori-da-host)) |
| **Impostazioni** | **Costo vocale** e **Accesso alla partita** (codice, QR e **Apri il Board**) |

In basso c'è sempre una barra con **Annulla** e **Passa turno** ([sezione 19](#19-gestione-dei-giocatori-da-host)).

L'Host è l'unico che vede la **soluzione completa**, durante tutta la manche, e giudica le risposte con **CORRETTA** ed **ERRATA**. Nelle modalità con la ruota non gira la ruota al posto dei giocatori: la girano loro.

### Se la partita sembra ferma

Leggi il riquadro sotto le schede, visibile anche mentre correggi i punteggi. **Torna alla manche** riporta ai comandi di gioco.

| Cosa vedi | Cosa fare |
|---|---|
| Telefono disconnesso | Fai riaprire la partita nello stesso browser. Il tempo in corso continua a scorrere. Se il concorrente si era già prenotato, giudica la risposta a voce. |
| Nessun concorrente attivo | Apri **Giocatori** e riattiva chi è in pausa. Se compare **Assegna turno**, premilo per ripartire. |
| Tutti eliminati | Termina la manche e poi la partita. |
| Tutti esclusi in Flash | Mostra un altro flash o avanza di un passo. All’ultimo passo di Flash Progressive puoi chiudere la manche senza vincitore. |
| Tutte le lettere visibili in Classic o Lettere nascoste | Chiedi al concorrente di premere **Voglio rispondere** e giudica la soluzione. |

Sul telefono, sotto il saldo compaiono per cinque secondi le variazioni di manche e totale. Una correzione del presentatore può cambiare entrambi. Accanto alle istruzioni trovi i bonus che puoi usare ora. Lo Scudo interviene automaticamente.

### Board

Il Board mostra a tutti:

- il nome della modalità, **Manche** *n* (o *n/N* se l'Host ha indicato le manche previste) e la **Categoria**;
- la frase con le sole caselle già scoperte;
- di chi è il turno (**Turno di**, **Risponde**, **Corre**), il timer quando serve;
- la ruota mentre gira (nelle modalità con la ruota), le **Lettere usate** (non in Lettere nascoste), il **Costo vocale**, il **Suggerimento** se l'Host lo mostra;
- i punteggi: per ogni giocatore il saldo della manche in grande e il **Totale** più piccolo, con il segno del turno, **Disabilitato** o **Disconnesso**;
- a manche finita, **Manche conclusa · Vince** *nome* e la frase completa (se è stata indovinata).

Il Board non mostra mai la soluzione prima che sia indovinata. Per sentire gli effetti sul tabellone premi **Attiva effetti sonori** in alto a sinistra. Passa sul pulsante o raggiungilo con Tab per regolare il volume. Premi **Silenzia effetti** per interrompere subito il suono. Ogni caricamento parte in silenzio e conserva il volume se il browser lo permette.

### Player (giocatore)

Il telefono del giocatore mostra in alto il proprio nome, il **saldo della manche** e il **Totale**, poi la frase e lo stato:

- **È il tuo turno!** con i pulsanti delle azioni consentite in quel momento;
- **Attendi il tuo turno** con "Turno di *nome*" quando tocca a un altro;
- i messaggi propri di ogni modalità (**TOCCA A TE**, **Prenotati per rispondere!**, **CORRI TU!**…);
- **I tuoi bonus** (Jolly, Scudo, Vocale gratis, Moltiplicatore x2) e l'elenco **Punteggi** di tutti.

Le azioni compaiono solo quando sono permesse. Con il presentatore si risponde **a voce**. In automatico si scrive sul telefono.

## 8. Preparare una manche

La partita è una serie di **manche**. Ogni manche ha una frase da indovinare e una modalità di gioco. La prima manche si prepara in lobby nel riquadro **Configura la partita** e parte con **AVVIA PARTITA**. Le successive si preparano nella scheda **Manche**, quando la manche precedente è finita, nel riquadro **Prossima manche (N)**, e partono con **AVVIA MANCHE N**. Il riquadro riparte dalle scelte della manche precedente.

### Preparare una scaletta con il presentatore

Le scalette si salvano sul server e si possono esportare.

1. Apri **Scaletta**. Puoi provare **Serata classica**, caricare un preset con **Apri scaletta o preset JSON** oppure partire da **Nuova scaletta**. I preset del formato di esempio usano l’italiano e traducono easy, medium e hard in facile, media e difficile. I pulsanti per costo vocali e indizi, se presenti, applicano le impostazioni suggerite solo quando li premi.
2. Scegli modalità, lingua, livello, categoria e opzioni nei comandi della manche. Premi **Aggiungi configurazione corrente**. Ripeti per creare da 1 a 50 righe. Per correggere una riga valida premi **Usa**, modifica i comandi e premi **Sostituisci** sulla riga. Se un riferimento manca, imposta direttamente una configurazione valida e sostituisci la riga. Con **↑** puoi anticiparla.
3. Dai un nome e premi **Salva scaletta** prima di iniziare. Per sovrascrivere o eliminare una copia salvata serve una seconda pressione. Le modifiche non salvate si perdono uscendo dalla configurazione. Il server conserva le liste nella serie di partite. Seguono il trasferimento Host, la rivincita e la nuova partita collegata. Il backup completo dei dati le comprende. Per recuperare una lista del vecchio browser scegli **Dal browser** sullo stesso dispositivo e indirizzo, poi salvala.
4. Premi **Usa** sulla riga desiderata. In lobby il totale proposto è il numero di righe. Controlla la disponibilità aggiornata e modifica i valori se necessario. Avvia la manche come al solito. Dopo ogni manche puoi seguire la riga evidenziata, saltarla o scegliere a mano.
5. Per portare la lista in una lobby indipendente, usa **Esporta JSON** e apri il file nella nuova lobby. Controlla l’anteprima e salva se vuoi conservarla. Se un’altra scheda ha cambiato l’archivio, esporta prima la bozza, poi ricarica.

#### Scegliere un modello e giocare tutti

Scegli lingue e livelli prima di aprire un modello. Puoi scegliere Partita veloce (5 manche), Serata tra amici (10), Famiglia (8), Cervelloni (10), Torneo (15) o Serata televisiva (12). I modelli conservano l’ordine delle modalità. Per aumentare la difficoltà nel corso della serata, modifica il livello delle singole manche e premi **Sostituisci**.

Con **Applica lingue e livelli a tutte le manche** estendi la selezione corrente a ogni riga. Verifica i conteggi e le categorie. Un filtro valido per l’italiano potrebbe mancare in inglese. Un esempio di serata è Classic in italiano, Flash in inglese e A tempo con entrambe le lingue. Per quest’ultima corsa servono tre frasi distinte se usi i valori del modello.

In lobby scegli **Senza presentatore** e **Esegui tutta la scaletta**. Controlla l’ordine in **In programma** e premi **AVVIA PARTITA**. Conta la lista in anteprima, anche se non l’hai salvata. Il server ne conserva una copia per la partita in corso. Alla fine arriva la classifica.

Se il filtro offre poche frasi, allargalo, aggiungi altre frasi da **Contenuti** oppure prova **Partita veloce** e spunta **Consenti ripetizioni tra le manche**. Le corse A tempo dei modelli richiedono tre frasi distinte ciascuna. Se cambi le righe, ricontrolla la spunta. Le categorie sovrapposte possono esaurirsi anche dopo il controllo iniziale. Se le risorse finiscono durante la partita automatica, si passa alla classifica con i punti ottenuti.

La scaletta salva le opzioni della manche e i riferimenti ai contenuti. Le frasi e le ruote restano nel catalogo corrente. Le ripetizioni richiedono ancora una scelta esplicita.

Campi comuni a tutte le modalità:

| Campo | Significato |
|---|---|
| **Modalità** | Classic, Lettere nascoste, Flash, Flash Progressive, Scopri e indovina, A tempo; si può cambiare a ogni manche |
| **Lingue delle frasi · livello** | il gruppo di frasi da cui pescare, nella forma "IT · facile (*n* nuove su *N*)": *nuove* sono quelle non ancora uscite in questa partita |
| **Categoria** | **Tutte** oppure una sola categoria (tag) |
| **Manche previste (facoltativo)** | solo nella prima manche: un numero da 1 a 50 che il Board mostra come "Manche *n/N*". È solo un'indicazione: si possono giocare più o meno manche |

**La frase la sceglie il gioco**, a caso, tra quelle nuove con i filtri scelti: l'Host non sceglie la frase e nessuna frase si ripete nella stessa partita. Quando le frasi nuove finiscono compare "Nessuna nuova frase disponibile con i filtri correnti." con due scelte: **Allarga filtri** (toglie la categoria, oppure chiede di scegliere un'altra lingua o difficoltà) e **Consenti ripetizioni** (riusa frasi già uscite).

Campi delle modalità con la ruota (Classic e Lettere nascoste):

| Campo | Significato |
|---|---|
| **Ruota** | quale ruota usare, per esempio "Ruota standard (24 settori)" |
| **Bonus attivi in questa manche** | quali settori bonus della ruota possono uscire; all'inizio sono tutti attivi. I settori non attivi restano visibili sulla ruota ma non escono. La scelta resta bloccata fino alla fine della manche |
| **Lettera già chiamata** | solo in Lettere nascoste ([sezione 10](#10-modalità-lettere-nascoste-hidden-used-letters)) |

Gli altri campi propri di ogni modalità (premi, tempi, caselle) sono descritti nelle sezioni 11–14.

**Chi comincia**: le manche vengono aperte a rotazione, nell'ordine in cui i giocatori sono entrati: la manche 1 dal primo giocatore, la manche 2 dal secondo e così via (saltando chi è in pausa o eliminato).

**Costo vocale**: nel riquadro **Costo vocale** (in lobby, poi nella scheda **Impostazioni**), con − e + a passi di 100 € oppure scrivendo il valore, da 0 a 100.000 €; all'inizio 500 €. Vale per tutti i giocatori e per gli acquisti successivi. "Il costo viene sottratto anche se la vocale non è presente."

**Suggerimenti** (hint): ogni frase può avere dei suggerimenti.

1. L'interruttore nel riquadro **Suggerimenti** (in lobby, poi nella scheda **Suggerimenti**) li attiva o li disattiva; all'inizio sono disattivati. La scelta resta valida anche per le frasi successive finché non la cambi.
2. Con i suggerimenti attivi, a manche avviata la scheda **Suggerimenti** elenca quelli della frase (**Suggerimenti disponibili (x/y)**), con lo stato **Nuovo**, **Selezionato**, **Già usato** o **Disattivato**. Tocca un suggerimento per mostrarlo su Board e telefoni, oppure premi **Casuale** per sceglierne uno nuovo a caso.
   Con **Prossimo in ordine** mostri il primo indizio ancora nuovo dall’alto, saltando quelli disattivati. Se scegli il secondo a mano, il prossimo può essere il primo. **Annulla** ripristina quello precedente e conserva il conteggio degli usi. Su frasi vecchie controlla l’ordine nella lista. Se prepari una frase, metti prima un richiamo sottile, poi un dettaglio e infine un aiuto più preciso.
3. **Nascondi suggerimento** lo toglie dallo schermo. Un suggerimento già usato chiede conferma (**Mostra di nuovo**). Quando sono finiti tutti, **Consenti riuso** ne mostra di nuovo uno a caso.

## 9. Modalità Classic

Durante il giro, il tabellone e il telefono del concorrente inquadrano da vicino gli spicchi intorno al puntatore. Il settore indicato all’arresto corrisponde al risultato deciso dal server. Con movimento ridotto la ruota raggiunge direttamente il risultato.

La modalità con la ruota. Si gioca a turno; il giocatore di turno decide cosa fare.

**Quando sceglie l'azione** (all'inizio del turno, ma anche dopo una consonante trovata, una vocale comprata o un bonus vinto) il giocatore vede **È il tuo turno!** e può:

- **GIRA LA RUOTA**;
- comprare una vocale (riquadro **Vocale**);
- **VOGLIO RISPONDERE**, per dare la soluzione;
- usare un bonus che possiede: **USA JOLLY** oppure **x2 USA ORA** ([sezione 18](#18-bonus-e-inventario)).

**Girare la ruota.** La ruota gira sul Board e si ferma su un settore scelto dal server. Si può girare solo se nella frase restano consonanti nascoste; altrimenti il telefono dice "Nessuna consonante da scoprire: compra una vocale o rispondi."

- Se la ruota si ferma su un **importo** (o sul **Jackpot**), il giocatore deve chiamare una consonante: la tastiera **Scegli una consonante** dice "Ogni lettera presente vale *N* €". Tocca la lettera e conferma con **CHIAMA LA** *lettera*.
  - **La consonante c'è**: tutte le sue caselle si scoprono e il giocatore guadagna importo × numero di caselle, sul saldo della manche. Resta di turno.
  - **La consonante non c'è**: nessun guadagno, il turno passa al giocatore successivo.
  - **La consonante era già stata chiamata**: la tastiera la mostra barrata e avvisa "Lettera già chiamata: perderai lo spin e il turno." Se la si chiama comunque, non si guadagna nulla e il turno passa (non si perdono soldi).
- Se la ruota si ferma su un settore speciale o su un bonus, succede quello che descrive la [sezione 17](#17-ruota-e-settori-speciali).

Una lettera chiamata scopre anche le sue forme accentate (la E scopre anche È ed É). Tra le consonanti ci sono anche J, K, W, X e Y.

**Comprare una vocale.** Nel riquadro **Vocale** il giocatore tocca una vocale (A, E, I, O, U), poi preme **ACQUISTA VOCALE · *costo* €**. Il riquadro mostra **Saldo attuale** e **Costo vocale**.

- Si può comprare solo se il saldo della manche è almeno pari al costo; altrimenti compare **Credito insufficiente**.
- Il costo viene sempre tolto dal saldo della manche. Se la vocale c'è, le sue caselle si scoprono e il giocatore resta di turno; se non c'è, il turno passa.
- Una vocale già usata non si può comprare di nuovo (è disattivata). Quando sono state usate tutte compare "Tutte le vocali sono già state usate."
- Chi ha il bonus **Vocale gratis** vede "Vocale gratis disponibile (*n*)" e il pulsante **USA VOCALE GRATIS**: la vocale non costa nulla e si usa un bonus. Finché il giocatore ha una Vocale gratis, l'acquisto usa sempre quella.

**Rispondere.** Il giocatore di turno preme **VOGLIO RISPONDERE** e dice la frase a voce. Il telefono mostra "Rispondi a voce" e "L'Host sta giudicando la tua risposta."; l'Host vede **Risposta di *nome*** con **CORRETTA** ed **ERRATA**.

- **CORRETTA**: la manche finisce. Il saldo della manche di chi ha indovinato si aggiunge al suo totale; Board e telefoni mostrano la frase completa e **Manche conclusa · Vince *nome***.
- **ERRATA**: il turno passa al giocatore successivo.

Solo chi indovina porta a casa il saldo della manche: i saldi degli altri giocatori **non** finiscono nel totale. Alla manche successiva tutti i saldi ripartono da 0; i totali restano.

**Quando tutte le lettere sono scoperte** la manche non finisce da sola: il telefono dice "Tutte le lettere sono scoperte: rispondi a voce." e resta solo **VOGLIO RISPONDERE**. Serve comunque una risposta giudicata **CORRETTA**.

**Il turno passa** al giocatore successivo nell’ordine della lobby, saltando chi è in pausa o eliminato. Se gioca un solo giocatore attivo, il turno torna a lui.

## 10. Modalità Lettere nascoste (Hidden Used Letters)

Si gioca esattamente come Classic, con una differenza: **le lettere già chiamate non si vedono**.

- Board e telefoni non mostrano l'elenco delle lettere usate, e le tastiere dei giocatori non segnano quelle già chiamate.
- Il Board non dice quale lettera è stata chiamata: si vede solo se sono comparse caselle.
- L'Host invece vede tutto, compreso **Lettere usate**.

I giocatori devono quindi ricordare a memoria le lettere già chiamate. Preparando la manche, l'Host sceglie nel campo **Lettera già chiamata** cosa succede a chi ne ripete una:

| Scelta | Consonante ripetuta | Vocale ripetuta |
|---|---|---|
| **Perdi turno: spin o costo persi, il turno passa** (scelta iniziale) | nessun guadagno, lo spin è perso, il turno passa | si paga il costo (o si usa la Vocale gratis), non si scopre nulla, il turno passa |
| **Avviso: lettera rifiutata, nessuna penalità** | la lettera è rifiutata ("Questa lettera è già stata usata.") e il giocatore ne sceglie un'altra con lo stesso spin | la vocale è rifiutata, non si paga nulla e il giocatore resta di turno |

Tutto il resto (ruota, settori, bonus, risposta, punteggi) funziona come in Classic.

## 11. Modalità Scopri e indovina (Reveal Rounds)

Niente ruota: l'Host scopre le lettere e i giocatori, uno alla volta, hanno pochi secondi per indovinare.

**Preparazione**: nel campo **Premio della manche (€)** l'Host sceglie il premio, da 0 a 100.000 € (all'inizio 1.000 €; 0 = manche senza premio). Il premio è fisso: non scende con il passare dei giri.

**Come si gioca:**

1. La manche parte con la frase tutta coperta e nessuno di turno. Il pannello Host mostra **Prepara il primo giro**.
2. Prima di ogni giro l'Host può scoprire lettere, quante vuole (anche nessuna):
   - **Mostra altre lettere**: tocca una lettera e si scoprono tutte le sue caselle;
   - **Lettera casuale**: il gioco sceglie una lettera ancora nascosta e la scopre;
   - **Scopri una casella (numeri sull'anteprima)**: scegli il numero e premi **SCOPRI LA** *n*; si scopre solo quella casella.
3. In **Tempo per giocatore nel prossimo giro** l'Host sceglie i secondi a testa: 5, 10, 15, 20, 30, oppure **Secondi personalizzati** (da 3 a 300) con **Usa**. Viene proposto il valore usato l'ultima volta (la prima volta 20 secondi).
4. L'Host preme **AVVIA GIRO** *n*. Il giro non parte mai da solo.
5. Nel giro i giocatori provano uno alla volta. Il giocatore di turno vede **TOCCA A TE** con il tempo che scorre; il pannello Host mostra **Tocca a *nome***; Board e Host mostrano anche il timer.
6. Il giocatore preme **VOGLIO RISPONDERE**: il tempo si ferma ("Il tempo è fermo: l'Host sta giudicando la tua risposta.") e dice la risposta a voce. L'Host preme **CORRETTA** o **ERRATA**; può giudicare anche una risposta detta senza premere il pulsante.
7. **ERRATA**, tempo scaduto o **PASSA AL PROSSIMO** (Host): tocca al giocatore successivo del giro, con il tempo pieno. Il tempo avanzato non si recupera.
8. Quando tutti hanno provato il giro finisce (**Fine giro** *n*): l'Host può scoprire altre lettere e avviare il giro successivo. **TERMINA GIRO** chiude il giro in anticipo.
9. **CORRETTA**: il premio va subito al giocatore che ha indovinato (saldo della manche e totale), la manche finisce e la frase compare completa.

Chi apre il giro cambia: il primo giro della manche lo apre il giocatore a cui tocca la manche, ogni giro successivo il giocatore dopo. Il tempo lo tiene il server: scade anche se il telefono del giocatore è spento o scollegato. Chi è in pausa risulta **Fuori giro**.

## 12. Modalità Flash

Niente turni: la frase è coperta, alcune caselle **lampeggiano** per pochi secondi e chi crede di aver capito si prenota.

**Preparazione** (riquadro **Flash**):

| Campo | Valori | All'inizio |
|---|---|---|
| **Caselle per flash** | da 1 a 20 | 5 |
| **Durata del flash (s)** | da 1 a 15 secondi | 3 |
| **Premio della manche (€)** | da 0 a 100.000 € | 1.000 € |

**Come si gioca:**

1. All'avvio della manche il gioco sceglie a caso quali caselle mostrare (sempre le stesse per tutta la manche). La frase non viene mai scoperta del tutto da questi flash.
2. L'Host preme **MOSTRA FLASH**: le caselle scelte compaiono sul Board e sui telefoni per la durata impostata, poi si coprono di nuovo. **RIPETI FLASH** mostra di nuovo le stesse caselle, quante volte l'Host vuole.
3. I telefoni dicono **Prenotati per rispondere!** e "Vince chi si prenota per primo. Premio: *N* €". Chiunque, in qualsiasi momento (anche prima del primo flash), può premere **VOGLIO RISPONDERE**.
4. Vince la prima prenotazione: il flash in corso si chiude subito, il Board mostra **Risponde *nome***, gli altri devono aspettare. Il giocatore dice la risposta a voce.
5. L'Host preme **CORRETTA** o **ERRATA**:
   - **CORRETTA**: il premio va solo a chi ha indovinato (saldo e totale), la manche finisce e la frase compare completa;
   - **ERRATA**: quel giocatore non può più prenotarsi fino al **prossimo flash** (il suo telefono dice **Risposta errata: aspetta il prossimo flash**). Gli altri sì. Il pannello Host elenca gli **Esclusi fino al prossimo flash**; il flash successivo li riammette tutti.

In Flash il pulsante **Passa turno** non serve ed è disattivato.

## 13. Modalità Flash Progressive

Come Flash, ma a **passi**: ogni passo mostra più caselle, mentre il premio **scende**. Chi indovina presto vince di più.

**Preparazione**: **Durata del flash (s)** e l'elenco dei passi. Ogni passo ha **+ caselle** (quante caselle in più mostra) e **Premio (€)**. Con **Aggiungi passo** e **Togli passo** si va da 1 a 6 passi. Il premio di un passo non può superare quello del passo precedente. All'inizio i passi sono tre: +3 caselle per 5.000 €, +2 per 3.000 €, +1 per 1.500 €.

**Come si gioca:**

1. L'Host preme **AVVIA FLASH 1**: si vedono per pochi secondi le caselle del primo passo.
2. Poi **FLASH SUCCESSIVO (2)**, **FLASH SUCCESSIVO (3)**…: ogni passo mostra le sue caselle **più quelle dei passi precedenti**, sempre per pochi secondi. I passi avanzano solo quando lo decide l'Host e ogni passo si mostra una sola volta. Dopo l'ultimo il pulsante diventa **TUTTI I PASSI MOSTRATI** e la manche resta aperta con l'ultimo premio.
3. Il **premio corrente** è quello dell'ultimo passo avviato. **Prima del primo passo il premio corrente è 0 €**: chi indovina subito vince la manche ma non guadagna nulla. Il Board mostra fin dall'inizio tutti i passi con i loro premi ed evidenzia quello in corso; i telefoni mostrano il premio corrente.
4. Ci si prenota con **VOGLIO RISPONDERE** come in Flash. **CORRETTA**: il premio corrente va solo a chi ha indovinato e la manche finisce. **ERRATA**: quel giocatore è escluso fino al **prossimo passo**.

Se tutti i concorrenti attivi hanno sbagliato, il presentatore vede quale comando riapre le prenotazioni. Dopo l’ultimo passo non ci sono altri tentativi. Seleziona **Termina manche** e conferma per chiudere senza vincitore. La soluzione resta nascosta.

## 14. Modalità A tempo (Timed)

Un solo giocatore, il **corridore**, ha un tempo complessivo per indovinare più frasi possibili, mentre le lettere si scoprono da sole.

**Preparazione** (riquadro **Corsa a tempo**):

| Campo | Valori | All'inizio |
|---|---|---|
| **Durata (s)** | da 30 a 600 secondi | 90 |
| **Frasi massime** | da 1 a 20 | 5 |
| **Indizio ogni (s)** | da 2 a 30 secondi | 5 |
| **Punti per frase (€)** | da 0 a 100.000 € | 1.000 € |
| **Tempo bonus (s)** | secondi aggiunti a ogni frase indovinata, da 0 a 60 | 0 |
| **Penalità errata (s)** | secondi tolti per una risposta sbagliata, da 0 a 60 | 5 |
| **Consenti "Passa frase"** | sì / no | sì |
| **Penalità passa frase (s)** | secondi tolti per ogni frase saltata, da 0 a 60 | 5 |

In configurazione, **Frasi nuove con questi filtri** indica quante frasi restano per lingua, difficoltà e categoria. Se sono poche, usa **Imposta il limite a…** per adattare **Frasi massime** a quelle nuove, oppure cambia i filtri. Se non ne resta nessuna, il pulsante di adattamento non compare. Anche consentendo ripetizioni tra manche, la stessa frase non torna nella medesima corsa.

Per avviare una manche A tempo servono almeno tante frasi nuove quante le **Frasi massime** (oppure **Consenti ripetizioni**).

**Prima del via:**

- Corre il giocatore a cui tocca la manche. Per far correre un altro, l'Host preme **Passa turno** prima di avviare il tempo.
- L'Host vede già la prima frase, la categoria e i suggerimenti.
- Board e telefoni **non** vedono ancora frase, caselle e categoria: il Board dice "La frase compare all'avvio del tempo"; il corridore vede **CORRI TU!** e "*s* secondi per un massimo di *n* frasi: l'Host sta per avviare il tempo."; gli altri vedono **Corre *nome***.

**La corsa:**

1. L'Host preme **AVVIA TEMPO** (il tempo non parte mai da solo). Compaiono frase e categoria e parte il cronometro unico della corsa.
2. Ogni pochi secondi (**Indizio ogni**) il gioco scopre una casella a caso; l'ultima casella non viene mai scoperta automaticamente.
3. Il corridore preme **VOGLIO RISPONDERE** e dice la risposta: **il tempo e gli indizi si fermano** finché l'Host non giudica. L'Host può anche giudicare subito una risposta detta a voce, senza fermare il tempo.
4. **CORRETTA**: i **Punti per frase** vanno subito nel saldo e nel totale del corridore, si aggiunge l'eventuale tempo bonus e arriva la frase successiva ("Frase *i* di *N*").
5. **ERRATA**: si perdono i secondi della penalità e si continua sulla stessa frase.
6. **PASSA FRASE (−*n* s)**: il corridore (o l'Host) salta la frase pagando la penalità. La frase saltata non torna più e conta tra le frasi della corsa.
7. Il tempo si ferma durante il giudizio e quando il presentatore mette in pausa la partita.

**Fine della corsa.** La corsa finisce quando il tempo arriva a zero, quando una penalità lo esaurisce, dopo l'ultima frase, quando non ci sono più frasi nuove, se l'Host preme **Termina manche** o se il corridore viene disabilitato. Il pannello Host indica il motivo: **Tempo scaduto**, **Frasi terminate**, **Tempo esaurito dalla penalità**, **Frasi disponibili esaurite**, **Corsa terminata dall'Host**, **Il corridore non è più attivo**. Il riepilogo dice quante frasi sono state risolte e quanti punti sono stati guadagnati; i punti guadagnati restano sempre. Una manche A tempo non ha un "vincitore".

**Riservatezza**: le frasi non risolte (saltate, a tempo scaduto o interrotte) non vengono mai mostrate a Board e giocatori; compaiono solo quelle risolte ("Risolta: …"). Se l'Host termina la manche **prima** di **AVVIA TEMPO**, la corsa non conta e la frase preparata torna disponibile.

## 15. Rispondere a una frase

Con conduzione manuale la risposta si dà **a voce** e la giudica l'Host, che vede la soluzione.

1. Il giocatore preme **VOGLIO RISPONDERE** sul telefono.
2. Il gioco entra in attesa del giudizio: il Board indica chi sta rispondendo (per esempio "*nome* risponde a voce: attesa del giudizio"), gli altri non possono intervenire e, nelle modalità con il tempo, il tempo si ferma.
3. Il giocatore dice la frase ad alta voce.
4. L'Host confronta la risposta con la soluzione e preme **CORRETTA** o **ERRATA**. Un giudizio premuto due volte, o arrivato quando la situazione è già cambiata, non viene applicato due volte.

| Modalità | Chi può rispondere | **CORRETTA** | **ERRATA** |
|---|---|---|---|
| Classic, Lettere nascoste | solo il giocatore di turno, quando non sta chiamando una consonante | la manche finisce; il saldo della manche del vincitore va nel suo totale | il turno passa |
| Scopri e indovina | il giocatore di turno nel giro | premio fisso al vincitore; la manche finisce | tocca al giocatore successivo del giro |
| Flash, Flash Progressive | chiunque, il primo che si prenota | premio corrente al vincitore; la manche finisce | quel giocatore aspetta il flash o il passo successivo |
| A tempo | solo il corridore | punti per frase subito; frase successiva | penalità di tempo; stessa frase |

In Classic e Lettere nascoste l'Host giudica solo dopo **VOGLIO RISPONDERE**. In Scopri e indovina e in A tempo può giudicare anche una risposta detta a voce senza il pulsante.

Quando una risposta è **CORRETTA** (in tutte le modalità tranne A tempo, dove si passa alla frase successiva) Board e telefoni mostrano la frase completa. Se invece l'Host termina la manche con **Termina manche**, la frase non viene mostrata.

## 16. Punteggi

Ogni giocatore ha due numeri:

- il **saldo della manche** (in grande sul Board e in alto sul telefono): quanto ha accumulato nella manche in corso;
- il **Totale**: il punteggio della partita.

All'inizio di ogni manche tutti i saldi tornano a 0; i totali restano. I punteggi sono in euro di gioco (€), senza valore reale.

| Modalità | Come si guadagna | Quando arriva nel totale |
|---|---|---|
| Classic, Lettere nascoste | consonanti trovate (importo × caselle); le vocali costano | solo con la risposta **CORRETTA**, e solo per chi ha indovinato. Il saldo degli altri non va nel totale |
| Scopri e indovina | premio fisso della manche | subito, con la risposta **CORRETTA** |
| Flash | premio fisso della manche | subito, con la risposta **CORRETTA** |
| Flash Progressive | premio del passo in corso (0 € prima del primo passo) | subito, con la risposta **CORRETTA** |
| A tempo | punti fissi per ogni frase risolta (la velocità non cambia i punti) | subito, a ogni frase risolta |

Settori che tolgono punti (solo nelle modalità con la ruota):

- **Bancarotta**: il saldo della manche torna a 0; il totale resta.
- **Bancarotta totale**: tornano a 0 sia il saldo della manche sia il totale.
- Lo **Scudo** protegge automaticamente da entrambe.

**Termina manche** non assegna premi e non porta nessun saldo nel totale; in A tempo i punti già guadagnati restano.

**Correzioni**: se serve, l'Host corregge a mano il saldo e il totale di un giocatore (scheda **Giocatori** → **Punteggio**, [sezione 19](#19-gestione-dei-giocatori-da-host)).

## 17. Ruota e settori speciali

La ruota si usa in Classic e Lettere nascoste. Il risultato lo decide il server; il Board mostra l'animazione della ruota che gira ("La ruota sta girando…") e si ferma sul settore uscito. Le ruote si creano e si modificano nei **Contenuti** ([sezione 20](#20-gestire-frasi-suggerimenti-e-ruote--contenuti)).

Il catalogo incluso propone **Ruota standard** con 24 settori, tutti e quattro i bonus, entrambe le bancarotte e un Jackpot da 2.000 €. Per la configurazione originale scegli **Ruota classica da 8**. Se hai già salvato le tue ruote, il gioco conserva il catalogo locale. Per aggiornarlo esporta prima una copia e importa i file desiderati da `examples/wheels` verificando i conflitti nell’anteprima. Sostituire `standard` rimpiazza le eventuali personalizzazioni di quella ruota.

| Settore | Cosa succede | Turno | Punti e bonus |
|---|---|---|---|
| **Importo** (per esempio 500) | si chiama una consonante | resta se la consonante c'è, passa se non c'è | + importo × caselle scoperte |
| **Jackpot** | come un importo, con il valore fissato nella ruota | come un importo | + valore × caselle scoperte |
| **Bancarotta** | nessuna consonante | passa | saldo della manche a 0 (salvo Scudo) |
| **Bancarotta totale** | nessuna consonante | passa | saldo della manche e totale a 0 (salvo Scudo) |
| **Passa turno** | nessuna consonante | passa | nessun effetto |
| **Jolly**, **Scudo**, **Vocale gratis**, **x2** (bonus) | il giocatore vince quel bonus | resta: può girare o fare un'altra azione | +1 bonus nell'inventario |

Sui settori bonus:

- ogni settore bonus si vince **una sola volta per manche**: dopo, resta sulla ruota con il segno ✓ e non esce più fino alla manche successiva;
- i bonus non attivi in quella manche restano sulla ruota con il segno ✕ e non escono;
- nel pannello Host ogni settore bonus risulta **Disponibile**, **Non attivo** o **Già assegnato**.

## 18. Bonus e inventario

I bonus vinti sulla ruota finiscono nell'inventario del giocatore, **I tuoi bonus**, visibile solo a lui (con le schede **Tutti** e **Disponibili**). Restano per tutta la partita, anche nelle manche successive, finché non vengono usati; se ne possono avere più di uno dello stesso tipo, e accanto al bonus compare quanti se ne hanno.

| Bonus | Come si usa | Effetto |
|---|---|---|
| **Scudo** | automaticamente, senza conferma | quando la ruota si ferma su **Bancarotta** o **Bancarotta totale** si consuma uno Scudo e non si perde nulla; il turno passa comunque. Non protegge da Passa turno, da una lettera assente o da una risposta sbagliata |
| **Jolly** | **USA JOLLY**, quando si sceglie l'azione | le caselle ancora coperte vengono numerate da sinistra a destra (**Jolly: scegli una tessera**). Il giocatore tocca un numero e conferma con **SCOPRI LA** *n*, oppure dice il numero all'Host, che lo conferma con **CONFERMA LA** *n*. Si scoprono quella casella e tutte le caselle con la stessa lettera, che conta come usata. Nessun guadagno, nessun costo; si resta di turno. **ANNULLA IL JOLLY** torna indietro senza consumarlo |
| **Vocale gratis** | comprando una vocale: **USA VOCALE GRATIS** | la vocale non costa nulla; per il resto vale come una vocale comprata (se non c'è, il turno passa) |
| **Moltiplicatore x2** | **x2 USA ORA**, prima di girare | il telefono dice "x2 Moltiplicatore attivo: gira la ruota" e l'unica azione è girare. Se la ruota si ferma su un importo o sul Jackpot, la consonante vale **il doppio** e il Moltiplicatore si consuma (anche se la consonante non c'è). Se si ferma su un bonus, il x2 resta attivo e si gira ancora. Se si ferma su una Bancarotta o su Passa turno, il x2 non si consuma e torna nell'inventario |

Se l'Host passa il turno, mette in pausa il giocatore o termina la manche mentre il x2 è attivo, il x2 torna nell'inventario; se però la ruota si era già fermata su un importo, il x2 si consuma senza guadagno. Un bonus posseduto si può usare anche in una manche in cui quel tipo di bonus non è attivo sulla ruota.

## 19. Gestione dei giocatori da Host

Nella lobby (sotto **Giocatori**) e durante la partita (scheda **Giocatori**) ogni giocatore ha questi comandi:

| Comando | Effetto |
|---|---|
| **Rinomina** | cambia il nome (**Rinomina giocatore**, **Salva**); valgono le stesse regole dell'ingresso |
| **Disabilita** | mette il giocatore in pausa: resta nella partita con i suoi punti, ma viene saltato nei turni e non può giocare. Il suo telefono dice **Sei disabilitato**. Se era il suo turno, il turno passa al successivo |
| **Riattiva** | lo rimette in gioco |
| **Elimina** | lo toglie definitivamente dalla partita, dopo la conferma **Eliminare il giocatore?**: non può più rientrare. Il suo telefono dice **Sei stato eliminato** |
| **Punteggio** | solo a partita avviata: **Correggi punteggio** con **Saldo manche (€)** e **Totale partita (€)**, poi **Salva** (sono ammessi anche valori negativi) |

Il giocatore di turno ha il segno **Di turno**. Board e telefoni segnalano chi è **Disconnesso** (telefono spento o fuori rete): un giocatore disconnesso resta in gioco. In Classic e Lettere nascoste il suo turno lo aspetta finché l'Host non lo passa con **Passa turno**; nelle modalità con il tempo il tempo scorre comunque.

**Passa turno** (barra in basso): passa il turno al giocatore successivo.

- In Classic e Lettere nascoste è disponibile durante tutta la manche, se c'è almeno un altro giocatore attivo.
- In Scopri e indovina passa al giocatore successivo del giro.
- In A tempo serve solo prima di **AVVIA TEMPO**, per cambiare corridore.
- In Flash e Flash Progressive non è disponibile.

**Annulla** (barra in basso): annulla l'ultima impostazione o correzione dell'Host, indicata sotto il pulsante ("Annulla: *azione*"). Si possono annullare solo:

- il cambio del **Costo vocale**;
- l'attivazione o disattivazione dei **Suggerimenti** e la scelta del suggerimento mostrato;
- un **Passa turno** in Classic e Lettere nascoste;
- una correzione del **Punteggio**.

Premendo di nuovo si torna ancora più indietro. Non si annullano le azioni di gioco (giri di ruota, lettere, vocali, bonus, giudizi) né le operazioni sui giocatori. L'avvio o la fine di una manche, una risposta **CORRETTA** e un cambio di frase in A tempo chiudono le possibilità di annullare quello che c'era prima.

**Termina manche** (scheda **Manche**): chiude la manche in corso dopo la conferma **Terminare la manche?** ("La manche viene chiusa così com'è; poi potrai avviarne una nuova."). Non ci sono vincitori né premi e la frase non viene mostrata; in A tempo i punti già guadagnati restano.

## 20. Gestire frasi, suggerimenti e ruote — Contenuti

La pagina **Contenuti** è l'editor delle frasi, dei loro suggerimenti e delle ruote.

### Aprire l'editor

L'editor mostra tutte le soluzioni, per questo è protetto.

- **Senza password** (situazione iniziale): si apre solo dal computer che esegue il gioco, all'indirizzo `http://localhost:3000/contenuti` stampato all'avvio (oppure con il pulsante **Contenuti** della pagina iniziale aperta su quel computer). Dagli altri dispositivi compare **Solo dal computer del gioco**.
- **Con la password**: chi gestisce l'installazione imposta `SCATTAFRASE_EDITOR_PASSWORD` (almeno 10 caratteri) nel file `config.env` della directory dati e riavvia il gioco (vedi [INSTALL.md](INSTALL.md#5-la-directory-dati)). Da quel momento l'editor si apre da qualunque dispositivo della rete, compreso il computer del gioco, con **Accesso all'editor**: scrivi la **Password** e premi **ACCEDI**. **ESCI** chiude l'accesso. L'accesso scade dopo 2 ore di inattività (al massimo dopo 12 ore) e a ogni riavvio del server.

Essere Host non dà accesso all'editor: sono due cose separate.

L'editor ha quattro schede: **Frasi**, **Ruote**, **Import/Export**, **Backup**.

L'editor mostra le frasi ufficiali incluse nel gioco insieme alle tue. Le frasi ufficiali non vengono copiate: la cartella dati conserva solo le tue modifiche e i tuoi contenuti (vedi «Pubblico, cataloghi e contenuti personali»).

### Frasi e suggerimenti

Una nuova installazione include i cataloghi ufficiali: 3.000 frasi italiane (1.050 facili, 1.350 medie, 600 difficili), 1.000 inglesi, 600 spagnole, 600 francesi, 600 tedesche e 1.500 Junior. Per un archivio personale segui [la procedura di aggiornamento](OPERATIONS.md#catalogo-italiano-v4). Ricorda che in una partita ogni frase esce una sola volta e che una manche **A tempo** richiede almeno tante frasi nuove quante le **Frasi massime** impostate.

- L'elenco **Frasi (N)** si filtra per **Lingua e difficoltà** e si cerca con **Cerca** (testo, tag o identificativo).
- **Nuova frase** apre il modulo:
  - **Lingua** e **Difficoltà**: gruppi liberi (per esempio `it` e `facile`), in minuscolo, con cifre, `_` o `-`; si possono crearne di nuovi;
  - **Testo (la soluzione)**: al massimo 200 caratteri, e deve stare nel tabellone (4 righe da 20 caselle); una frase che non ci sta viene rifiutata;
  - **Tag (categorie, separate da virgola)**: almeno una; sono le categorie che l'Host sceglie nel campo **Categoria**;
  - **Suggerimenti (n/10)**: fino a 10 suggerimenti, aggiunti con **Aggiungi suggerimento**; ognuno ha la casella **Abilitato** (un suggerimento disabilitato resta salvato ma non si mostra);
  - **Frase abilitata (estraibile nelle partite)**: togliendo la spunta la frase resta nell'elenco ma non esce più nelle partite;
  - **Note (facoltative, mai mostrate in gioco)**.
- **Salva** conferma, **Annulla** chiude senza salvare.
- **Modifica** cambia una frase esistente. Cambiando **Lingua** o **Difficoltà** la frase si sposta in quel gruppo con lo stesso identificativo, quindi non risulta "nuova" in una partita in cui è già uscita.
- Il cestino elimina una frase dopo la conferma **Eliminare la frase?**. Prima viene salvato un backup; l'identificativo eliminato non viene più riutilizzato.

### Ruote

- **Nuova ruota** chiede **Identificativo (non si potrà cambiare)**, **Nome** e **Settori in ordine** (fino a 64), aggiunti con **Aggiungi settore**. Tipi di settore: **Importo** (da 0 a 1.000.000 €), **Jackpot**, **Bancarotta**, **Bancarotta totale**, **Passa turno** e i bonus **Jolly**, **Scudo**, **Vocale gratis**, **Moltiplicatore x2**.
- **Modifica** cambia nome e settori.
- La **ruota standard** e l'**ultima ruota utilizzabile** sono protette e non si possono eliminare.

### Import ed Export

- **Esporta**: **Scarica scattafrase-content.json** crea un unico file con tutte le frasi, i suggerimenti e le ruote. Il file non contiene password né partite.
- **Importa**: **Scegli il file** (un pacchetto esportato, un file di frasi di una lingua e difficoltà, oppure una ruota), poi **Anteprima**. Per un file di frasi si scelgono **Lingua di destinazione** e **Difficoltà di destinazione**. Nulla cambia finché non confermi.
  - L'anteprima conta frasi e ruote nuove e già presenti. Se anche un solo elemento non è valido compare "Import rifiutato: nessuna modifica. Correggi il file e riprova." con l'elenco degli errori: l'import è tutto o niente.
  - Se alcuni identificativi esistono già, si sceglie una volta per tutto l'import: **MANTIENI ESISTENTI** (gli elementi già presenti restano come sono) oppure **SOSTITUISCI** (vengono sostituiti da quelli del file).
  - **Importa** e la conferma **Confermi l'import?** applicano l'import; prima viene salvato un backup.

### Backup e ripristino dei contenuti

- Prima di ogni modifica, eliminazione o import l'editor salva automaticamente un backup di frasi e ruote; restano gli ultimi 20.
- La scheda **Backup** li elenca per data. **Ripristina** e la conferma **Ripristinare questo backup?** riportano frasi e ruote a quel momento; lo stato attuale viene prima salvato in un nuovo backup.
- Questi backup riguardano solo i contenuti: per le partite e per un backup completo vedi la [sezione 25](#25-backup-e-sicurezza-dei-dati).

### Quando valgono le modifiche

Le modifiche valgono subito per le **manche successive**, anche a partita in corso. Una manche già avviata non cambia: tiene la sua frase, i suoi suggerimenti e la sua ruota. Fa eccezione A tempo: le frasi successive della corsa vengono scelte al momento, quindi possono già venire dai contenuti aggiornati.

Se un salvataggio non riesce l'editor lo dice e i contenuti restano com'erano. Se un altro dispositivo ha modificato la stessa cosa nel frattempo compare "Contenuto modificato altrove: ricarica." e nulla viene sovrascritto.

## 21. Prima partita — guida passo-passo

Esempio: il gioco è installato su un computer (o su un Raspberry Pi), il Board va su una TV con browser, l'Host usa un portatile e giocano in tre, Anna, Bruno e Carla, ognuno con il proprio telefono. Tutti sono collegati allo stesso Wi-Fi.

**Prima della serata** verifica in **Contenuti** la disponibilità per ogni filtro (almeno una per ogni manche che vuoi giocare; vedi la [sezione 20](#20-gestire-frasi-suggerimenti-e-ruote--contenuti)).

1. **Avvia ScattaFrase.** Sul server esegui `./bootstrap/start.sh` e annota gli indirizzi **Host**, **Board** e **Join** (sezione 3).
2. **Apri il Board.** Sul browser della TV apri l'indirizzo **Board** e lascialo aperto: aspetta il codice della partita.
3. **Apri l'Host.** Sul portatile apri l'indirizzo **Host**: compare **Nuova partita**.
4. **Crea la partita.** Premi **CREA PARTITA**. Compaiono il codice (per esempio `K7MPQ2`), il QR e il link. Sulla TV scrivi il codice nel campo **Codice partita** e premi **Apri lobby**: il Board mostra il QR. Metti il Board a schermo intero.
5. **Fai entrare i giocatori.** Anna, Bruno e Carla inquadrano il QR sulla TV, scrivono il proprio nome e premono **ENTRA**. I nomi compaiono sul Board e nel pannello Host. Entrano in quest'ordine: Anna, Bruno, Carla.
6. **Scegli Classic.** Nel riquadro **Configura la partita** lascia **Modalità** su **Classic**, scegli **Lingue delle frasi · livello** e lascia **Categoria** su **Tutte**. Se vuoi, scrivi 3 in **Manche previste (facoltativo)**.
7. **Prepara la prima manche.** Controlla **Ruota** e **Bonus attivi in questa manche**. Più in basso controlla il **Costo vocale** (500 €) e, se vuoi usare i suggerimenti, attiva l'interruttore **Suggerimenti**.
8. **Avvia.** Premi **AVVIA PARTITA**. Il Board passa al tabellone con la frase coperta e la categoria; il pannello Host mostra la scheda **Manche** con la **Soluzione (solo Host)**. Tocca ad Anna, la prima entrata: il suo telefono dice **È il tuo turno!**
9. **Gira la ruota.** Anna preme **GIRA LA RUOTA**. Sulla TV la ruota gira e si ferma, per esempio, su **500**.
10. **Scegli una consonante.** Il telefono di Anna mostra **Scegli una consonante** ("Ogni lettera presente vale 500 €"). Anna tocca la R e preme **CHIAMA LA R**. La R compare due volte: Anna guadagna 1.000 € e resta di turno.
11. **Compra una vocale.** Anna tocca la A nel riquadro **Vocale** e preme **ACQUISTA VOCALE · 500 €**. Le A si scoprono; il saldo di Anna scende a 500 € e lei resta di turno.
12. **Rispondi.** Anna crede di aver capito: preme **VOGLIO RISPONDERE** e dice la frase ad alta voce.
13. **L'Host giudica.** Sul portatile compare **Risposta di Anna**. L'Host confronta con la soluzione e preme **CORRETTA** (o **ERRATA**: in quel caso il turno passa a Bruno e si continua).
14. **Fine della manche.** Con **CORRETTA** il Board mostra la frase completa e **Manche conclusa · Vince Anna**; i 500 € di saldo di Anna vanno nel suo **Totale**.
15. **Manche successiva.** Nella scheda **Manche** compare **Prossima manche (2)**. Controlla le scelte e premi **AVVIA MANCHE 2**: tutti i saldi ripartono da 0, i totali restano, e questa volta apre Bruno.

**Cambiare modalità.** Ogni manche può avere una modalità diversa: nel riquadro **Prossima manche** scegli un'altra **Modalità**, compila i campi che compaiono e premi **AVVIA MANCHE**. Per esempio:

- **Lettere nascoste**: scegli anche **Lettera già chiamata**;
- **Scopri e indovina**: imposta il **Premio della manche (€)**, poi a manche avviata scopri qualche lettera, scegli i secondi e premi **AVVIA GIRO 1**;
- **Flash**: a manche avviata premi **MOSTRA FLASH** e aspetta le prenotazioni;
- **Flash Progressive**: a manche avviata premi **AVVIA FLASH 1**, poi **FLASH SUCCESSIVO** quando vuoi;
- **A tempo**: controlla chi corre (cambialo con **Passa turno** se serve) e premi **AVVIA TEMPO**.

## 22. Esempi pratici delle modalità

**Classic.** La frase è un proverbio. Bruno gira, esce 700: chiama la T, che c'è tre volte, e incassa 2.100 €. Rigira: Bancarotta. Il saldo torna a 0 e il turno passa a Carla. Carla gira, esce il Jolly: lo vince e resta di turno. Ha capito la frase: preme **VOGLIO RISPONDERE**, la dice, l'Host preme **CORRETTA**. Carla vince la manche, ma il suo saldo era 0 €: nel totale non entra nulla. A volte conviene accumulare qualcosa prima di rispondere.

**Lettere nascoste.** Stessa partita, ma sul Board non c'è l'elenco delle lettere usate. Anna chiama la S senza ricordare che Bruno l'aveva già chiamata due turni prima: con la regola **Perdi turno** perde lo spin e il turno; con **Avviso** il gioco le dice "Questa lettera è già stata usata." e lei ne sceglie un'altra. Conta la memoria, oltre alla fortuna.

**Scopri e indovina.** Premio 2.000 €. L'Host scopre la E e la A, sceglie 10 secondi e avvia il giro. Tocca a Carla: non la sa, il tempo scade. Anna prova "Chi va piano va sano e lontano", ma l'Host preme **ERRATA**. Bruno non risponde e il suo tempo scade. Fine giro: l'Host scopre una casella e avvia il giro 2, che questa volta apre Anna: indovina e vince i 2.000 €.

**Flash.** La frase è coperta. L'Host preme **MOSTRA FLASH**: per tre secondi compaiono cinque caselle sparse, poi spariscono. Nessuno si prenota; l'Host preme **RIPETI FLASH**. Anna si prenota per prima, sbaglia ed è esclusa fino al flash successivo. Al flash dopo Carla si prenota e indovina: vince il premio.

**Flash Progressive.** Passo 1: tre caselle, premio 5.000 €. Nessuno osa. Passo 2: due caselle in più, premio 3.000 €. Bruno si prenota e sbaglia: è fuori fino al passo 3. Passo 3: un'altra casella, premio 1.500 €. Anna indovina e prende 1.500 €. Chi rischia prima vince di più, ma un errore costa l'esclusione da quel passo.

**A tempo.** Corre Carla: 90 secondi, al massimo 5 frasi, una casella scoperta ogni 5 secondi. L'Host preme **AVVIA TEMPO**. Carla indovina la prima frase dopo 20 secondi (+1.000 €), sbaglia la seconda (−5 secondi), poi la salta con **PASSA FRASE** (−5 secondi), indovina la terza. Il tempo finisce durante la quarta: Carla chiude con 2 frasi risolte e 2.000 € in più. Le frasi saltate o non risolte restano segrete.

## 23. Problemi comuni

| Problema | Cosa controllare |
|---|---|
| Il telefono non apre la pagina Join o il QR | Il telefono deve essere nello **stesso Wi-Fi** del server (non sulla rete mobile, non su una rete "ospiti" che isola i dispositivi). Prova ad aprire a mano l'indirizzo **Join** stampato all'avvio. Se il pannello Host mostra "Nessuna rete locale rilevata", il server non è in rete. Firewall: [INSTALL.md](INSTALL.md#firewall-e-rete) |
| Il QR non si apre | Inquadralo con la fotocamera e tocca il link proposto; in alternativa apri l'indirizzo **Join** e digita il codice. Se il QR apre un indirizzo che il telefono non raggiunge (per esempio un nome del computer sconosciuto ai telefoni), chi gestisce l'installazione può impostare `SCATTAFRASE_PUBLIC_URL` ([INSTALL.md](INSTALL.md#5-la-directory-dati)) |
| Il Board non si collega o resta sulla richiesta del codice | Controlla il codice (6 caratteri, sopra il QR nel pannello Host). Se compare "Partita non trovata o non più disponibile." il codice è sbagliato. Se la TV non raggiunge l'indirizzo, vale quanto detto per i telefoni |
| "Server non raggiungibile" o "Connessione persa: riconnessione in corso…" | Il server è fermo o il dispositivo è uscito dalla rete. Riavvia il gioco sul server (sezione 3): le pagine si ricollegano da sole, oppure ricaricale |
| La pagina si apre ma resta su "Connessione in corso…" | Apri il gioco con l'indirizzo stampato all'avvio (l'IP del server), con `localhost` sul server stesso o con il nome del computer. Con un altro nome di rete (per esempio uno assegnato dal router) la connessione viene rifiutata per sicurezza, a meno che chi gestisce l'installazione non imposti quell'indirizzo in `SCATTAFRASE_PUBLIC_URL` |
| Un giocatore ha ricaricato la pagina | Nessun problema: riaprendo il link dallo stesso browser torna nella partita con i suoi punti |
| Un giocatore ha cambiato telefono o browser | Usa **Riprendi su questo dispositivo** e chiedi al presentatore il trasferimento (sezione 6) |
| La pagina Host è stata ricaricata | Nessun problema: dallo stesso browser si torna alla stessa partita |
| "La partita è già iniziata." | Chiedi al presentatore di aprire gli ingressi fra due manche. In una rivincita serve anche l’invito. |
| "Questo nome è già usato in questa partita." | Scegli un altro nome (maiuscole e minuscole non contano) |
| "La partita è appena cambiata: controlla e riprova." | Qualcun altro ha agito nello stesso momento: guarda la situazione aggiornata e ripeti l'azione se serve |
| L'editor **Contenuti** dice **Solo dal computer del gioco** | Senza password l'editor si apre solo dal server, all'indirizzo `http://localhost:3000/contenuti`. Per usarlo da altri dispositivi serve la password dell'editor (sezione 20) |
| Password dell'editor dimenticata, o "Password non corretta." | La password è nel file `config.env` della directory dati sul server: chi gestisce l'installazione può leggerla o cambiarla (almeno 10 caratteri) e riavviare il gioco. Dal computer del gioco l'editor chiede comunque la password, se è configurata |
| L'accesso all'editor è scaduto | Dopo 2 ore di inattività, dopo 12 ore o dopo un riavvio del server bisogna accedere di nuovo |
| Il Board non è a schermo intero | Usa lo schermo intero del browser (sui computer **F11**). Sul Raspberry Pi: [OPERATIONS.md](OPERATIONS.md#7-board-a-schermo-intero-sullhdmi-del-raspberry-pi) |
| Non si sente nessun suono | Attiva gli effetti sul Board, verifica il volume del cursore e del televisore. Se il browser blocca l’audio puoi continuare a giocare. |
| Il server è stato riavviato durante una partita | Partita, giocatori, punteggi, bonus e manche in corso sono salvati: dopo il riavvio le pagine si ricollegano. I tempi in corso (Scopri e indovina, Flash, A tempo) continuano a contare anche a server spento, quindi possono risultare già scaduti |
| "Nessuna nuova frase disponibile con i filtri correnti." | Le frasi di quel gruppo sono finite in questa partita: **Allarga filtri**, **Consenti ripetizioni**, oppure aggiungi frasi dai **Contenuti** |
| "Serve almeno un giocatore attivo." | Per avviare serve almeno un giocatore entrato e non in pausa |

Per problemi di installazione, avvio, porta occupata, directory dati: [INSTALL.md](INSTALL.md#9-risoluzione-dei-problemi). Per backup, ripristino e aggiornamenti: [OPERATIONS.md](OPERATIONS.md).

## 24. Fine partita / fine sessione

Dopo la fine di una manche puoi continuare con **Prossima manche**. Il numero di manche previste resta indicativo. Per concludere, controlla i totali nella scheda dei giocatori, poi nella scheda **Manche** premi **Termina partita** e **Conferma classifica**. La scelta è definitiva. **Termina manche** da solo lascia aperta la partita.

Il tabellone e i telefoni mostrano i totali già acquisiti. Due giocatori a 900 € precedono un giocatore a 700 € con i posti 1°, 1°, 3°. Chi è disabilitato conserva la posizione. Gli eliminati sono elencati a parte.

- **Rivincita** apre una lobby riservata. Chiedi ai concorrenti di premere **Accetta rivincita** sulla classifica dal browser con cui hanno giocato. Rientrano con lo stesso nome, attivi, senza punti né bonus. Gli eliminati restano esclusi. Sul Board scegli **Apri il tabellone della rivincita**. Aspetta che tutti abbiano aderito prima di avviare il gioco.
- **Nuova partita** crea una lobby aperta con un nuovo codice dallo stesso browser. Sceglila se cambiano i partecipanti o qualcuno ha perso la sessione. Apri il nuovo link del Board e fai scansionare il nuovo QR.

Il presentatore può aprire **Storico partite** dalla lobby, dalle impostazioni in partita o dalla classifica. Troverà le ultime 50 partite concluse della stessa serie, incluse le rivincite e le nuove partite aperte dalla classifica. Ogni voce mostra data, numero di manche, posizioni, totali ed eliminati. Una partita abbandonata prima della conferma rimane fuori dallo storico. Il server conserva i risultati senza scadenza automatica. Solo la sessione Host della serie può consultarli.

## 25. Backup e sicurezza dei dati

- Partite, giocatori, punteggi, frasi e ruote sono **salvati sul server** e restano dopo uno spegnimento o un riavvio.
- In un'installazione normale tutti i dati stanno in una **directory dati** separata dalla cartella del gioco (su macOS `~/Library/Application Support/scattafrase`, su Linux e Raspberry Pi OS `~/.local/share/scattafrase`). Per questo un aggiornamento sostituisce il gioco senza toccare i dati.
- C'è un comando per il **backup completo** dei dati e uno per verificarlo. Prima di ogni aggiornamento del database il gioco crea da solo un backup completo.
- Il **ripristino** di un backup completo si fa **a server fermo**.
- L'editor **Contenuti** ha in più i suoi backup automatici di frasi e ruote (sezione 20).

Comandi e procedure: [OPERATIONS.md](OPERATIONS.md#2-backup-completo-dei-dati) (backup, ripristino, aggiornamento, rollback); posizione e contenuto della directory dati: [INSTALL.md](INSTALL.md#5-la-directory-dati).

## 26. Uso offline

- Per **giocare** non serve Internet: server, TV e telefoni comunicano solo nella **rete locale**. Pagine, font e immagini arrivano dal server.
- La rete locale però serve: tutti i dispositivi devono essere collegati allo stesso router o access point (Wi-Fi o cavo). "Senza Internet" non vuol dire "senza rete".
- Un router senza collegamento a Internet va benissimo, purché i dispositivi si vedano tra loro.
- Internet serve solo per l'**installazione** (e per gli aggiornamenti), per scaricare i componenti necessari: vedi [INSTALL.md](INSTALL.md).

## 27. Raspberry Pi

ScattaFrase è pensato anche per un **Raspberry Pi 4 o Pi 5** con **Raspberry Pi OS a 64 bit** (arm64), collegato alla TV con un cavo HDMI: il Pi fa da server e, nel browser del suo desktop a schermo intero, mostra il Board. Host e giocatori usano i telefoni.

- È una piattaforma prevista: la versione per Linux arm64 è stata provata su un computer ospitato e in contenitore. **Su un Raspberry Pi fisico la 2.3.0-rc.1 non è ancora stata provata.**
- Non sono supportati Raspberry Pi OS a 32 bit, i Pi 3 e i modelli precedenti.
- Installazione sul Pi: [INSTALL.md](INSTALL.md#7-raspberry-pi-pi-4-pi-5).
- Avvio automatico del server all'accensione (systemd, facoltativo): [OPERATIONS.md](OPERATIONS.md#6-avvio-automatico-con-systemd-opzionale-linux-e-raspberry-pi-os). Il servizio avvia solo il server, non il browser.
- Board a schermo intero sull'HDMI del Pi: [OPERATIONS.md](OPERATIONS.md#7-board-a-schermo-intero-sullhdmi-del-raspberry-pi).

## 28. Limitazioni note rilevanti per l'utente

- Dopo **AVVIA PARTITA** i nuovi ingressi richiedono l’apertura esplicita dell’Host tra due manche.
- La frase di ogni manche la sceglie il gioco a caso: l'Host non può sceglierla.
- Con il catalogo V4 scegli **Prossimo in ordine** per passare dal primo al quarto aiuto. In A tempo un filtro con poche frasi può esaurirsi prima del limite scelto (il catalogo ha almeno 20 frasi per ogni combinazione di categoria e livello). Riduci il limite o amplia il filtro.
- Le **Manche previste** sono solo un'indicazione sul Board.
- Imposta separatamente le [lingue dello schermo e delle frasi](#lingue-dello-schermo-e-delle-frasi).
- Un solo server alla volta può usare la stessa directory dati.
- Raspberry Pi fisico non ancora provato; Windows provato su un computer ospitato con Windows Server, non su un PC Windows 10/11; macOS su Intel provato solo su un computer ospitato, non su un Mac fisico ([INSTALL.md](INSTALL.md#piattaforme)).

## 29. Glossario

| Termine | Significato |
|---|---|
| **Host** | chi conduce la partita, dal pannello Host; vede la soluzione e giudica le risposte |
| **Board** | il tabellone sulla TV, uguale per tutti e in sola lettura |
| **Player** (giocatore) | chi gioca dal proprio telefono |
| **Server** | il computer o Raspberry Pi su cui gira ScattaFrase |
| **Lobby** | la fase iniziale in cui i giocatori entrano, prima di **AVVIA PARTITA** |
| **Codice partita** | i 6 caratteri che identificano la partita, mostrati sul Board e nel pannello Host insieme al QR |
| **Manche** | un round: una frase da indovinare, con una modalità |
| **Turno** | il momento in cui tocca a un giocatore agire |
| **Giro** | in Scopri e indovina, un passaggio in cui ogni giocatore ha il suo tempo per rispondere |
| **Corridore** | in A tempo, il giocatore che corre contro il tempo |
| **Saldo della manche** | quanto un giocatore ha accumulato nella manche in corso |
| **Totale** | il punteggio della partita |
| **Hint** (suggerimento) | un aiuto testuale che l'Host può mostrare per la frase in corso |
| **Buzz** (prenotazione) | in Flash e Flash Progressive, premere **VOGLIO RISPONDERE** per primi |
| **Flash** | l'apparizione per pochi secondi di alcune caselle della frase |
| **Jackpot** | settore della ruota che vale come un importo, con il valore fissato nella ruota |
| **Shield** (Scudo) | bonus che protegge automaticamente da Bancarotta e Bancarotta totale |
| **Jolly** | bonus che scopre una casella a scelta con tutte le lettere uguali |
| **Double** (Moltiplicatore x2) | bonus che raddoppia il valore della consonante chiamata dopo il prossimo giro di ruota |
| **Vocale gratis** | bonus che fa comprare una vocale senza pagarla |
| **Contenuti** | la pagina per gestire frasi, suggerimenti e ruote |
| **Data root** (directory dati) | la cartella del server in cui il gioco conserva partite, contenuti, configurazione e backup |

## Lingue dello schermo e delle frasi

Ogni dispositivo conserva la propria preferenza.

1. Scegli **Lingua dell’interfaccia** sul dispositivo che stai usando. Sono disponibili italiano, inglese, francese, spagnolo e tedesco. La traduzione è parziale. Il browser ricorda la preferenza se il salvataggio locale è abilitato. Puoi cambiarla durante la partita senza cambiare la frase.
2. Italiano, inglese, spagnolo, francese e tedesco sono già inclusi nei cataloghi ufficiali. Per altre lingue, o per le tue frasi, aggiungi o importa frasi e suggerimenti in **Contenuti**. Testi, categorie e suggerimenti restano come li hai scritti.
3. In **Configura la partita** scegli una fonte in **Lingue delle frasi**. Scegli IT per giocare in italiano oppure EN per giocare in inglese. Per una partita mista seleziona IT, premi **Aggiungi lingua** e scegli inglese. La difficoltà può essere diversa per ogni lingua. Per cambiare il livello di una lingua aggiunta rimuovila e aggiungila di nuovo.
4. Scegli **Tutte** o un tag scritto allo stesso modo in tutti i cataloghi selezionati. Se il filtro diventa incompatibile, scegline un altro prima di avviare. Controlla le frasi nuove per lingua e il totale. La configurazione vale anche senza presentatore.
5. Il peso di una lingua dipende dalle frasi disponibili. Con 30 frasi italiane e 10 inglesi, la prima estrazione ha il 75% di probabilità di essere italiana e il 25% inglese. A ogni estrazione il gioco ricalcola le probabilità. Esaurito un catalogo si continua con gli altri. Le ripetizioni tra manche richiedono il tuo consenso. In **A tempo** considera il totale per il limite di frasi. La lingua può cambiare anche dopo un salto. Nella stessa corsa una frase non ritorna.

La lingua indicata accanto alla frase è comune a tutti. Prima di **AVVIA TEMPO** rimane nascosta a concorrenti e tabellone. Per cambiare le lingue di gioco usa la configurazione della prossima manche.

In spagnolo N e Ñ sono due tasti diversi. In tedesco trovi ẞ (ß) tra le consonanti. Y resta consonante. Le vocali di base sono A, E, I, O e U. Usa la freccia per passare alle vocali tedesche Ä, Ö e Ü o francesi Œ e Æ e tornare indietro. Ogni tasto speciale vale una lettera distinta. Acquistare A non scopre Ä. Nelle risposte scritte puoi omettere spazi, apostrofi, trattini e accenti ordinari. Scrivi invece le lettere speciali come appaiono sulla tastiera di gioco. Per esempio, in spagnolo “ano” e “año” sono distinti.

## Pubblico, cataloghi e contenuti personali

Prima della partita scegli il **pubblico**:

- **Classico**: cataloghi ufficiali in italiano, inglese, spagnolo, francese e tedesco (5.800 soluzioni), disponibili offline dal primo avvio. Puoi scegliere una o più lingue, più categorie e più difficoltà per lingua.
- **Junior**: 1.500 soluzioni italiane per bambini e ragazzi. Puoi scegliere la fascia: Piccoli (6–8 anni), Junior (9–11), Ragazzi (12–14) o Tutte. Le fasce sono indicative. Il gioco non chiede mai età, nomi o altri dati dei bambini.
- **Famiglia**: le 1.301 schede Junior adatte a un gioco tra adulti e bambini, più i tuoi contenuti classificati esplicitamente come Famiglia. Il preset **Compleanno** prepara una serata pronta, che puoi modificare.
- **Personalizzato**: solo i contenuti che hai creato o importato.

Junior e Famiglia sono per ora solo in italiano, anche se l'interfaccia è in un'altra lingua. Vale anche per le tue frasi: nell'editor una frase in un'altra lingua non si può classificare Junior o Famiglia, e una frase Junior non può cambiare lingua finché resta Junior. Se una frase già salvata è classificata Junior ma non è in italiano, l'editor la segnala: resta conservata e si può usare in Personalizzato, ma non compare mai in Junior o Famiglia. Il gioco mostra quante frasi restano utilizzabili dopo ogni filtro. Se una durata **A tempo** (5, 10, 15 o 20 frasi) non è possibile, è disattivata con il motivo e qualche suggerimento: la configurazione non cambia mai da sola.

Nell'editor ogni frase indica se è **ufficiale**, **modificata** o **personale**. Puoi modificare una frase ufficiale (la tua versione resta anche dopo gli aggiornamenti), ripristinare la versione ufficiale, nascondere una frase e mostrarla di nuovo, disattivare un intero catalogo e classificare i tuoi contenuti per pubblico. I contenuti personali non classificati restano nel Classico e non compaiono mai in Junior o Famiglia. Per importare scegli un solo file (fino a 20.000 soluzioni): il gioco mostra un'anteprima, crea un backup e applica tutto con una sola conferma, oppure non applica nulla.

## Aggiornare da una versione precedente

I dati (partite, frasi, modifiche, esclusioni, storico) stanno in una cartella separata dal gioco: sostituire il gioco non li tocca. **Prima di aggiornare fai sempre un backup** (vedi sotto): passando dalla 2.0.0-rc.2 alla 2.3.0-rc.1 il database non cambia formato, quindi il gioco **non** crea una copia automatica. La copia automatica si crea solo quando una nuova versione deve adattare il database; se l'adattamento non riesce, i dati restano com'erano. In ogni caso frasi, esclusioni, storico e personalizzazioni sono conservati. Una versione più vecchia non apre dati più nuovi: in quel caso il gioco si ferma con un messaggio e non modifica nulla.

## Backup e ripristino per tutti

- **App per Mac**: premi **Altro…** e poi **Crea una copia di sicurezza**; **Gestione dati…** mostra le copie. **Windows e Linux**: il pannello di controllo ha la sezione dei backup (crea, verifica, ripristina). **Docker**: comandi in [DOCKER.md](DOCKER.md#9-backup-e-ripristino). **Pacchetto sorgente**: comandi in [OPERATIONS.md](OPERATIONS.md#2-backup-completo-dei-dati).
- Copia un backup **sempre insieme al suo file `.sha256`**, su una chiavetta o su un altro computer.
- Si ripristina a gioco fermo. Il ripristino salva prima lo stato attuale in una copia di sicurezza.
- L'editor **Contenuti** ha in più backup automatici di sole frasi e ruote (sezione 20).

## Cosa è stato verificato e cosa no

- **Provato in automatico**: i cataloghi ufficiali (5.800 soluzioni Classico e 1.500 Junior, 1.301 delle quali Famiglia) in tutte le sei modalità, nelle cinque lingue dello schermo; l'importazione tutto-o-niente; backup e ripristino; l'aggiornamento da dati della 2.0.0-rc.2.
- **Provato in automatico su computer ospitati da GitHub, non su dispositivi fisici**: i pacchetti per macOS (Apple Silicon), Windows (Windows Server) e Linux, e le immagini Docker amd64 e arm64.
- **Non ancora provato su dispositivi reali**: Windows e Linux su PC fisici, Docker su NAS e Raspberry Pi, l'app su altri Mac, VoiceOver e altri lettori di schermo, Safari su iPhone e iPad. Fino ad allora considera queste combinazioni sperimentali.
- **Non ancora rivisto da persone**: le frasi e gli indizi in inglese, spagnolo, francese e tedesco non hanno ancora avuto una revisione madrelingua; le schede Junior e Famiglia non hanno avuto una valutazione pedagogica né prove con bambini. Se trovi un testo da correggere, segnalalo.
- Le app non hanno firma a pagamento: il sistema operativo può chiedere un consenso al primo avvio (vedi sopra).

## Se qualcosa non va con l'installazione

- **I telefoni non entrano**: devono essere sulla stessa rete del computer (non dati mobili, non una rete ospiti che isola i dispositivi). Consenti la connessione in arrivo se il sistema lo chiede e spegni le VPN.
- **Il QR mostra un indirizzo sbagliato**: scegli la rete giusta dal menu **Rete** dell'app o del pannello, poi riapri il tabellone.
- **Il sistema blocca l'app** (macOS o Windows): è atteso perché non ha firma a pagamento; vedi sopra come autorizzarla.
- **«Porta occupata»** o altri errori di avvio: [INSTALL.md](INSTALL.md#9-risoluzione-dei-problemi).

## Quanti giocatori?

ScattaFrase non impone un numero massimo di giocatori. Sono stati provati da 2 a 32 giocatori sullo stesso computer (e una partita continua di 30 minuti con 16 giocatori, senza perdite né rallentamenti): il server regge senza difficoltà.

Il limite pratico è il Tabellone: su una TV Full HD i nomi restano leggibili fino a **16 giocatori** (consigliati); da 17 a 20 le schede dei giocatori passano su tre file e la frase si rimpicciolisce, e oltre 20 il Tabellone non è più leggibile (su schermi 4K si arriva a circa 20).

Per gli ingressi vale un limite per indirizzo di rete: 40 subito, poi 1 al secondo. Telefoni collegati allo stesso router, ripetitore o rete condivisa contano come un solo indirizzo, quindi un gruppo numeroso può dover attendere qualche secondo. Le prove sono state fatte sul computer stesso, non con telefoni reali su Wi-Fi: una rete debole o affollata può rallentare i telefoni anche se il server è libero.
