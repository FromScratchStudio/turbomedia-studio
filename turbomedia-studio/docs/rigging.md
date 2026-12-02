# Squelette : image unique, calques multiples, cinématique inverse (rigging)

Étapes 3 et 5 de l'extension « animation 2D ». Deux cas, comme le demande le cahier des charges :

- **image unique** (étape 3) : un squelette posé sur une image, dont les os entraînent le dessin autour
  d'eux (skinning, poids automatiques ou peints) ;
- **image multicouche** (étape 5) : un personnage dessiné en pièces détachées (un calque par partie)
  dans un **groupe** existant ; le squelette vit sur le groupe, chaque calque se rattache à un os (pièce
  rigide) ou à plusieurs (il se plie entre eux).

Dans les deux cas : **cinématique inverse à 2 segments** (bras, jambes) avec **contraintes de
rotation**, et une **déformation (warp) qui suit l'os** qui la porte — le test D (visage déformé + corps
articulé). La pose s'anime depuis l'étape 4 ([animation.md](animation.md)).

## Guide d'utilisation

1. Sélectionnez un calque **image** puis cliquez **🦴 Squelette** dans la barre d'outils de la scène
   (ou « Ajouter un squelette » dans l'inspecteur, section **Squelette**). L'image reçoit un squelette
   vide (et un maillage si elle n'en avait pas). Choisissez le mode dans la barre d'outils ou dans
   l'inspecteur.
2. **Créer des os** : glissez sur l'image, de l'articulation vers l'extrémité. Le nouvel os devient
   l'enfant de l'os sélectionné. Si vous partez de l'**extrémité** d'un os, le nouvel os s'y accroche
   (bras → avant-bras → main). Cliquer un os le sélectionne.
3. **Ajuster le repos** : glissez une articulation ou un os pour le placer exactement sur le dessin.
   Déplacer un coude ou un genou garde la main ou le pied en place. Glisser un os qui n'est pas accroché
   à son parent le déplace avec tous ses enfants.
4. **Poser** : glissez un os pour le faire pivoter autour de son articulation (Maj : par pas de 15°) ;
   glissez son articulation pour la déplacer. Les flèches ← → tournent l'os sélectionné de 1° (Maj :
   10°). Suppr remet l'os au repos. C'est cette pose que le lecteur affiche.
5. **Peindre les poids** : choisissez un os (cliquez son articulation ou son extrémité, ou dans la
   liste de l'inspecteur), puis peignez sur l'image pour renforcer son influence ; Alt+glisser la
   diminue. La zone rouge montre ce que l'os entraîne ; sans os choisi, chaque couleur montre l'os qui
   domine chaque zone. Rayon (pixels d'écran) et intensité du pinceau se règlent dans l'inspecteur.

Les modes « Créer », « Ajuster » et « Peindre les poids » travaillent sur la **pose de repos** :
l'image y est montrée non déformée, la pose étant conservée. Seul « Poser » montre la pose. **Aperçu**
(Ctrl+Entrée) montre le rendu final du lecteur.

Partout : Échap désélectionne, puis quitte l'outil ; Ctrl+Z / Ctrl+Maj+Z annulent et rétablissent
chaque geste (un glisser ou un coup de pinceau entier = une étape). Tant que l'outil est actif, il
capte les clics sur la scène, et Suppr ne supprime jamais le calque.

Dans l'inspecteur : la liste des os en arbre (pastille de couleur, ● si l'os est écarté de son repos),
le nom et le parent de l'os sélectionné (changer de parent ne déplace pas l'os), ses valeurs de repos
(position relative au parent, rotation, longueur, en pixels de l'image) ou de pose, et les boutons
**⟲ Poids automatiques**, **⟲ Tout au repos**, **✕ Retirer le squelette** (le maillage et le warp
restent).

### Poids automatiques, poids peints

Tant qu'on n'a pas peint, les poids sont **automatiques** : chaque zone de l'image suit les os les
plus proches de sa position de repos, avec une transition douce aux articulations. Ils sont recalculés
après chaque retouche du squelette. Au premier coup de pinceau, les poids courants sont figés puis
retouchés : ce qu'on voit est ce qu'on modifie. Le poids gagné par un os est pris aux autres os du
sommet ; le poids retiré leur est rendu ou, si le sommet ne dépendait que de cet os, revient aux os
que les poids automatiques y placeraient (à défaut, au parent). Un sommet n'est donc jamais
« orphelin ». **⟲ Poids automatiques** abandonne la peinture.

### Cas multicouche : squelette d'un groupe

1. Groupez les calques du personnage (Ctrl/Maj+clic sur leurs noms dans la timeline, puis Ctrl+G), et
   sélectionnez le **groupe** (clic sur sa ligne dans la timeline).
2. **🦴 Squelette** lui ajoute un squelette : tracez les os sur la scène comme pour une image (mêmes
   modes, sans la peinture de poids). Les os vivent dans le repère du groupe : déplacer, tourner ou
   agrandir le groupe emporte tout le personnage, pose comprise.
3. Sélectionnez chaque calque : section **Rattachement au squelette** de l'inspecteur. Cochez **un os**
   (la pièce le suit rigidement, autour de son articulation) ou **plusieurs** (une image se plie entre
   eux, comme une articulation souple — un maillage est créé au besoin ; 4 os au plus). **Rattacher à
   l'os le plus proche** fait le choix automatiquement. La place actuelle du calque est sa place quand
   les os sont au repos.
4. Posez et animez le groupe en mode **Poser** : les clés des os vont sur la ligne du groupe dans la
   timeline. Chaque calque garde ses propres réglages, y compris sa déformation (warp) et ses clips :
   une tête qui porte une expression animée l'emporte en tournant (test D).

Dissocier le groupe, ou en retirer un calque, reporte la position que l'os lui donnait (comme le reste
de la transformation du groupe) et retire le rattachement.

### Cinématique inverse et contraintes

- **◎ Ajouter une cible IK** (inspecteur, os sélectionné qui a un parent : avant-bras, tibia) : une
  cible apparaît au bout de l'os ; en mode **Poser**, glissez-la : l'os et son parent s'orientent pour
  l'atteindre (au plus près si elle est hors d'atteinte). **⇄ Plier de l'autre côté** choisit le sens
  du coude ou du genou ; la case **Cible IK active** rend la main à la pose directe. La cible s'anime
  comme un os (◇ sur « Cible X/Y »). Un os orienté par une cible ne se tourne plus directement : on
  déplace la cible.
