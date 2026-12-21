# ScattaFrase · Guide de jeu

[Italiano](../USER_GUIDE.md) · [English](../en/USER_GUIDE.md) · **Français** · [Español](../es/USER_GUIDE.md) · [Deutsch](../de/USER_GUIDE.md)

[Présentation](README.md) · [Installation](INSTALL.md) · [Sauvegardes et mises à jour](OPERATIONS.md) · [Présentation en italien](../../README.md)

Version **2.0.0-rc.2**

## Jouer une première manche

1. Installez le jeu une fois sur un ordinateur. Dans son dossier, lancez `./bootstrap/start.sh` sous macOS, Linux ou Raspberry Pi OS, ou `bootstrap\start.cmd` dans l’invite de commandes Windows. Laissez le terminal ouvert. Reliez téléviseur et téléphones au même réseau local. Internet est inutile pendant la partie.
2. Sur votre appareil, ouvrez l’adresse **Animateur** indiquée au démarrage, par exemple `http://192.168.1.50:3000/host`. Créez la partie. Si plusieurs réseaux apparaissent, choisissez celui des téléphones. En cas de changement, rouvrez le tableau.
3. Sur le téléviseur, ouvrez **Tableau** à l’adresse `/board` et saisissez le code à six caractères. Avec un ordinateur relié en HDMI, ouvrez le tableau directement depuis le panneau de l’animateur. Passez en plein écran. Sur le bureau du Pi, ouvrez `http://localhost:3000/board`, appuyez sur F11 et désactivez la veille. Gardez la solution hors de vue.
4. Chaque joueur scanne le QR code ou ouvre **Rejoindre** à l’adresse `/join`, saisit le code et choisit un nom distinct de 2 à 20 caractères. Changer les majuscules ne suffit pas. Vérifiez qu’au moins un joueur actif est connecté. Les flèches du salon permettent de fixer l’ordre.
5. Pour essayer, choisissez une manche **Classique** avec les exemples italiens. Le premier joueur actif lance la roue. Si elle s’arrête sur 500 € et que la consonne choisie apparaît deux fois, il gagne 1 000 € et garde la main. Il peut acheter une voyelle, relancer la roue ou demander à répondre.
6. Le joueur donne sa réponse à voix haute. L’animateur la compare à la solution et la valide ou la refuse. Une bonne réponse ajoute les gains de la manche au total du gagnant. Entre deux manches, lancez la suivante ou confirmez le classement final.

## Régler les langues séparément

Choisissez **Langue de l’interface** dans chaque navigateur. Il mémorise le choix si le stockage local est disponible. L’italien sert de langue de secours. Changer les menus d’un téléphone ne modifie pas la partie. Tous voient la même énigme. Solutions, indices, noms personnalisés et étiquettes restent dans leur langue d’origine.

Dans **Langues des phrases**, choisissez **Ajouter une langue** pour mélanger les sources. En contre-la-montre, le tableau et les téléphones découvrent la première langue au démarrage du chronomètre. Passer une phrase peut aussi changer la langue.

Les exemples fournis sont italiens. Pour jouer en anglais, ajoutez ou importez des phrases anglaises dans **Contenus**. Si les menus restent en italien, utilisez **Lingue delle frasi**.

| Langues de jeu | Réglage |
|---|---|
| Italien | Choisissez `it/facile`. |
| Anglais | Choisissez votre source anglaise, par exemple `en/easy`. |
| Les deux | Choisissez `it/facile`, puis **Aggiungi lingua** (Ajouter une langue) et `en/easy`. |

Choisissez un niveau par langue et toutes les catégories ou une étiquette commune à toutes les sources, écrite à l’identique. Pour changer le niveau d’une source secondaire, retirez-la puis ajoutez-la à nouveau. Vérifiez combien de phrases inédites restent au total et par langue. Vous pouvez changer la sélection pour la manche suivante.

Avec 30 phrases italiennes disponibles et 10 anglaises, le premier tirage a 75 % de chances de donner une phrase italienne. Les probabilités évoluent avec les tirages, sans alternance garantie. Quand une source s’épuise, les autres prennent le relais. Au besoin, élargissez les filtres ou autorisez les répétitions entre manches. En contre-la-montre, une phrase ne revient jamais dans le même parcours.

