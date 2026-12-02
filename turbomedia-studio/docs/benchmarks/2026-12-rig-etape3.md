# Mesures — squelette d'une image (étape 3, 2 décembre 2026)

**Poste** : MacBook Air, Intel Core i5-8210Y (sans ventilateur), Node 24.8. **Poste chargé pendant
les mesures** (charge moyenne ~11, surtout VS Code) : les valeurs absolues sont pessimistes et
bruitées ; on retient les ordres de grandeur.
**Protocole** (`npm run bench:skinning`) : calcul seul, sans rendu (le rendu d'une image riggée est
celui du warp — mêmes triangles, voir [2026-12-deform-etape2.md](2026-12-deform-etape2.md)). Chaîne
d'os en zigzag couvrant l'image.

- **Image animée** : `evaluateDeform` (warp + skinning) avec une pose différente à chaque image, tous
  les os tournant ; médiane (p95) sur 200 images après 20 de chauffe.
- **Calcul des poids automatiques** : fait une fois après chaque retouche du squelette (puis mémorisé) ;
  minimum de 15 calculs complets après 3 de chauffe (le minimum est le moins sensible à la charge).

| Maillage | Sommets | Os | Calcul des poids automatiques | Image animée (poids automatiques) | Image animée (poids peints) |
| --- | --- | --- | --- | --- | --- |
| 10 × 10 | 121 | 2 | 0,09 ms | 0,014 ms (0,057) | 0,013 ms (0,039) |
| 10 × 10 | 121 | 8 | 0,22 ms | 0,018 ms (0,075) | 0,017 ms (0,045) |
| 10 × 10 | 121 | 20 | 0,52 ms | 0,023 ms (0,604) | 0,022 ms (0,174) |
| 10 × 10 | 121 | 50 | 0,83 ms | 0,031 ms (0,635) | 0,022 ms (0,159) |
| 24 × 24 | 625 | 2 | 0,29 ms | 0,032 ms (0,950) | 0,030 ms (0,646) |
| 24 × 24 | 625 | 8 | 1,07 ms | 0,048 ms (2,538) | 0,048 ms (0,816) |
| 24 × 24 | 625 | 20 | 2,95 ms | 0,054 ms (1,136) | 0,066 ms (1,228) |
| 24 × 24 | 625 | 50 | 4,19 ms | 0,075 ms (0,465) | 0,056 ms (0,544) |
| 48 × 48 | 2 401 | 2 | 1,08 ms | 0,115 ms (1,086) | 0,115 ms (1,257) |
| 48 × 48 | 2 401 | 8 | 3,02 ms | 0,176 ms (1,319) | 0,153 ms (0,726) |
| 48 × 48 | 2 401 | 20 | 5,97 ms | 0,156 ms (0,736) | 0,163 ms (0,718) |
| 48 × 48 | 2 401 | 50 | 16,74 ms | 0,170 ms (0,955) | 0,185 ms (1,132) |

Les p95 élevés (jusqu'à 2,5 ms) sont des pauses du ramasse-miettes et de la machine chargée, pas le
calcul : ils n'augmentent pas avec la taille du problème.

## Lecture

1. **Le skinning ne coûte rien à l'animation** : moins de 0,2 ms par image dans le pire cas mesuré
   (2 401 sommets, 50 os), soit ~1 % d'une image à 60 i/s. Le nombre d'os n'y pèse presque pas
   (4 influences au plus par sommet, quel que soit le nombre d'os). Poids automatiques et peints
   coûtent pareil : les automatiques sont mémorisés. Ce qui limite le nombre de personnages animés
   simultanément reste le **rendu** (étape 2 : environ 5 calques 8 × 8 ou un calque 48 × 48 à 60 i/s
   sur ce poste).
2. **Poids automatiques** : de 0,1 à 17 ms après une retouche du squelette. Jamais recalculés pendant
   un glisser (les modes de repos n'affichent pas la pose) ni pendant une animation.
3. **Optimisation faite pendant l'étape** : la première version (normalisation générique, avec
   allocations par sommet) prenait 20 à 64 ms en 48 × 48 × 50 os ; le calcul direct des 4 plus fortes
   influences, sans allocation, donne exactement les mêmes poids (vérifié par un test) en 17 ms.

## Rendu d'images riggées animées (page de mesure, `?rig=8`)

`npm run bench:deform -- --quick --query="webglonly=1&rig=8"` : Chrome 158 headless, GPU réel (WebGL 2),
calques de 300 px, squelette de 8 os qui tournent tous à chaque image (skinning + rendu). **Même poste
chargé** : à comparer entre elles, pas avec les mesures de l'étape 2 prises sur un poste au repos.

| Maillage | 1 calque | 10 calques |
| --- | --- | --- |
| 10 × 10 | 51 i/s · 2,1 ms CPU | 12 i/s · 4,7 ms |
| 24 × 24 | 55 i/s · 1,7 ms | 19 i/s · 5,9 ms |
| 48 × 48 | 60 i/s · 1,8 ms | 15 i/s · 11,2 ms |

Un personnage riggé animé tient 50–60 i/s même chargé ; dix personnages ne les tiennent pas sur ce
poste, et ce n'est pas le squelette qui coûte (moins de 0,2 ms par calque, tableau ci-dessus) mais le
dessin et la recopie de dix canevas, déjà identifiés à l'étape 2 (piste : suppression de la recopie,
étape 4).

## Taille des fichiers

Squelette de 8 os (`JSON.stringify` de `deform.skeleton`) :

| Maillage | Poids automatiques (non stockés) | Poids peints, compact | Poids peints, indenté (un nombre par ligne) |
| --- | --- | --- | --- |
| 10 × 10 | 1,3 Ko | 4,9 Ko | 12 Ko |
| 24 × 24 | 1,3 Ko | 19 Ko | 55 Ko |
| 48 × 48 | 1,3 Ko | 71 Ko | 206 Ko |

D'où la décision d'écrire le fichier projet **indenté, mais avec les tableaux de nombres sur une ligne**
(`stringifyProject`) : trois fois plus léger pour un maillage dense, toujours lisible. Pas de fichier
binaire séparé à ce stade.

## À refaire

Sur un poste au repos, puis sur iPad et téléphone : après `npm run bench:deform -- --build-only`,
servir `packages/player/bench/dist/` en http et ouvrir `deform-bench.html?rig=8` sur l'appareil
(skinning et rendu compris). Aucun chiffre mobile n'est avancé ici sans mesure.

## Étape 5 : cinématique inverse et squelette de groupe

`npm run bench:skinning` (dernier tableau) : personnage en pièces détachées, un calque par os, deux
chaînes IK dont la cible bouge à chaque image ; mesuré : pose + IK + état de chaque calque (rattachement
rigide compris), médiane (p95) sur 200 images. Poste chargé (charge moyenne ~9).

| Calques (pièces) | Os | Chaînes IK | Par image |
| --- | --- | --- | --- |
| 4 | 4 | 2 | 0,15 ms (0,36) |
| 10 | 10 | 2 | 0,29 ms (1,07) |
| 30 | 30 | 2 | 0,80 ms (2,48) |

Première version : 0,17 / 0,48 / 1,20 ms — les déplacements des os étaient recalculés pour chaque
calque ; mémorisés par pose, le coût devient linéaire. Le rendu d'un calque rattaché rigidement est
celui d'un calque ordinaire (une transformation CSS) ; seul un calque plié entre plusieurs os redessine
son maillage.
