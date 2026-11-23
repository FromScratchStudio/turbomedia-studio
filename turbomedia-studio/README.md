# TurboMédia Studio

Éditeur web local de séquences **turbomédia** (récit visuel animé, avancé au clic par le lecteur), avec un **moteur de rendu autonome** (~20 Ko, zéro dépendance) qui s'intègre dans n'importe quelle page HTML.

- **Accueil** : projets en cours, création (choix du répertoire cible), ouverture d'un dossier existant.
- **Éditeur** : timeline (calques, images clés, points d'arrêt), canvas (sélection, déplacement, redimensionnement), inspecteur, import d'assets (image, vidéo, audio, page HTML, ressource embarquée par URL, texte).
- **Aperçu** : lecture pas à pas ou continue avec le moteur de rendu réel.
- **Export** : JSON de représentation + assets + `turbomedia-player.js` + page de démonstration.

## Démarrage

Prérequis : Node.js ≥ 20.

```bash
npm install
```

### Mode serveur local (tous navigateurs)

```bash
npm start            # compile puis lance http://127.0.0.1:4317
npm start -- --open  # idem + ouvre le navigateur
npm run serve        # relance sans recompiler (options : --port, --data)
```

Le serveur n'écoute que sur `127.0.0.1`. Le registre des projets est stocké dans `~/.turbomedia-studio/projects.json` (modifiable avec `--data` ou `TURBOMEDIA_HOME`).

### Mode 100 % navigateur (Chrome, Edge, Opera)

```bash
npm run dev          # http://localhost:5173
```

Ou servez `apps/editor/dist/` (après `npm run build`) avec n'importe quel serveur statique, en `https` ou sur `localhost`. Les fichiers sont lus et écrits directement dans le dossier choisi grâce à l'API File System Access ; les dossiers des projets sont mémorisés dans IndexedDB.

L'accueil détecte les modes disponibles et permet de basculer de l'un à l'autre. En `npm run dev`, si le serveur local tourne en parallèle (`npm run serve`), `/api` lui est relayé et les deux modes sont disponibles.

## Structure du workspace

```
packages/
  core/     Modèle de données : schéma v1, interpolation par images clés, validation, opérations d'édition pures
  player/   Moteur de rendu DOM/CSS + player turbomédia + auto-initialisation (build IIFE et ESM)
apps/
  server/   Serveur Node sans dépendance : API fichiers sécurisée, registre des projets, service de l'éditeur
  editor/   Application React (Vite) : accueil, éditeur, aperçu, export
```

L'éditeur, l'aperçu et l'export utilisent **le même moteur de rendu** : ce que vous voyez dans l'éditeur est ce que verra le lecteur final.

## Dossier d'un projet

```
mon-projet/
  project.turbomedia.json   le projet (même format que le JSON exporté)
  assets/                   ressources importées (renommées par identifiant)
  export/                   produit par « Exporter »
    index.html              page de démonstration (fonctionne aussi en ouverture directe, file://)
    sequence.json           JSON de représentation
    turbomedia-player.js    moteur de rendu
    assets/                 ressources utilisées
```

## Intégrer une séquence exportée

Copiez le contenu de `export/` sur votre site, puis :

```html
<div data-turbomedia="chemin/sequence.json" data-mode="step"></div>
<script src="chemin/turbomedia-player.js" defer></script>
```

Attributs : `data-mode` (`step` | `continuous`), `data-controls`, `data-start-overlay`, `data-keyboard`, `data-loop`, `data-click-to-advance` (`"false"` pour désactiver), `data-sequence` (id ou index), `data-base-url`. Variante sans requête réseau : `data-turbomedia-json="#id-d-un-script-json"`.

API JavaScript :

```js
const player = await TurboMedia.mount('#conteneur', 'sequence.json', { mode: 'step', controls: false });
player.next(); player.prev(); player.play(); player.pause(); player.seek(1500); player.goToSequence(1);
player.on('step', (state) => console.log(state.step, '/', state.stepCount));
TurboMedia.getPlayer('#conteneur');   // player monté par les attributs data-*
player.destroy();
```

Événements : `play`, `pause`, `step`, `end`, `sequencechange`, `timeupdate`. Lecteur : clic / Espace / → pour avancer, ← pour revenir, F pour le plein écran.

## Modèle turbomédia

- Un **projet** contient une scène (dimensions), des **assets** et une ou plusieurs **séquences** lues à la suite.
- Une séquence contient des **calques** (ordre de rendu : le premier est à l'arrière) et des **points d'arrêt**.
- Un calque a une fenêtre `start`/`end` et des propriétés animables : `x`, `y`, `width`, `height`, `rotation`, `scale`, `opacity`, `volume`. Sans image clé, une propriété garde sa valeur de base ; avec des images clés, elle est interpolée (courbes : linéaire, accélération, décélération, les deux, maintien).
- En mode **pas à pas**, la lecture s'arrête à chaque point d'arrêt ; un clic pendant une transition la termine immédiatement. Le retour arrière saute à l'arrêt précédent sans animation.
- Toutes les durées sont en millisecondes, les positions en pixels de scène. Le schéma est défini dans `packages/core/src/types.ts` et validé par `parseProject()` (erreurs localisées, ex. `$.sequences[0].layers[2].assetId`).

## Raccourcis de l'éditeur

| Touche | Action |
| --- | --- |
| Espace | Lecture / pause |
| Ctrl+Z / Ctrl+Maj+Z | Annuler / rétablir |
| Ctrl+S | Enregistrer (la sauvegarde est aussi automatique) |
| Ctrl+D | Dupliquer le calque |
| Ctrl+Entrée | Aperçu |
| Suppr | Supprimer l'image clé, le point d'arrêt ou le calque sélectionné |
| Flèches (+Maj) | Déplacer le calque de 1 px (10 px) |
| M / T | Point d'arrêt à la tête de lecture / nouveau calque texte |
| , / . | Image précédente / suivante |
| Maj (redimensionnement) | Conserver les proportions |
| Alt (glisser dans la timeline) | Désactiver le magnétisme |

## Vérifications

```bash
npm test             # 46 tests : core, player (jsdom), serveur (API réelle sur port éphémère)
npm run typecheck    # TypeScript strict sur les 4 paquets
```

Les parcours complets ont aussi été joués dans Chrome headless : création de projet, import, animation, aperçu, export en mode serveur et en mode navigateur ; lecture de l'export en `file://` et intégré dans une page tierce.

## Limites connues

- **Mode navigateur** : Chrome, Edge et Opera uniquement (Firefox et Safari n'offrent pas l'API d'accès aux dossiers). À la réouverture d'un projet, le navigateur redemande l'autorisation d'écriture. La conservation des dossiers dans IndexedDB d'une session à l'autre n'a pas pu être testée automatiquement : le Chrome headless plante en relisant une poignée de dossier depuis IndexedDB. **À vérifier à la main.**
- **Pages HTML importées** : seul le fichier `.html` est copié. Il doit être autonome (CSS, JS et images intégrés). En mode navigateur, il est servi par une URL `blob:` et ne peut de toute façon pas résoudre de chemins relatifs.
- **Ressources embarquées par URL** : beaucoup de sites interdisent l'affichage en iframe ; utilisez les URL d'intégration (ex. `youtube.com/embed/…`). Le moteur ne peut pas mettre en pause une iframe d'un autre domaine : une vidéo YouTube masquée continue sa lecture.
- **Son** : les navigateurs bloquent l'audio sans geste de l'utilisateur, d'où l'écran « lecture » initial (désactivable).
- Retirer un asset ne supprime pas son fichier ; un nouvel export ne supprime pas les anciens fichiers de `export/`.
- Le redimensionnement d'un calque pivoté au canvas est approximatif (le coin opposé peut glisser légèrement) ; la saisie numérique dans l'inspecteur reste exacte.
- Pas encore de multi-sélection ni de copier/coller entre séquences.

## Sécurité du serveur local

Écoute uniquement sur `127.0.0.1` ; en-tête `Host` vérifié (protection contre le DNS rebinding) ; routes sensibles soumises à un en-tête client personnalisé et à un contrôle d'origine (protection CSRF) ; chemins confinés au dossier du projet (`..`, chemins absolus et octets nuls refusés) ; écritures atomiques. La lecture des fichiers d'un projet se fait sans en-tête (contrainte des balises `<img>`/`<video>`), mais exige l'identifiant aléatoire du projet.