Le clavier suit la langue de la phrase. Y est une consonne. Les accents courants partagent la touche de la lettre de base. En espagnol, Ñ se distingue de N, et en allemand ẞ de S. La flèche près de A E I O U donne accès à Ä Ö Ü en allemand et à Œ Æ en français. Chacune compte pour une voyelle et une case. Acheter A ne dévoile pas Ä.

## Jouer sans animateur

Sur l’ordinateur relié au téléviseur, ouvrez **Animateur** et choisissez le mode automatique. Indiquez combien de fois répéter la configuration (une manche si le champ reste vide) ou lancez tout le programme. Une fois la partie lancée, le tableau remplace les réglages. Chacun tape puis envoie sa réponse depuis son téléphone. Il n’y a pas de reconnaissance vocale. Le chronomètre tourne pendant la saisie. Le serveur juge à réception. Respectez les lettres, caractères spéciaux et chiffres. Majuscules, accents courants, espaces et ponctuation sont ignorés.

| Commande sur ordinateur | Effet |
|---|---|
| Alt + Entrée (Option + Retour sur Mac) | Démarrer depuis les réglages, hors des champs de saisie. |
| Espace | Suspendre ou reprendre si possible. Un bouton sélectionné a priorité. |
| Ctrl + S ou Commande + S | Confirmer la sauvegarde sur le serveur et afficher son heure, sans télécharger de fichier. |
| Passer le tour | Avec la roue et un autre joueur, confirmer l’abandon de l’action en cours. |
| Terminer la manche | Confirmer l’arrêt anticipé. Le bilan permet de terminer la partie. |

Avant de partir, mettez en pause puis sauvegardez. Fermer un onglet laisse tourner les chronomètres. Revenez dans le même navigateur. Après le résultat, attendez six secondes avant la manche suivante ou le classement. Le manque de phrases peut écourter la partie.

- Avec la roue, le tour d’un joueur déconnecté passe après 30 secondes si un autre joueur actif est connecté.
- Dans **Révélez et devinez**, chaque cycle démarre après trois secondes. La première case cachée s’ouvre si au moins une autre reste masquée. Chacun dispose de 20 secondes.
- **Flash** propose trois affichages. **Flash progressif** suit les étapes prévues. Après chaque affichage, vous avez 15 secondes pour envoyer la réponse. La dernière fenêtre clôt la manche.
- Le **Contre la montre** démarre après trois secondes. Prévoyez une manche par joueur.

## Préparer un programme

Réglez langues et niveaux, puis prévisualisez l’un des six modèles ou composez 1 à 50 lignes en ajoutant les réglages de chaque manche. Appliquez si besoin les langues et niveaux à toutes les lignes. Chargez une ligne pour la modifier puis remplacez-la. La flèche vers le haut permet de la déplacer. Si une source manque, remplacez la ligne avec des réglages valides. Revérifiez les quantités, surtout si les catégories se recoupent.

Exemple de programme avec une manche classique en italien, un flash en anglais et un contre-la-montre bilingue. L’animateur charge et lance chaque ligne. En automatique, choisissez le programme entier. L’aperçu fixe l’ordre même sans sauvegarde. Les contre-la-montre des modèles nécessitent trois phrases distinctes.

Nommez et enregistrez le programme avant de quitter les réglages. Il suit le transfert du rôle d’animateur et les parties liées. Pour le déplacer, exportez le JSON, ouvrez-le dans le nouveau salon, vérifiez puis enregistrez. Les anciennes listes locales se récupèrent dans le navigateur d’origine. Les anciens modèles fournis utilisent les niveaux italiens. Le programme contient des références. Le serveur destinataire doit posséder les contenus.

## Six modes avec animateur

### Classique

Lancez la roue tant qu’il reste des consonnes. Sur une somme ou le jackpot, choisissez et confirmez une seule consonne. Chaque occurrence rapporte la somme et vous gardez la main. Une consonne absente ou déjà jouée fait perdre le lancer et la main sans gain. Les consonnes jouées restent sélectionnables.

