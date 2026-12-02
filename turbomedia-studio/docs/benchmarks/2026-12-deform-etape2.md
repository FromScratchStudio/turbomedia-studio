# Mesures — rendu des images déformées (étape 2, 1–2 décembre 2026)

**Poste** : MacBook Air, Intel Core i5-8210Y (sans ventilateur), Intel UHD 617 ; Chrome 158 en mode
headless, GPU réel (`ANGLE Metal Renderer: Intel(R) UHD Graphics 617`), WebGL 2, densité d'écran 1.
**Protocole** (`npm run bench:deform`) : image 1024 × 1024 générée, calques de 300 × 300 px, un point
souple dont la valeur change à **chaque image** (tout est réévalué et redessiné : pire cas ; une
déformation statique ne redessine rien), 120 images mesurées après 10 images de chauffe.
CPU = temps de mise à jour des calques par image ; i/s = images effectivement affichées
(`requestAnimationFrame`), qui inclut le travail GPU et la composition.

> **Fiabilité** : la machine se bride thermiquement au fil des mesures (le cas témoin — 20 canevas
> recopiés à chaque image — tient 60 i/s en début de session, 38–47 i/s après plus d'une heure). Les
> tendances sont nettes ; les valeurs au milieu de la plage sont à ±30 %. À refaire sur les appareils
> cibles (iPad, téléphones) avant d'en tirer des seuils.

## 1. Canvas 2D (médiane des intervalles ; session « froide »)

| Maillage | Triangles | 1 calque | 5 calques | 10 calques | 20 calques |
| --- | --- | --- | --- | --- | --- |
| 8 × 8 | 128 | 60 i/s · 1,3 ms | 60 i/s · 4,8 ms | 20 i/s · 13,7 ms | 12 i/s · 33,6 ms |
| 16 × 16 | 512 | 60 i/s · 3,2 ms | 20 i/s · 22,7 ms | 7,5 i/s · 63 ms | 4,3 i/s · 128 ms |
| 24 × 24 | 1 152 | 30 i/s · 7,8 ms | 10 i/s · 48 ms | 5,5 i/s · 97 ms | 2,6 i/s · 202 ms |
| 32 × 32 | 2 048 | 8,6 i/s · 33 ms | 1,6 i/s · 326 ms | — | — |
| 48 × 48 | 4 608 | 12 i/s · 29 ms¹ | — | 1 i/s · 325 ms¹ | — |

¹ passe rapide (`--quick`), 60 images. « — » : non mesuré (session interrompue : ces cas prenaient
plusieurs secondes par image, l'issue ne faisait pas de doute).

## 2. WebGL, sans puis avec regroupement des dessins (moyenne des intervalles · % d'images à l'heure)

| Maillage | 1 calque | 5 calques | 10 calques | 20 calques |
| --- | --- | --- | --- | --- |
| 8 × 8 | 60 → 60 | 34,5 → **60** | 19 → **45,9** | 12,6 → **20,3** |
| 16 × 16 | 59 → 37,9² | 20,9 → **28,5** | 12 → **21,4** | 7,5 → **19,1** |
| 24 × 24 | 60 → 52,6² | 45 → 38,5² | 23,7 → **26,3** | 6,7 → **14,5** |
| 32 × 32 | 60 → 52,9² | 22,7 → **37,3** | 11,6 → **27,1** | 13 → **17,4** |
| 48 × 48 | 60 → 50,7² | 24 → **34,6** | 11,2 → **26** | 6,6 → **12,5** |

CPU par image, avec regroupement : 0,5–1,8 ms pour un calque, 3–6 ms pour 10 calques jusqu'en 32 × 32,
11 ms pour 10 calques en 48 × 48, 25 ms pour 20 calques en 48 × 48.

² À un seul calque, les deux variantes font exactement le même travail : l'écart est le bridage
thermique (la passe « avec » a tourné en second, sur une machine plus chaude — ses gains sont donc
plutôt sous-estimés).

## 3. Page ouverte en `file://`

WebGL refuse l'image locale (`texImage2D` : SecurityError) ; le repli Canvas 2D dessine bien le calque
(`path: canvas2d`), à 60 i/s pour un calque 10 × 10. Vérifié aussi sur l'export de démonstration
(`npm run demo:warp`).

## Décisions

1. **Rendu par défaut : WebGL, repli Canvas 2D** — 3 à 30 fois moins de CPU, seul à tenir les maillages
   denses.
2. **Regroupement des dessins WebGL activé** — la recopie du tampon WebGL partagé vers chaque canevas
   imposait une synchronisation GPU par calque ; regroupées, une seule par image.
3. **Piste pour l'étape 4** (animation de plusieurs personnages) : supprimer la recopie elle-même
   (`OffscreenCanvas.transferToImageBitmap` vers un contexte `bitmaprenderer`, sans copie), puis
   remesurer — le cas témoin montre que la composition de 20 canevas n'est pas le facteur limitant.