- **Limiter la rotation** (os sélectionné, modes de repos) : bornes de la rotation de pose en degrés —
  un coude qui ne plie que d'un côté. Elles s'appliquent à la pose directe, à l'animation et à l'IK.

## Architecture

| Couche | Fichiers | Rôle |
| --- | --- | --- |
| Modèle | `packages/core/src/types.ts` (`Skeleton`, `Bone`, `BonePose`, `SkinWeights`) | Données sérialisées |
| Calcul (sans DOM) | `packages/core/src/deform/skeleton.ts` | Hiérarchie, transformations locales et globales, ordre parents d'abord |
| | `packages/core/src/deform/skinning.ts` | Linear Blend Skinning, poids automatiques, pinceau, ré-échantillonnage, ré-indexation |
| | `packages/core/src/deform/rig.ts` | Opérations d'édition immuables (os, articulations, parent, pose, poids) |
| Pipeline | `packages/core/src/deform/warp.ts` (`evaluateDeform`) | repos → warp → skinning |
| Lecture/validation | `packages/core/src/validate.ts` (`parseSkeleton`) | Format versionné |
| Rendu | `packages/player/src/deform/surface.ts`, `renderer.ts` (`setRestPoseLayer`) | Inchangé hors pose de repos : mêmes chemins WebGL / Canvas 2D que le warp |
| Cinématique inverse | `packages/core/src/deform/ik.ts` (`solveTwoBoneIk`, `resolvePose`) | Loi des cosinus, contraintes, pose effective mémorisée |
| Cas multicouche | `packages/core/src/deform/groupRig.ts`, `groupSkin.ts` ; `group.ts` (`computeLayerStateInSequence`, `bakeGroupIntoLayer`) | Squelette de groupe, rattachement rigide, pliage entre plusieurs os |
| Éditeur | `apps/editor/src/editor/RigOverlay.tsx`, `RigSection.tsx`, `BindingSection.tsx`, `rigGeometry.ts` (repère image ou groupe), `state/rigTool.ts` (+ `state/toolStore.ts`, socle commun avec l'outil Déformer) | Outil sur la scène (image ou groupe), inspecteur |

Le squelette ne connaît ni le DOM ni le rendu : le lecteur reçoit des positions de sommets et dessine
des triangles, exactement comme pour le warp. Aucune dépendance ajoutée ; le lecteur passe de 584 à
590 Ko.

### Données

```ts
Layer.deform.skeleton?: {
  aspect: number                       // largeur/hauteur du repère, fixée à la création
  bones: Bone[]                        // pose de REPOS, parents avant enfants
  pose?: Record<boneId, BonePose>      // pose courante = écart au repos ; absente = repos
  skin?: SkinWeights                   // poids peints ; absents = poids automatiques
}
Bone = { id, name, parentId?, x, y, rotation, length }   // relatifs au parent
BonePose = { rotation?, x?, y? }                          // écart, dans le repère du parent
SkinWeights = { bones: number[], weights: number[] }      // 4 emplacements par sommet (−1 = vide)
```

- **Repère** : celui du contenu de l'image, origine en haut à gauche, y vers le bas, unité = hauteur du
  contenu, l'image occupant `aspect` × 1. Il est **isotrope** (une rotation ne déforme pas l'os) et
  fixé à la création : si l'on étire ensuite le calque, le squelette suit le dessin au lieu de glisser.