Une voyelle coûte 500 € par défaut, réglables de 0 à 100 000 €. Il faut disposer de la somme dans la manche ou utiliser une voyelle gratuite. Même absente, elle est payée. Si elle apparaît, vous gardez la main sans gain. Sinon, le tour passe. Une voyelle jouée ne se rachète pas. Même après la dernière case, il faut proposer la solution. Une erreur fait passer le tour. Seul le gagnant ajoute ses gains au total.

### Lettres jouées masquées

Seul l’animateur voit les lettres utilisées. Les règles classiques s’appliquent. Par défaut, répéter une consonne coûte le lancer et répéter une voyelle coûte son prix ou le bonus. Dans les deux cas, la main passe. Avec l’avertissement, refaites votre choix sans payer ni perdre le lancer.

### Révélez et devinez

Avant chaque cycle, révélez toutes les occurrences d’une lettre, une case numérotée ou une lettre au hasard. Réglez 3 à 300 secondes par joueur (20 par défaut) et lancez le cycle. Le premier joueur change à chaque cycle. La demande de réponse fige le temps. Une erreur, un passage de tour ou le temps écoulé donne au joueur suivant tout son temps. L’animateur peut juger directement ou écourter le cycle. Préparez et lancez le suivant manuellement. Seul le gagnant reçoit le prix fixe de 1 000 € par défaut.

### Flash

L’animateur affiche brièvement les mêmes cases tirées au hasard autant de fois que nécessaire. Choisissez 1 à 20 cases et 1 à 15 secondes, par défaut cinq cases pendant trois secondes. Une lettre reste cachée. Tout joueur actif peut demander à répondre, même avant le premier flash. La première demande acceptée masque le flash et donne la parole. Une erreur bloque ce joueur jusqu’au prochain affichage. Le gagnant reçoit le prix fixe de 1 000 € par défaut.

### Flash progressif

Prévoyez 1 à 6 étapes avec des cases supplémentaires et des prix qui ne peuvent pas augmenter. Par défaut, ajoutez 3, 2 puis 1 case pour 5 000 €, 3 000 € et 1 500 €. Chaque flash temporaire reprend les cases précédentes. L’animateur lance chaque étape une fois. Avant la première, résoudre rapporte 0 €. Après la dernière, le dernier prix reste en jeu. Une erreur exclut le joueur jusqu’à l’étape suivante. Si personne ne peut répondre, terminez la manche.

### Contre la montre

Un joueur dispose de 30 à 600 secondes pour 1 à 20 phrases, par défaut 90 secondes pour cinq phrases. Changez de joueur avant le départ si besoin. La première énigme apparaît sur le tableau et les téléphones au départ. Une case au hasard se dévoile toutes les 2 à 30 secondes (cinq par défaut). Une reste masquée. La demande de réponse suspend le temps et les révélations pendant le jugement.

Une bonne réponse crédite immédiatement la somme prévue (1 000 € par défaut), ajoute le bonus de temps (zéro par défaut) puis fait avancer. Une erreur coûte cinq secondes par défaut et conserve la phrase. Passer, si autorisé, coûte aussi cinq secondes par défaut. La phrase compte et ne revient pas. Chaque ajustement est réglable de 0 à 60 secondes. La manche finit à zéro, à la limite prévue, faute de phrases, si le joueur devient inactif ou sur arrêt anticipé. Les gains restent acquis. Les solutions manquées restent secrètes. Un arrêt avant le départ libère la phrase réservée.

## Roue et bonus

La roue standard compte 24 secteurs dont un jackpot de 2 000 €. Une variante en propose huit. La banqueroute annule les gains de la manche, la banqueroute totale efface aussi le total. Toutes deux font passer la main, comme le secteur de perte du tour.

Chaque secteur bonus actif ne donne son bonus qu’une fois par manche et laisse la main. Les secteurs épuisés ou désactivés restent visibles mais hors tirage. La disponibilité se renouvelle à la manche suivante. Les bonus acquis restent utilisables même si leur secteur est désactivé.

