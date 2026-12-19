# Politica di sicurezza

## Versioni supportate

Le correzioni di sicurezza riguardano soltanto **l'ultima release pubblicata** di Caccia alla Frase. Per le versioni precedenti non sono previste correzioni: aggiorna all'ultima release.

## Come segnalare una vulnerabilità

**Non aprire una segnalazione pubblica** per un problema di sicurezza.

Usa la segnalazione privata di GitHub (Private Vulnerability Reporting): scheda **Security** del repository, poi **Report a vulnerability**, oppure direttamente
<https://github.com/sterzuccio/caccia-alla-frase/security/advisories/new>.
La funzione sarà disponibile quando il repository sarà reso pubblico e la segnalazione privata abilitata.

Indica, senza includere segreti reali:

- versione (campo `version` di `/api/health`) e sistema operativo;
- descrizione del problema e impatto previsto;
- passi minimi per riprodurlo o una prova di concetto;
- eventuali suggerimenti di mitigazione.

Cercheremo di confermare la ricezione e di valutare la segnalazione con ragionevole sollecitudine, ma si tratta di un progetto mantenuto nel tempo libero e non si garantiscono tempi. Concorda con i manutentori i tempi di divulgazione prima di rendere pubblici i dettagli.

## Ambito

Rientrano nell'ambito, per esempio: bypass dell'identità di Host o giocatore, accesso non autorizzato all'editor dei contenuti, esposizione della soluzione ai client non autorizzati, esposizione di segreti o di dati di gioco, iniezioni, esecuzione di codice, vulnerabilità nella gestione dei backup e del ripristino.

Sono fuori ambito: esposizione volontaria del server a Internet (il progetto è pensato per reti locali fidate), attacchi che richiedono già l'accesso al computer del server, ingegneria sociale, problemi nelle dipendenze di terze parti già noti e senza impatto dimostrabile sul gioco (segnalali al progetto a monte), attacchi di negazione del servizio sulla rete locale tramite traffico massivo.

## Buone pratiche per chi installa

Usa il gioco in una rete locale fidata, non configurare l'inoltro delle porte, imposta `SPINPHRASE_EDITOR_PASSWORD` se l'editor deve aprirsi dalla rete, proteggi `config.env` e i backup. Dettagli in [docs/INSTALL.md](docs/INSTALL.md) e [docs/OPERATIONS.md](docs/OPERATIONS.md).
