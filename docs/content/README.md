# Cataloghi di frasi

Il catalogo distribuito è [Italiano V4-r3](it/README.md): 3.000 frasi con quattro indizi ciascuna, in `examples/phrases/it`. Una nuova installazione lo propone senza bisogno di importare nulla. Frasi, indizi e ruote si modificano dalla pagina **Contenuti** del gioco.

Per usare un catalogo come file di importazione, in un checkout con Node 24 e npm 11, dopo `npm ci`, eseguire in ordine

```sh
npm run content:validate
npm run content:bundle
```

Per ogni lingua presente si ottiene `dist/content/scattafrase-content.<lingua>.json`. In Contenuti → Import/Export scegliere il file della lingua desiderata. Il bundle v1 contiene solo frasi; le ruote restano invariate. Licenza e perimetro dei diritti sono in [it/README.md](it/README.md).

- [Regole editoriali](EDITORIAL_GUIDELINES.md)
- [Governance e aggiornamento dei conteggi](DATASET_GOVERNANCE.md)
- [Categorie](CATEGORY_REGISTRY.json) e [manifest](DATASET_MANIFEST.json)
