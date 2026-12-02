# Déformation d'image (warp)

Étape 2 de l'extension « animation 2D » : une image peut être pliée, étirée ou renflée localement
à l'aide d'un maillage. Le même maillage sert au squelette (étape 3, voir [rigging.md](rigging.md)) ;
l'animation des déformations viendra à l'étape suivante. Cette page décrit ce qui est livré et
opérationnel aujourd'hui.

## Guide d'utilisation

1. Sélectionnez un calque **image** puis cliquez **🕸 Déformer** dans la barre d'outils de la scène
   (ou « Rendre déformable » dans l'inspecteur, section **Déformation**). Un maillage proportionné à
   l'image est créé (10 cellules sur le plus grand côté).
2. Choisissez le mode dans la barre d'outils ou l'inspecteur :
   - **Points du maillage** (précis) : cliquez un sommet et glissez. Maj+clic ajoute ou retire un
     sommet de la sélection ; glisser dans le vide sélectionne par rectangle ; les flèches déplacent
     la sélection de 1 px (Maj : 10 px) ; Suppr remet la sélection au repos.
   - **Points souples** (organique) : glissez n'importe où sur l'image pour poser un point et tirer la
     matière autour ; l'influence décroît progressivement jusqu'au rayon du point (cercle pointillé).
     Glissez un point existant pour le reprendre ; Alt+clic ou Suppr le retire. Le rayon du point
     sélectionné (ou des prochains points) se règle dans l'inspecteur, en % de la hauteur de l'image.
3. Décochez **Maillage** pour juger le résultat sans la grille ; **Aperçu** (Ctrl+Entrée) montre le
   rendu final du lecteur.
4. Échap désélectionne, puis quitte l'outil. Ctrl+Z / Ctrl+Maj+Z annulent et rétablissent chaque geste
   (un glisser entier = une seule étape).

Dans l'inspecteur : densité de la grille (1 à 48 colonnes/lignes — la forme déjà sculptée est
conservée quand on la change), **Ignorer les zones transparentes** (retire les cellules vides du
maillage : moins de points à manipuler et à dessiner), **Tout réinitialiser**, **Retirer**.

Tant que l'outil est actif, il capte les clics sur la scène et Suppr ne supprime jamais le calque.

L'image déformée reste un calque ordinaire : position, taille, rotation, échelle, opacité, ordre,
groupes, recadrage, masque, bordure, effets, trajectoire, interactions et navigation fonctionnent
comme avant. Elle peut déborder de son cadre (sauf en ajustement « Couvrir », rogné comme
l'image d'origine).

## Architecture

| Couche | Fichiers | Rôle |
| --- | --- | --- |
| Modèle | `packages/core/src/types.ts` (`LayerDeform`, `DeformMesh`, `SoftDeformer`) | Données sérialisées |
| Calcul (sans DOM) | `packages/core/src/deform/mesh.ts`, `warp.ts`, `edit.ts` | Grille, UV, triangles, zones transparentes ; évaluation ; opérations d'édition immuables |
| Lecture/validation | `packages/core/src/validate.ts` (`parseDeform`), `version.ts` | Format versionné |
| Rendu | `packages/player/src/deform/` (`surface.ts`, `webgl.ts`, `canvas2d.ts`) | Adaptateur de rendu, découplé du calcul |
| Intégration | `packages/player/src/renderer.ts` | Un calque image déformé = un canevas au lieu d'un `<img>` |
| Éditeur | `apps/editor/src/editor/WarpOverlay.tsx`, `DeformSection.tsx`, `warpGeometry.ts`, `state/warpTool.ts`, `services/meshTrim.ts` | Outil sur la scène, inspecteur |

### Données

```ts
Layer.deform?: {
  mesh: { cols, rows, trim, cull? }   // grille régénérée de façon déterministe : ni sommets ni UV stockés
  offsets?: number[]                  // déplacement direct par sommet [dx0, dy0, dx1, dy1, …]
  deformers: SoftDeformer[]           // points souples { id, u, v, dx, dy, radius }
  skeleton?: Skeleton                 // squelette (étape 3) : voir rigging.md
}
```

Toutes les coordonnées sont normalisées (0–1) dans le **rectangle du contenu** de l'image (selon
`fit`, même calcul qu'`object-fit`) : la déformation suit les redimensionnements du calque. Le rayon
d'un point souple est mesuré en hauteurs de contenu, dans l'espace des pixels (zone circulaire même
sur une image non carrée). Valeurs arrondies à 1/10 000 : un maillage 10 × 10 déformé pèse quelques
Ko dans le JSON — aucun fichier binaire séparé n'est nécessaire.

Pipeline d'évaluation (`evaluateDeform`) : position de repos → déplacements directs → déformateurs
(chacun lit la position de repos, donc l'ordre n'influe pas) → skinning par le squelette s'il y en a
un (étape 3). Le warp s'applique **avant** le skinning : une déformation du visage suit l'os de la
tête. L'outil Déformer travaille donc sur l'image au repos : tant qu'il est actif, une image riggée
est montrée dans la pose de repos de son squelette.

**Extensibilité** : `Deformer` est une union ; ajouter rotation locale, torsion, courbure ou
squash & stretch = un type, une entrée dans `DEFORMER_EVALUATORS`, une lecture dans `validate.ts`.

### Format et rétrocompatibilité

- Un projet est écrit en **version 2 seulement s'il contient une déformation** (`withFormatVersion`,
  appelé à la sauvegarde et à l'export) ; sinon il reste en version 1.
