# Guide d'intégration — intégrer un projet TurboMédia dans une page web

Ce guide explique, étape par étape, comment afficher un projet TurboMédia (une séquence ou un
projet entier) dans **n'importe quelle page HTML**, qu'elle appartienne au même site que les
fichiers du projet ou non. Deux modes sont couverts :

- **Mode A — Ressources locales** : le script du lecteur, le `sequence.json` et les assets font
  tous partie du site qui affiche la page (même nom de domaine, mêmes fichiers déployés ensemble).
- **Mode B — Ressources 100 % distantes** : le script du lecteur, le `sequence.json` *et* les
  assets sont chacun accessibles par une URL, potentiellement sur un serveur ou un CDN différent
  du site qui affiche la page.

Une annexe liste les capacités qui manquent encore pour que le mode B soit aussi simple et robuste
que le mode A.

## Vue d'ensemble : les trois ressources en jeu

Afficher un projet TurboMédia fait toujours intervenir trois choses, qui peuvent chacune être
locales ou distantes **indépendamment les unes des autres** :

| Ressource | Rôle | Exemple local | Exemple distant |
|---|---|---|---|
| **Script du lecteur** | moteur de rendu (aucune dépendance) | `/assets/turbomedia-player.js` | `https://cdn.mon-site.com/turbomedia-player.js` |
| **`sequence.json`** | description du projet (séquences, calques, images clés…) | `/media/ma-video/sequence.json` | `https://cdn.mon-site.com/ma-video/sequence.json` |
| **Assets** (images, vidéos, audio, SVG…) | fichiers référencés par `sequence.json` | `/media/ma-video/assets/photo.png` | n'importe quelle URL `https://…` |

`sequence.json` et le dossier `assets/` qui l'accompagne sont produits automatiquement par le
bouton **Exporter** de l'éditeur (menu du haut) : il écrit dans un dossier `export/` un `sequence.json`,
les assets utilisés, une copie du script du lecteur (`turbomedia-player.js`) et une page de démo. C'est
ce dossier qu'on recopie ou qu'on héberge dans les étapes ci-dessous.

## Intégration minimale (commune aux deux modes)

Dans tous les cas, l'intégration la plus simple ne demande **aucune ligne de JavaScript** : on
colle deux balises dans la page cible.

```html
<div data-turbomedia="CHEMIN_OU_URL_DE/sequence.json" data-mode="step"></div>
<script src="CHEMIN_OU_URL_DE/turbomedia-player.js" defer></script>
```

- La `<div>` est l'emplacement où le lecteur s'affiche (elle prend la taille que lui donne votre CSS).
- Le `<script>` (chargé une seule fois, même si la page contient plusieurs `<div data-turbomedia>`)
  scanne la page une fois chargée et monte automatiquement un lecteur dans chaque `<div>` trouvée.

Tout l'enjeu des deux modes ci-dessous est de savoir **où** placer ces deux chemins.

## Mode A — Ressources locales (intégrées au site)

Le site qui affiche la page héberge lui-même le script, le JSON et les assets.

**Étape 1 — Exporter le projet.** Dans l'éditeur, bouton **Exporter** → dossier `export/` contenant
`sequence.json`, `turbomedia-player.js`, `assets-manifest.json` et les assets utilisés.