- **Os** : articulation (`x`, `y`) et orientation (`rotation`, degrés, sens horaire) dans le repère de
  son parent — origine à la tête du parent, axe x le long du parent ; extrémité à `length` sur son axe.
  Les enfants se déduisent de `parentId`. Transformations locale (`boneLocal`) et globale
  (`boneWorlds`) sont calculées, pas stockées.
- **Pose** : séparée du repos, pour une distinction stricte Setup / Pose ; c'est elle que l'étape
  « animation » fera varier dans le temps. Une pose nulle n'est pas écrite dans le fichier.
- **Poids** : au plus **4 influences par sommet** (limite classique : elle borne le coût et suffit à une
  articulation, où 2 ou 3 os se partagent la zone), normalisées. Valeurs arrondies à 1/1 000 ; une
  influence de moins de 1 % est négligée. Un maillage 10 × 10 peint pèse environ 5 Ko de JSON ; un
  48 × 48 environ 70 Ko — le fichier projet écrit les tableaux de nombres sur une ligne
  (`stringifyProject`), sans quoi ce serait trois fois plus. Aucun fichier binaire séparé n'est
  nécessaire à ce stade.
- **Linear Blend Skinning** : chaque sommet (déjà warpé, au repos) devient la moyenne, pondérée par ses
  poids, des positions que lui donnerait chacun de ses os (pose × inverse du repos).
