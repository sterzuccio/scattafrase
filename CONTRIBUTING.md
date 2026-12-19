# Contribuire a Caccia alla Frase

Grazie per l'interesse. Il progetto è in una **prima fase pubblica**: è aperto a segnalazioni e suggerimenti, ma non (ancora) a contributi esterni di codice.

## Cosa è benvenuto

- **Segnalazioni di malfunzionamenti** (modulo «Bug report»).
- **Proposte di funzionalità** (modulo «Feature request») e **suggerimenti** generici (modulo «Suggestion»).
- **Errori nel catalogo**: frasi o suggerimenti errati, ambigui o discutibili (modulo «Catalogue error»), indicando l'identificativo della frase.
- **Errori nella documentazione** in una delle cinque lingue (modulo «Documentation error»).
- **Esiti di prove** su configurazioni non ancora validate (Raspberry Pi, Windows nativo, macOS su Intel, una serata con TV e telefoni reali).
- **Vulnerabilità di sicurezza**: solo tramite la segnalazione privata descritta in [SECURITY.md](SECURITY.md), mai in una segnalazione pubblica.

Prima di aprire una segnalazione cerca tra quelle esistenti, anche chiuse, per evitare duplicati. Una segnalazione per argomento.

## Cosa non si accetta ordinariamente

In questa fase **non si accettano di norma** pull request esterne di codice, di catalogo (frasi, suggerimenti, ruote) o di traduzioni. Una pull request esterna può essere chiusa senza revisione di merito; non è un giudizio sul lavoro svolto. Se pensi che una modifica sia utile, descrivila prima in una proposta: i manutentori valutano se e come realizzarla.

Questa politica potrà cambiare: eventuali aperture saranno annunciate in questo file.

## Regole per le segnalazioni

- Indica la **versione** (dal campo `version` di `/api/health`), il sistema operativo, il browser, il tipo di dispositivo, la modalità di gioco e la lingua.
- Descrivi i passi per riprodurre il problema, il risultato atteso e quello ottenuto. Uno screenshot aiuta, se non mostra dati personali.
- **Non allegare né incollare** password, token, cookie, database, backup, il file `config.env`, file di configurazione reali o indirizzi di rete privati. Per gli esempi usa `192.168.1.50`.
- Sii rispettoso: i manutentori lavorano nel tempo libero e non garantiscono tempi di risposta né l'accoglimento di una richiesta. La priorità è assegnata solo dai manutentori.

## Licenza e diritti

Il progetto è distribuito con la licenza PolyForm Noncommercial 1.0.0 (vedi [LICENSE](LICENSE) e [NOTICE.md](NOTICE.md)). Non è richiesto alcun accordo di cessione dei diritti (CLA). Inviando testo o materiale in una segnalazione confermi di avere il diritto di condividerlo; i manutentori possono usarlo per risolvere il problema segnalato.

## Pull request dei manutentori

Le modifiche dei manutentori passano da pull request con revisione: descrizione dello scopo, test eseguiti (`npm run test:gate` con Node.js 24 LTS), documentazione aggiornata, nessun segreto o dato di runtime nei file. Il modello di pull request del repository elenca i controlli.