- **Bouclier** protège automatiquement les deux soldes contre les deux banqueroutes. Un bouclier est consommé et la main passe.
- **Joker** permet de choisir une case cachée numérotée. Confirmez sur le téléphone ou demandez à l’animateur de valider le numéro. Toutes les lettres correspondantes apparaissent et comptent comme jouées. Vous gardez la main sans frais ni gain. Annulez avant validation pour garder le joker.
- **Voyelle gratuite** remplace le paiement, même en cas d’erreur.
- **Double** s’active avant le lancer. Il double le prochain gain sur une somme ou un jackpot. Une fois engagé sur une somme, il est consommé même si la consonne manque ou si le lancer est annulé ou perdu. Un bonus le laisse actif. Une banqueroute ou une perte du tour avant engagement le rend disponible.

## Animer la partie

L’animateur peut masquer la solution privée, consulter l’aperçu du tableau et gérer les indices. Activez-les puis choisissez manuellement, au hasard ou dans l’ordre. Le choix ordonné prend le premier indice actif inédit. Masquez-le ou confirmez sa réutilisation. La sélection s’efface à la phrase suivante.

Pour mettre tout le monde en pause, terminez d’abord toute consonne, sélection de joker, décision ou flash en cours. Renommez, désactivez temporairement, réactivez ou éliminez définitivement un joueur. Corrigez séparément les gains de manche et le total. L’annulation concerne seulement certaines corrections, certains réglages récents et passages de tour avec la roue.

- Pour une arrivée tardive, rouvrez le salon entre deux manches. Le joueur rejoint en dernière position sans points ni bonus.
- Pour changer d’appareil, ouvrez le même rôle sur le nouveau et demandez un code de transfert avec le code de partie. Sur l’appareil de l’animateur initial, vérifiez l’identité, sélectionnez le rôle exact et autorisez le transfert. Terminez sur le nouvel appareil sous deux minutes. L’ancienne session perd l’accès.
- Si le QR code échoue, vérifiez l’adresse réseau, le pare-feu et l’isolation du Wi-Fi invité. Seul le serveur peut utiliser son propre `localhost`. Revenez dans le même navigateur en conservant les cookies. Si personne n’a la main, réactivez un joueur et attribuez le tour quand le jeu le propose.
- Terminer sans gagnant ne révèle rien. Entre les manches, vérifiez les totaux et confirmez le classement. Les ex æquo partagent le rang (1, 1, 3). Les joueurs désactivés gardent leur place, les éliminés figurent à part. Proposez une revanche aux joueurs admissibles ou créez une partie ouverte avec un nouveau code. La revanche remet à zéro points et bonus. L’animateur peut revoir les 50 dernières parties terminées de la série.

## Gérer les contenus et arrêter le serveur

Ouvrez `/contenuti` sur l’ordinateur serveur. Si vous définissez `SCATTAFRASE_EDITOR_PASSWORD` dans `config.env` du dossier de données, redémarrez. Chaque appareil doit alors s’authentifier séparément dans l’éditeur. Gardez les réponses à l’abri des joueurs.

1. Choisissez la langue et le niveau. Saisissez une solution (200 caractères maximum, quatre lignes de 20 cases sans couper de mot), au moins une étiquette et jusqu’à dix indices de plus en plus précis. Désactiver une phrase l’exclut des tirages. La déplacer conserve son identifiant.
2. Créez ou modifiez des roues de 64 secteurs maximum. La roue standard et la dernière roue utilisable sont protégées.
3. Exportez d’abord votre bibliothèque. Prévisualisez un ensemble versionné, un fichier de phrases ou une roue. Pour un fichier de phrases, précisez la langue et le niveau. Si une entrée échoue, corrigez puis recommencez. Conservez les entrées existantes pour préserver vos modifications. Vérifiez les conflits avant de remplacer. Confirmez pour enregistrer. L’énigme en cours reste intacte, les tirages suivants tiennent compte des changements.
4. L’éditeur garde les 20 dernières sauvegardes des contenus. Une restauration sauvegarde d’abord la bibliothèque actuelle. Pour les parties et les scores, faites une sauvegarde complète des données et arrêtez le serveur avant restauration.