- **Poids automatiques** : inverse de la distance au segment de chaque os, à la puissance 4 (chaque zone
  suit nettement l'os le plus proche, une articulation se partage), 4 os au plus. Déterministes : le
  lecteur les recalcule à l'identique, ils ne sont pas stockés. Mémorisés par squelette de repos et par
  densité de grille : une pose animée ne les recalcule pas.

Les opérations d'édition du squelette (`addBone`, `moveBoneJoint`, `setBonePose`, `addIkChain`…) sont
communes à un calque et à un groupe (`RigTarget`) ; les canaux animés aussi (`ChannelHost` : la
déformation d'un calque, ou le squelette d'un groupe). Rien n'est dupliqué entre les deux cas.

**Étape 5, données ajoutées :**

```ts
Bone.minRotation?, Bone.maxRotation?                  // contrainte de rotation de pose (degrés)
Skeleton.ik?: { id, name, boneId, x, y, bend: 1 | -1, enabled }[]   // cible dans le repère du squelette
Group.rig?: { skeleton: Skeleton, tracks? }           // repère du groupe au repos, en px ; aspect = 1, pas de poids
Layer.bind?: { bones: string[] }                      // 1 os : rigide ; 2 à 4 os (image) : pliage
canal 'ik:<id>:x|y'                                   // cible IK animable
```

**Pipeline** : pose (base + timeline + clips) → contraintes → cinématique inverse (`resolvePose`) →
skinning de l'image, puis, pour un calque d'un groupe riggé : rattachement rigide (position et rotation
de l'os appliquées au calque, **avant** la transformation du groupe) ou pliage (le maillage, porté dans
le repère du groupe, est mélangé entre les os rattachés selon la distance de chaque sommet à leurs
segments de repos — mêmes poids automatiques que l'image unique — puis ramené dans le calque).

### Format et rétrocompatibilité

- Le squelette vit dans `deform` : un projet riggé est donc en **version 2**, comme un projet déformé ;
  de même pour un groupe riggé (`Group.rig`) ou un calque rattaché (`Layer.bind`).
  Les projets v1 s'ouvrent sans changement ; un éditeur antérieur refuse un document v2 plutôt que de
  perdre son squelette. La version 2 n'ayant pas encore été publiée (étape 2 non commitée), le format
  du squelette s'y ajoute sans nouvelle version.
- Lecture tolérante pour la hiérarchie : un parent inconnu ou un cycle fait de l'os une racine ; les os
  sont remis en ordre parents d'abord, et les poids ré-indexés en conséquence ; la pose d'un os inconnu
  est ignorée.
- Lecture stricte pour les poids : un nombre de valeurs qui ne correspond pas au maillage est une erreur
  localisée (`$.sequences[0].layers[2].deform.skeleton.skin.weights`), un id d'os en double aussi.
- Changer la densité du maillage **ré-échantillonne** les poids peints (la peinture est conservée, à la
  résolution près). Supprimer un os rattache ses enfants à son parent sans les déplacer, et transmet ses
  poids. Dupliquer un calque duplique son squelette.

### Rendu

Aucun chemin de rendu nouveau : le squelette produit des positions de sommets, dessinées par WebGL ou,
en repli, par Canvas 2D (notamment en `file://`), comme le warp. Un squelette au repos ne déforme rien :
l'image est alors dessinée telle quelle. Rien n'est redessiné tant que la pose ne change pas.

L'éditeur peut demander au renderer de montrer un calque riggé **au repos** (`setRestPoseLayer`) : c'est
ce qu'il fait pendant les modes qui travaillent au repos (outil Déformer, créer, ajuster, peindre).

## Mesures

`npm run bench:skinning` (Node 24, MacBook Air i5-8210Y ; détail et tableau complet :
[benchmarks/2026-12-rig-etape3.md](benchmarks/2026-12-rig-etape3.md)) :

- **Skinning d'une pose animée** : 0,01 à 0,2 ms par image de CPU, du maillage 10 × 10 avec 2 os au
  maillage 48 × 48 (2 401 sommets) avec 50 os — négligeable devant le rendu des triangles ; le nombre
  d'os n'y pèse presque pas (4 influences au plus par sommet).
- **Poids automatiques** (après chaque retouche du squelette) : 0,1 à 4 ms jusqu'en 24 × 24, 17 ms en
  48 × 48 avec 50 os. Jamais pendant un glisser : les modes de repos ne posent pas l'image.
- Le coût de rendu ne dépend pas du squelette : ce sont les mêmes triangles que le warp (voir
  [deformation.md](deformation.md#choix-technique-et-mesures)).

**Étape 5** (même banc, poste chargé — ordres de grandeur) : un personnage en pièces détachées animé —
pose, 2 chaînes IK résolues et état de chaque calque recalculés à chaque image — coûte 0,15 ms (4
pièces), 0,3 ms (10), 0,8 ms (30) par image. Une première version recalculait les déplacements de tous
les os pour chaque calque (1,2 ms pour 30 pièces) ; ils sont désormais calculés une fois par image.

## Limites connues

- **Rien n'est reconstruit sous un membre** d'une image unique : quand un bras se lève, la zone qu'il
  couvrait reste celle du dessin d'origine (avec des poids peints, le corps reste net mais la base du
  membre peut laisser une trace ; avec les poids automatiques, le corps est entraîné). C'est la raison
  d'être du cas multicouche : un membre dessiné sur son propre calque.
- **La grille fixe la netteté de la séparation** : une limite corps/membre qui tombe au milieu d'une
  cellule est cisaillée. Densifier le maillage la rend plus nette.
- **Poids automatiques par distance** : deux membres très proches s'influencent mutuellement ; à
  corriger au pinceau (image unique). Le **pliage** d'un calque entre plusieurs os du groupe n'utilise
  que les poids automatiques (pas de pinceau pour ce cas).
- **IK à 2 segments seulement** (bras, jambes) : pas de chaîne plus longue (colonne, queue) ni de
  contrainte autre que la rotation ; une chaîne oriente l'os et son parent direct.
- **Pas de clips sur un groupe** : le squelette d'un groupe s'anime sur la timeline (clés des os et des
  cibles) ; les clips restent propres à chaque image déformée.
- **Une image rattachée à plusieurs os perd son pliage** si on la sort du groupe (seule la partie
  rigide se reporte).
- **Rotation et translation seulement** : pas d'échelle ni d'étirement d'os (« squash & stretch »).
- Le LBS peut « pincer » une articulation très pliée (au-delà de ~90°), comme dans tous les moteurs
  qui l'utilisent.
- La sélection d'un calque rattaché se fait sur sa place réelle à l'écran ; le clic sur la scène
  sélectionne d'abord le groupe (comportement des groupes inchangé) — un calque se choisit dans la timeline.
- Firefox, Safari, iPadOS et mobiles : non vérifiés ; seul du calcul JavaScript et les deux rendus déjà
  en place sont utilisés.

## Vérifications

```bash
npm test               # cœur (squelette, skinning, poids, édition, lecture), rendu, outil de l'éditeur monté
npm run e2e:rig        # Tests B et F dans l'éditeur réel (Chrome piloté, vrais événements souris/clavier)
npm run e2e:hybrid     # cas multicouche + Test D + IK + Test F : grouper, rigger le groupe, rattacher, déformer, poser, cible IK, rouvrir
npm run demo:hybrid    # Test D (et G) : image unique (visage + tête/bras) et pièces détachées (pliage, IK, tête déformée)
npm run demo:rig       # export autonome (Test G pour le squelette), photographié en http et en file://
npm run bench:skinning # coût CPU du squelette selon sommets et os
```
