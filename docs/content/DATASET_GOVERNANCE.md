# Versionamento e responsabilità

Le modifiche al catalogo seguono un ciclo di revisione dei manutentori: una revisione per lingua (`<lingua>-V<numero>`). Le segnalazioni degli utenti sono benvenute (modulo «Errore nel catalogo»); i manutentori decidono approvazione e pubblicazione.

## File in examples/phrases

| Directory | Livelli, in ordine crescente | Stato |
| --- | --- | --- |
| it | facile.json, media.json, difficile.json | distribuito |

Il server ricava la lingua dalla cartella e il livello dal nome del file senza estensione. Ogni lingua può avere chiavi differenti. I tag canonici restano identici fra lingue. La selezione mista pesa le frasi rimaste dopo filtri ed esclusioni. Questa cartella contiene solo il catalogo italiano: i cataloghi ufficiali inglese, spagnolo, francese, tedesco e Junior sono in `catalogs/` (vedi [README](README.md)).

## Ciclo di modifica

1. Conservare gli ID globali. Per nuovi record scegliere un progressivo libero come it-medium-000001, dopo il controllo delle revisioni passate. Il livello nell'ID è storico. Una correzione o un cambio di livello conserva l'ID. Una nuova soluzione ne riceve uno nuovo. Conservare gli ID locali degli indizi anche se cambia la posizione. Un ID ritirato non è riusato.
2. Aggiornare il registro delle categorie e annotare ritiri, sostituzioni e riclassificazioni nelle note di versione. Per una lingua nuova registrare lingua, revisione, data ISO, schema, minimo per filtro e numero di aiuti nel manifest.
3. Eseguire `npm run content:stats`. Verificare il diff di STATISTICS.json. Riportare nel campo statistics del manifest files, counts, active, disabled, hints e categories. Aggiornare updated prima di generare il bundle.
4. Eseguire `content:validate`, `content:bundle` e la suite di test del progetto. `npm run test:gate` esegue già `content:validate`. Tre digest distinti: i file editoriali (`examples/phrases/<lingua>/*.json`), il bundle (`dist/content/scattafrase-content.<lingua>.json`, che dipende anche dall'identificativo del formato e da `updated`) e i checksum di release (`SHA256SUMS`, dipendono dal sistema operativo che comprime l'archivio). `commitBytes` in STATISTICS.json è la dimensione del corpo di importazione e cambia con l'identificativo del formato: si rigenera con `content:stats`, mai a mano.
5. Confrontare gli ID con la base anche in caso di ritiro. L'assenza di una frase dal bundle non cancella le copie già installate: documentare la disattivazione esplicita nella guida della lingua.

Manifest e registro servono agli strumenti del checkout. Il gioco legge soltanto i file runtime.

## Licenza dei contenuti

Frasi e indizi originali scritti per ScattaFrase: PolyForm Noncommercial 1.0.0, come il software, entro i diritti effettivamente detenuti dal titolare, che può offrire licenze commerciali separate. Fatti, materiale di pubblico dominio, proverbi tradizionali, titoli e nomi propri restano separati, non se ne rivendicano diritti e vanno usati a titolo nominativo. Vedi `NOTICE.md`.