Le fichier `scattafrase-content.json` contient les phrases, indices et roues. Les parties et mots de passe en sont exclus. Le choix de traitement des conflits vaut pour tout le fichier. Une suppression demande confirmation et retire l’identifiant. Désactivez plutôt une phrase si vous pensez la réutiliser.

Pour quitter, appuyez sur Ctrl+C dans le terminal du serveur. Consultez le [guide d’exploitation](OPERATIONS.md) pour les services et la récupération.

## Dépannage

| Problème | À vérifier |
|---|---|
| Un téléphone n’ouvre pas la page Join ou le QR | Le téléphone doit être sur le **même Wi-Fi** que le serveur (pas en données mobiles, pas sur un réseau invité qui isole les appareils). Ouvrez à la main l’adresse **Join** affichée au démarrage et saisissez le code de la partie. |
| Le plateau ne se connecte pas | Vérifiez le code de 6 caractères au-dessus du QR dans le panneau de l’animateur. « Partie introuvable » signifie que le code est faux. La télé doit aussi atteindre l’adresse du serveur. |
| « Serveur injoignable » ou « Connexion perdue : reconnexion… » | Le serveur s’est arrêté ou l’appareil a quitté le réseau. Relancez le jeu sur le serveur ; les pages se reconnectent seules. |
| Un joueur a rechargé la page ou changé de téléphone | Recharger dans le même navigateur ramène dans la partie avec le même score. Sur un nouveau téléphone, utilisez **Reprendre sur cet appareil** et demandez le transfert de la place à l’animateur. |
| L’éditeur indique qu’il n’est disponible que depuis l’ordinateur du jeu | Sans mot de passe, l’éditeur ne s’ouvre que sur le serveur, à `http://localhost:3000/contenuti`. Pour l’utiliser depuis d’autres appareils, définissez le mot de passe de l’éditeur. |
| Pas de son | Activez les effets sur le plateau et vérifiez le volume du plateau et de la télé. Si le navigateur bloque l’audio, vous pouvez continuer à jouer. |
| « Aucune nouvelle phrase disponible avec les filtres actuels » | Les phrases de ce groupe sont épuisées dans cette partie : élargissez les filtres, autorisez les répétitions ou ajoutez des phrases dans Contenus. |

Pour l’installation, le démarrage, un port occupé ou le dossier de données, voir [INSTALL.md](INSTALL.md). Pour la sauvegarde, la restauration et les mises à jour, voir [OPERATIONS.md](OPERATIONS.md).

## Glossaire

**Animateur (Host)** : la personne qui mène la partie ; elle voit la solution et juge les réponses. **Plateau (Board)** : l’affichage en lecture seule sur la télé. **Joueur (Player)** : une personne qui joue depuis son téléphone. **Serveur** : l’ordinateur ou le Raspberry Pi qui exécute ScattaFrase. **Salon (Lobby)** : la phase avant le début où les joueurs rejoignent. **Code de partie** : les 6 caractères affichés avec le QR. **Manche** : une phrase dans un mode. **Dossier de données** : le dossier du serveur qui contient les parties, les contenus, la configuration et les sauvegardes.

## Combien de joueurs ?

ScattaFrase n'impose aucun nombre maximal de joueurs. De 2 à 32 joueurs ont été essayés sur le même ordinateur (et une partie continue de 30 minutes à 16 joueurs, sans perte ni ralentissement) : le serveur tient sans difficulté.

La limite pratique est le Tableau : sur une télévision Full HD les noms restent lisibles jusqu'à **16 joueurs** (recommandé) ; de 17 à 20 les noms sont abrégés et au-delà de 20 le Tableau n'est plus lisible (sur des écrans 4K, environ 20).

L'entrée est limitée par adresse réseau : 40 d'un coup, puis 1 par seconde. Des téléphones derrière le même routeur ou répéteur comptent comme une seule adresse : un grand groupe peut devoir attendre quelques secondes. Les essais ont été faits sur l'ordinateur lui-même, pas avec de vrais téléphones en Wi-Fi : un réseau faible ou saturé peut ralentir les téléphones même si le serveur est libre.
