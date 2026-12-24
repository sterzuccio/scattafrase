# Cataloghi di frasi

Il Classico include 5.800 frasi con quattro indizi ciascuna. Le 3.000 frasi di [Italiano V4-r3](it/README.md) si trovano in `examples/phrases/it`. Le altre 2.800 sono in `catalogs/classic` (1.000 in inglese e 600 ciascuna in spagnolo, francese e tedesco). Junior aggiunge 1.500 frasi italiane in `catalogs/junior/it`. Famiglia ne seleziona 1.301. Tutti i cataloghi sono disponibili offline. Nella pagina **Contenuti** puoi disattivarli e gestire le modifiche personali.

Per usare il catalogo Classico italiano come file di importazione, in un checkout con Node 24 e npm 11, dopo `npm ci`, eseguire in ordine

```sh
npm run content:validate
npm run content:bundle
```

Per ogni lingua presente si ottiene `dist/content/scattafrase-content.<lingua>.json`. In Contenuti → Import/Export scegliere il file della lingua desiderata. Il bundle v1 contiene solo frasi; le ruote restano invariate. Licenza e perimetro dei diritti sono in [it/README.md](it/README.md).

- [Regole editoriali](EDITORIAL_GUIDELINES.md)
- [Governance e aggiornamento dei conteggi](DATASET_GOVERNANCE.md)
- [Categorie](CATEGORY_REGISTRY.json) e [manifest](DATASET_MANIFEST.json)