**Étape 2 — Déployer ce dossier tel quel** sur votre serveur web, par exemple dans
`/media/ma-video/` (gardez `sequence.json` et son dossier `assets/` côte à côte : les chemins
d'assets à l'intérieur du JSON sont relatifs à l'emplacement du JSON, pas à celui de la page qui
l'affiche).

**Étape 3 — Coller le snippet** dans la page cible, avec des chemins relatifs ou absolus vers
*votre propre site* :

```html
<div data-turbomedia="/media/ma-video/sequence.json" data-mode="step" data-controls="true"></div>
<script src="/media/ma-video/turbomedia-player.js" defer></script>
```

C'est tout. Aucune requête réseau externe, aucun souci de CORS : tout vient du même site.

## Mode B — Ressources 100 % distantes (via URL)

Ici, rien n'est hébergé sur le site qui affiche la page — le script, le JSON et les assets peuvent
chacun vivre sur un hôte différent.

**Étape 1 — Héberger le script du lecteur** sur un serveur ou CDN que vous contrôlez, et noter son
URL publique (ex. `https://cdn.mon-site.com/turbomedia/turbomedia-player.js`). Il s'agit du même
fichier `turbomedia-player.js` que dans le mode A — simplement copié vers un hébergement accessible
par URL plutôt que servi par le site lui-même. ⚠️ Voir l'annexe : il n'existe pas aujourd'hui d'URL
officielle (CDN public) du lecteur — vous devez l'héberger vous-même.

**Étape 2 — Héberger `sequence.json` et ses assets**, eux aussi accessibles par URL, par exemple
`https://cdn.mon-site.com/turbomedia/ma-video/sequence.json`. Deux sous-cas possibles pour chaque
asset référencé dans le JSON :
- un chemin relatif (ex. `"src": "assets/photo.png"`) → résolu automatiquement par rapport à
  l'URL du `sequence.json` lui-même ; il suffit de déployer le dossier `assets/` au même endroit
  que le JSON, comme en mode A ;
- une URL absolue (ex. `"src": "https://images.mon-cdn.com/photo.png"`) → chargée telle quelle,
  depuis n'importe quel hôte tiers, sans rapport avec l'emplacement du JSON. C'est ce que montre
  le projet `demo/projects/remote-demo/sequence.json` de ce dossier (image et vidéo chacune sur un
  hôte public différent).

**Étape 3 — Autoriser le CORS sur l'hôte qui sert `sequence.json`.** Le navigateur charge ce fichier
via `fetch()`, une requête cross-origin si elle part d'un autre site : l'hôte doit répondre avec un
en-tête `Access-Control-Allow-Origin` (`*` ou le domaine de vos pages). Sans cet en-tête, le
chargement échoue silencieusement côté réseau (erreur CORS visible dans la console du navigateur).
Pour les *assets* eux-mêmes (images/vidéos/audio), ce n'est en revanche **pas nécessaire** pour un
affichage simple : une balise `<img>`/`<video>`/`<audio>` charge une URL cross-origin sans CORS.
(Voir cependant l'annexe pour la limite que cela introduit sur les effets audio.)

**Étape 4 — Coller le même snippet**, cette fois avec des URL absolues :

```html
<div data-turbomedia="https://cdn.mon-site.com/turbomedia/ma-video/sequence.json" data-mode="step"></div>
<script src="https://cdn.mon-site.com/turbomedia/turbomedia-player.js" defer></script>
```

C'est strictement le même mécanisme qu'en mode A : seule la nature des chemins (relatifs vs. URL
absolues) change.

## Mode mixte

Les deux modes ne sont pas exclusifs : un `sequence.json` hébergé localement peut très bien
référencer un asset sur une URL externe (cas déjà géré automatiquement, chaque asset étant résolu
indépendamment selon qu'il s'agit d'un chemin relatif ou d'une URL absolue), et inversement. Il n'y
a rien de spécial à faire : mélangez les chemins relatifs et les URL absolues librement à
l'intérieur d'un même `sequence.json`.

## Pour aller plus loin : contrôle par JavaScript, plusieurs projets

Le snippet déclaratif ci-dessus suffit pour afficher **un seul** projet. Pour construire quelque
chose comme ce site de démo (sélecteur de projets, onglets de séquences, barre d'état), il faut
piloter le lecteur par code — voir [`app.js`](./app.js) de ce dossier comme exemple de référence,
en particulier :

```js
import { TurboMediaPlayer } from './vendor/turbomedia-player.esm.js'; // ou window.TurboMedia avec le build classique

const player = await TurboMediaPlayer.load(hostElement, 'URL_ou_objet_sequence.json', {
  baseUrl: urlDuJson, // important si vous passez un objet déjà récupéré vous-même (voir app.js)
  mode: 'step',
  controls: true,
});

player.goToSequence(1);       // sauter à une séquence précise du même projet
player.on('step', (state) => /* … */ null);
player.destroy();             // à appeler avant de charger un autre projet dans le même conteneur
```

Le « catalogue » (`catalog.json` + liste de projets cliquables) de ce site de démo n'est **pas**
une fonctionnalité intégrée au lecteur : c'est un exemple de code applicatif, à adapter ou à
réécrire selon vos besoins (voir l'annexe, point 4).

## Paramètres disponibles (`data-*`)

| Attribut | Valeurs | Effet |
|---|---|---|
| `data-turbomedia` | URL ou chemin du `sequence.json` | ressource à charger |
| `data-turbomedia-json` | sélecteur CSS d'un `<script type="application/json">` | JSON déjà inline dans la page (utile en ouverture `file://`) |
| `data-mode` | `step` (défaut) \| `continuous` | pas-à-pas (clic pour avancer) ou lecture continue |
| `data-sequence` | id ou index | séquence de départ dans le projet |
| `data-base-url` | URL | base de résolution des chemins relatifs des assets (par défaut : URL du JSON) |
| `data-controls` | `false` | masque la barre de contrôle intégrée (précédent/lecture/suivant/plein écran) |
| `data-start-overlay` | `false` | retire l'écran « cliquer pour démarrer » (requis par les navigateurs pour autoriser le son — à ne désactiver que si vous gérez vous-même ce premier geste utilisateur) |
| `data-keyboard` | `false` | désactive les raccourcis clavier (flèches, Espace, F) |
| `data-loop` | `true` | reboucle sur la première séquence après la dernière |
| `data-click-to-advance` | `false` | désactive l'avancée au clic sur la zone du lecteur |

## Annexe — capacités manquantes et pistes d'évolution

Ce qui suit **ne fonctionne pas encore** ou demande une étape manuelle, identifié en préparant ce
guide. À garder pour une évolution future du lecteur, pas pour cette intégration-ci.

1. **Pas de script publié sur un CDN public.** Le mode B exige d'auto-héberger
   `turbomedia-player.js`/`.mjs` (copié depuis `packages/player/dist/`, ou depuis n'importe quel
   export de projet) : il n'existe aujourd'hui aucune URL officielle et stable à laquelle pointer.
   `packages/player/package.json` est marqué `"private": true` et n'est pas publié sur npm.
   Évolution proposée : publier le paquet sur npm (même sous un nom non encore « officiel ») pour
   bénéficier automatiquement d'une URL CDN gratuite via jsDelivr/unpkg, avec un chemin versionné.

2. **Pas de `crossOrigin` posé sur les éléments `<video>`/`<audio>`.** Tous les calques
   audio/vidéo sont systématiquement routés dans le graphe Web Audio partagé (`attachAudioChain`,
   dans `packages/player/src/renderer.ts`), y compris pour un simple réglage de volume/balance. Pour
   un asset distant (mode B) servi sans en-tête CORS, le navigateur « tainte » le flux : la lecture
   continue silencieusement (aucune erreur, aucun repli automatique) au lieu de restaurer le volume
   natif. Le repli existant (`media.volume` direct) ne se déclenche que si la *création* de la
   chaîne échoue, pas dans ce cas précis. Évolution proposée : poser
   `media.crossOrigin = 'anonymous'` avant d'affecter `media.src` lorsque `isExternalUrl(asset.src)`
   est vrai — nécessite en plus que l'hôte distant envoie les en-têtes CORS adéquats, ce qui reste
   hors du contrôle du lecteur.

3. **Pas de mécanisme de repli si l'hôte du `sequence.json` refuse le CORS.** `fetch()` échoue net ;
   il n'existe pas d'option de proxy, de JSONP ou de chargement alternatif. À documenter comme
   prérequis d'hébergement plutôt qu'à corriger dans le lecteur — mais un message d'erreur plus
   explicite (distinguant un 404 d'un blocage CORS) serait une amélioration possible de
   `TurboMediaPlayer.load()`.

4. **Le catalogue multi-projets est un exemple, pas un composant.** `demo/app.js` et
   `demo/catalog.json` montrent un pattern de sélecteur de projets, mais ce n'est pas une API du
   paquet `@turbomedia/player`. Une évolution possible serait un helper du type
   `TurboMedia.catalog(container, catalogUrl, options)` qui factoriserait ce besoin récurrent
   (liste de projets, onglets de séquences, chargement à la demande) pour éviter à chaque
   intégrateur de le réécrire.

5. **Pas de Subresource Integrity (SRI) documentée pour le script distant.** Lié au point 1 :
   sans build versionné et publié, il n'y a pas de hash stable à fournir dans
   `<script integrity="sha384-…">`. À revisiter une fois la publication (point 1) en place.
