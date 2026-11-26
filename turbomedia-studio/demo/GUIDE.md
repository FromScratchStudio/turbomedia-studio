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

## Plusieurs projets : `TurboMedia.catalog()`

Le snippet déclaratif `data-turbomedia` ci-dessus suffit pour afficher **un seul** projet. Pour un
sélecteur de plusieurs projets avec onglets de séquences — exactement ce que fait ce site de
démo — le script importé prend lui-même tout en charge, sans code à écrire :

```html
<div data-turbomedia-catalog="CHEMIN_OU_URL_DE/catalog.json" data-mode="step"></div>
<script src="CHEMIN_OU_URL_DE/turbomedia-player.js" defer></script>
```

`catalog.json` liste uniquement des métadonnées légères (son contenu, pas celui des projets) :

```json
{
  "title": "Mes démos",
  "projects": [
    { "id": "intro", "title": "Introduction", "description": "Texte facultatif", "path": "intro/sequence.json" },
    { "id": "produit", "title": "Vidéo produit", "path": "https://cdn.exemple.com/produit/sequence.json" }
  ]
}
```

`path` suit la même règle que les deux modes ci-dessus : chemin relatif (résolu par rapport à
l'URL de `catalog.json` lui-même, pas à celle de la page) ou URL absolue, librement mélangeables
dans la même liste. Le widget ne récupère le contenu d'un projet qu'au moment où il est
sélectionné (chargement à la demande), construit lui-même la liste de projets, les onglets de
séquence et une barre d'état, et détruit proprement l'ancien lecteur à chaque changement de
projet.

Pour piloter le catalogue par code plutôt que par attributs (ou pour n'afficher **qu'un seul**
projet avec un contrôle fin, sans sélecteur), utilisez l'API JavaScript — voir [`app.js`](./app.js)
de ce dossier comme exemple de référence :

```js
import { catalog } from './vendor/turbomedia-player.esm.js'; // ou window.TurboMedia avec le build classique

const instance = await catalog(hostElement, 'URL_de/catalog.json', { mode: 'step', controls: true });

instance.on('projectchange', ({ project, player }) => /* … */ null);
instance.select('produit');   // changer de projet par id (ou par index)
instance.currentPlayer?.goToSequence(1); // piloter le lecteur du projet courant comme d'habitude
instance.destroy();           // libère le lecteur courant et retire le widget du DOM
```

Pour un seul projet sans sélecteur, l'API bas niveau `TurboMediaPlayer.load(hostElement, source, options)`
(utilisée en interne par `catalog()`) reste disponible directement, avec les mêmes options que la
version déclarative (`mode`, `baseUrl`, `controls`…).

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
| `data-turbomedia-catalog` | URL ou chemin du `catalog.json` | monte un sélecteur multi-projets (voir ci-dessus) à la place d'un lecteur unique ; accepte aussi `data-mode`, `data-controls`, `data-start-overlay`, `data-keyboard`, `data-loop`, `data-click-to-advance` |
| `data-select` | id ou index | projet sélectionné au chargement (avec `data-turbomedia-catalog`, défaut : le premier) |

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

4. ~~Le catalogue multi-projets est un exemple, pas un composant.~~ **Résolu** : `TurboMedia.catalog()`
   (et l'attribut déclaratif `data-turbomedia-catalog`) fait maintenant partie du paquet
   `@turbomedia/player` (`packages/player/src/catalog.ts`) — ce site de démo (`demo/app.js`) l'utilise
   lui-même plutôt que de réimplémenter le pattern.

5. **Pas de Subresource Integrity (SRI) documentée pour le script distant.** Lié au point 1 :
   sans build versionné et publié, il n'y a pas de hash stable à fournir dans
   `<script integrity="sha384-…">`. À revisiter une fois la publication (point 1) en place.

6. **Le widget catalogue impose sa propre mise en page.** `TurboMedia.catalog()` construit un
   agencement fixe (barre latérale de projets + onglets + lecteur + statut, classes `tm-catalog__*`
   surchargeables en CSS mais pas restructurables). Un intégrateur voulant une disposition
   radicalement différente (ex. carrousel plutôt que liste) doit revenir à l'API bas niveau
   (`TurboMediaPlayer` + sa propre liste de projets, comme l'ancienne version de ce site de démo).
   Évolution possible : exposer les événements/données sans le DOM imposé (mode « headless »), ou
   un point d'extension pour personnaliser le rendu de chaque élément de liste.

## Intégration dans une page quelconque d'un site statique

Tout ce qui précède fonctionne nativement sur un site **statique** (pages HTML/CSS/JS pures, sans
serveur applicatif) — c'est même le cas d'usage le plus direct : le lecteur ne demande qu'un
fichier JSON et des fichiers médias, exactement ce que servent par défaut GitHub Pages, Netlify,
Vercel (mode statique), Cloudflare Pages, un bucket S3, ou un simple dossier servi par Nginx/Apache.
Aucune configuration serveur n'est nécessaire au-delà de ce que le site fait déjà.

**Exemple concret.** Un site avec cette arborescence :

```
mon-site/
├── index.html
├── about/
│   └── equipe.html            ← page arbitraire, peu importe sa profondeur
├── turbomedia-player.js       ← copié depuis un export de l'éditeur
└── media/
    └── lancement/
        ├── sequence.json
        └── assets/…
```

Dans **n'importe quelle page**, y compris `about/equipe.html` malgré sa profondeur, le même
snippet fonctionne sans aucun ajustement si les chemins commencent par `/` (relatifs à la racine
du site plutôt qu'à la page) :

```html
<div data-turbomedia="/media/lancement/sequence.json" data-mode="step"></div>
<script src="/turbomedia-player.js" defer></script>
```

C'est l'astuce pratique à retenir pour un site statique à plusieurs pages : préférer des chemins
**relatifs à la racine du site** (`/media/…`) plutôt que relatifs à la page (`../../media/…`), pour
pouvoir copier-coller le même extrait n'importe où sans le recalculer selon la profondeur de la page.

**Piège GitHub Pages (sites de projet).** Un site de *projet* GitHub Pages (par opposition à un
site *utilisateur*) est servi sous un sous-chemin, `https://utilisateur.github.io/mon-repo/`, pas à
la racine du domaine. Un chemin `/media/…` pointerait alors à tort vers
`https://utilisateur.github.io/media/…` (hors du site). Deux solutions :
- ajouter `<base href="/mon-repo/">` dans le `<head>` de chaque page : les chemins `/media/…`
  redeviennent corrects sans rien changer au snippet ;
- ou utiliser des chemins relatifs à la page (`../media/…`, `../../media/…`…), à recalculer selon
  la profondeur de chaque page.

**CORS et hébergement statique.** Tant que le script, `sequence.json`/`catalog.json` et les assets
restent tous sur le **même** site statique (mode A), aucune configuration CORS n'est nécessaire,
quel que soit l'hébergeur. Si vous les répartissez sur plusieurs hôtes (mode B), la configuration
dépend de l'hébergeur de `sequence.json`/`catalog.json` (celui des simples assets n'en a pas besoin,
voir plus haut) :
- **Netlify** : fichier `_headers` à la racine du site publié, pour ajouter `Access-Control-Allow-Origin`.
- **Vercel** : en-têtes déclarés dans `vercel.json`.
- **S3 / Cloudflare R2** : configuration CORS du bucket.
- **GitHub Pages ne permet pas de configurer d'en-têtes de réponse personnalisés** — impossible
  d'y activer le CORS. Un `sequence.json`/`catalog.json` hébergé sur GitHub Pages ne peut donc être
  chargé que par des pages de ce même site GitHub Pages (mode A), pas depuis un autre domaine.

**Export direct vers le site.** Le dossier produit par le bouton **Exporter** de l'éditeur
(`sequence.json`, assets, `turbomedia-player.js`, page de démo) peut être déposé tel quel dans le
dossier source de votre générateur de site statique (ex. `public/`, `static/`, `_site/`, `dist/`
selon l'outil) : il est alors publié avec le reste du site au déploiement suivant, sans étape de
build supplémentaire côté TurboMédia.