- Les projets v1 existants s'ouvrent sans changement.
- Un éditeur ou un lecteur antérieur **refuse** un document v2 au lieu de l'ouvrir en perdant les
  déformations (sa validation ignorerait les champs inconnus et les effacerait au réenregistrement).
- Des déplacements dont le nombre ne correspond pas à la grille déclenchent une erreur localisée
  (`$.sequences[0].layers[2].deform.offsets`) ; une déformation sur un calque non image est ignorée.

### Rendu

Le contenu d'un calque déformé est un `<div>` (la boîte du calque, transformée/masquée/filtrée par le
renderer exactement comme l'était le `<img>`) contenant un `<canvas>` qui couvre la zone déformée.
Rien n'est redessiné tant que ni la déformation, ni la taille, ni la résolution d'affichage ne
changent : une déformation statique ne coûte rien image après image. La résolution suit l'affichage
(densité d'écran × zoom, par pas de 0,25) sans dépasser celle de l'image ; côté maximal 4 096 px.

Deux chemins, choisis automatiquement (`auto`, par défaut — option `deformBackend` du lecteur ou
attribut `data-deform-backend="auto|webgl|canvas2d"`) :

- **WebGL** (WebGL 2 si disponible, sinon 1) : **un seul contexte partagé par document** (les
  navigateurs en limitent le nombre), textures partagées par URL avec comptage des utilisateurs,
  mipmaps (WebGL 2), restauration après perte de contexte. Les dessins d'une même image sont
  **regroupés** : tracés dans des zones distinctes du tampon partagé, puis recopiés dans les canevas
  des calques en une seule synchronisation GPU (voir les mesures).
- **Canvas 2D** (repli) : un triangle = un `clip` + une transformation affine. Utilisé quand WebGL est
  indisponible ou refuse l'image — **notamment pour un export ouvert directement depuis le disque
  (`file://`)**, cas vérifié dans Chrome.

Capture PNG et loupe : le contenu des canevas est recopié (un canevas cloné est vide).

## Choix technique et mesures

Aucune dépendance ajoutée. PixiJS/Three.js écartés : ils imposent leur propre graphe de scène,
incompatible avec le rendu DOM/CSS existant (masques SVG, `backdrop-filter`, iframes, ordre mêlé),
pour 200 à 600 Ko de plus. Le lecteur passe de 562 à 584 Ko (essentiellement les polices intégrées).

Le rendu par défaut a été tranché par le banc `npm run bench:deform` (Chrome 158, MacBook Air
Intel i5-8210Y / UHD 617, GPU réel via ANGLE-Metal, image 1024 px, calques de 300 px redessinés à
CHAQUE image — pire cas : une déformation statique ne redessine rien). Détail :
[benchmarks/2026-12-deform-etape2.md](benchmarks/2026-12-deform-etape2.md).

- **Canvas 2D** : fluide (60 i/s) pour 1 calque jusqu'à 16 × 16 ; 30 i/s à 24 × 24 ; 8,6 i/s à 32 × 32 ;
  20 i/s ou moins dès 10 calques animés.
- **WebGL** : 0,5–2 ms de CPU par calque même en 48 × 48 ; 60 i/s pour un calque à toutes les densités.
- **Décision** : `auto` = WebGL, repli Canvas 2D. Le regroupement des dessins WebGL est conservé
  (gain mesuré de ×1,4 à ×2,3 dès plusieurs calques animés).

## Limites connues

- Maillage en **grille** (avec retrait des zones transparentes) ; pas encore de triangulation suivant
  le contour de l'image.
- Les points souples s'animent (étape 4, voir [animation.md](animation.md)) ; les **sommets déplacés
  directement** ne s'animent pas.
- Plusieurs calques déformés **animés simultanément** ne tiennent pas 60 i/s sur une machine modeste :
  sur le poste de mesure, ~5 calques en 8 × 8, un seul en 48 × 48. Mesures à refaire sur iPad et
  téléphone (ouvrir `packages/player/bench/dist/deform-bench.html` après `npm run bench:deform --
  --build-only`, servi en http).
- Canvas 2D : dans les zones semi-transparentes, un liseré à peine plus opaque peut apparaître le long
  des arêtes des triangles (chevauchement anti-jointures de 0,6 px). WebGL n'a pas ce défaut.
- Les zones transparentes sont analysées une fois (mémorisées dans le projet) : après remplacement de
  l'image, décocher/recocher l'option pour les recalculer.
- Le clic de sélection d'un calque se fait sur son cadre d'origine, pas sur la partie qui déborde.
- Une image d'une autre origine sans CORS est dessinée en Canvas 2D et ne peut pas être capturée en PNG
  (même limite que les images non déformées).
- Firefox, Safari, iPadOS et mobiles : non mesurés automatiquement à cette étape (seul Chrome est
  pilotable sans configuration) ; le code n'utilise que des API standard (WebGL 1/2, Canvas 2D).

## Vérifications

```bash
npm test               # tests unitaires et d'intégration (cœur, rendu sous jsdom, outil de l'éditeur)
npm run e2e:warp       # Tests A et F dans l'éditeur réel (Chrome piloté, vrais événements souris/clavier)
npm run demo:warp      # export autonome (Test G pour le warp), photographié en http et en file://
                       # (script commun : packages/player/bench/demo.mjs --demo=warp|rig)
npm run bench:deform   # banc de mesure ; --quick, --headed, --build-only, --query=webglonly=1&batch=0
```
