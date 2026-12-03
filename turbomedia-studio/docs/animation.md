# Animation des déformations (images clés, courbes de Bézier, clips)

Étape 4 de l'extension « animation 2D ». La pose des os et le décalage des points souples s'animent
de deux façons complémentaires :

- **sur la timeline de la séquence**, avec les mêmes images clés que les propriétés d'un calque
  (position, opacité…) : l'animation fait partie du récit, case après case ;
- **par des clips** : animations autonomes (respiration, salut…) qui tournent sur leur propre temps,
  **y compris pendant que la séquence attend un clic** à un point d'arrêt.

Une nouvelle courbe, **Bézier**, s'ajoute aux courbes d'interpolation existantes, pour toutes les
propriétés animables (pas seulement les déformations).

## Guide d'utilisation

### Images clés sur la timeline

1. Outil **🦴 Squelette**, mode **Poser** (ou outil **🕸 Déformer**, points souples), puis sélectionnez un
   os (ou un point souple).
2. Dans l'inspecteur, chaque réglage a son bouton **◇** : il ajoute une image clé à la tête de lecture
   (◆ = une clé à cet instant ; ◇ doré = réglage animé ailleurs). Section **Squelette** pour un os
   (rotation, décalage X/Y), section **Déformation** pour un point souple (décalage X/Y).
3. Déplacez la tête de lecture, puis posez l'os sur la scène (ou tapez une valeur) : dès qu'un réglage a
   une clé, chaque modification crée ou met à jour la clé à la tête de lecture — exactement comme les
   propriétés d'un calque. Sans clé, une modification change la pose de base (comportement de l'étape 3).
4. Les clés apparaissent dans la timeline, sur la ligne du calque (losanges) : glisser pour les
   déplacer, Suppr pour les supprimer, clic pour choisir leur **courbe** dans l'inspecteur. Déplacer le
   calque dans le temps emporte ses clés.

### Courbe de Bézier

Dans la section **Image clé** de l'inspecteur (clé sélectionnée dans la timeline), choisissez
**Courbe de Bézier (personnalisée)** : une courbe de départ (douce, sinusoïdale, départ vif,
dépassement, anticipation, élan) puis, si besoin, ses quatre valeurs `x1 y1 x2 y2` — les mêmes que
`cubic-bezier()` en CSS. Le tracé montre la courbe ; elle peut sortir du cadre (dépassement, rebond).
Elle s'applique entre cette clé et la suivante, pour toute propriété ou tout réglage de déformation.

### Clips

Section **Clips d'animation** de l'inspecteur (image déformable) :

1. **＋ Nouveau clip** crée un clip de 2 s en boucle et ouvre son édition : la scène montre le clip à son
   temps local, réglé par le curseur de la section (▶ pour l'aperçu en lecture).
2. Posez les os (bouton **🦴 Poser les os**) ou tirez les points souples (**🕸 Points souples**) : dans un
   clip, **chaque réglage crée une clé** à l'instant du curseur. Les boutons ◇ de l'inspecteur agissent
   eux aussi dans le clip. Les clés du clip sont listées (◆ 0,50 s…) : clic pour y aller, courbe et
   suppression juste en dessous.
3. Réglez **durée**, **vitesse**, **transition d'entrée** (fondu depuis l'état précédent), **en boucle**,
   et **clip de fond** : ce clip-là tourne en boucle dans le lecteur dès que l'image est à l'écran.
4. **✓ Terminer l'édition** revient à la timeline.

Les autres clips se lancent aujourd'hui **par programme** (voir l'API du lecteur) ; les déclencheurs
(clic sur le personnage, survol, entrée dans la séquence, point d'arrêt, visibilité) sont l'objet de
l'étape suivante.

### API du lecteur

```js
const player = TurboMedia.getPlayer('#mon-turbomedia');
player.playClip(layerId, 'Salut', { transition: 200 }); // nom ou id ; false si introuvable
player.stopClip(layerId);                                // fondu vers la timeline
player.pauseClips(); player.resumeClips();               // un calque, ou tous
player.setClipSpeed(layerId, 1.5);
player.clipState(layerId);                               // { clip: 'Salut', paused: false }
player.on('clipend', (state) => console.log(state.clip)); // { layerId, clipId, name } — clip non bouclé terminé
```

Un clip non bouclé qui se termine garde sa dernière image puis cède la place au clip de fond (ou rend la
main à la timeline), en fondu.

## Architecture

| Couche | Fichiers | Rôle |
| --- | --- | --- |
| Modèle | `types.ts` (`Keyframe.bezier`, `LayerDeform.tracks/clips/autoplayClipId`, `AnimationClip`, `DeformChannel`) | Données sérialisées |
| Courbes | `easing.ts` (`cubicBezier`, `applyEasing`) | Bézier comme en CSS (Newton puis dichotomie) |
| Canaux | `deform/channels.ts` | Nom des canaux, valeur de base, application de valeurs, échantillonnage à l'instant `t` (mémorisé), clips |
| Édition | `deform/animate.ts` ; `edit.ts` (fonctions génériques de clés étendues aux déformations) | Opérations immuables : clés, courbes, clips |
| Lecture des clips | `deform/mixer.ts` (`ClipMixer`) | Temps propre, vitesse, pause, fondus — sans DOM, testé seul |
| Rendu | `player/src/renderer.ts` | Déformation effective = timeline puis clips (lecteur) ou aperçu de clip (éditeur), mémorisée |
| Horloge | `player/src/player.ts` | Horloge de fond, API `playClip`…, événement `clipend` |
| Éditeur | `deformAnimation.ts`, `AnimatedChannelField.tsx`, `ClipSection.tsx`, `components/BezierField.tsx`, `state/clipEdit.ts` | Clés ◇/◆, édition de clips, courbe de Bézier |

Les outils de la scène (Squelette, Déformer) et l'inspecteur passent par un point d'entrée unique
(`deformAnimation.ts`) qui décide : clé dans le clip en cours d'édition, clé sur la timeline si le
réglage est animé, ou valeur de base. Ils montrent toujours ce qu'on édite.

**Réutilisation** : les canaux de déformation utilisent le type `Keyframe`, `sampleTrack`,
`upsertKeyframe` et les courbes existants ; la timeline n'a pas changé — ses fonctions génériques
(`keyframeTimes`, `moveKeyframesAt`, `removeKeyframesAt`, `moveLayerInTime`, `setKeyframesEaseAt`)
couvrent désormais aussi les clés de déformation d'un calque.

### Données

```ts
Keyframe = { t, v, ease, bezier?: [x1, y1, x2, y2] }        // bezier présent si ease === 'bezier'
LayerDeform.tracks?: Record<canal, Keyframe[]>              // timeline de la séquence
LayerDeform.clips?: AnimationClip[]                         // { id, name, duration, loop, speed, blendIn, tracks }
LayerDeform.autoplayClipId?: string                         // clip de fond
canal = 'bone:<id>:rotation|x|y' | 'soft:<id>:dx|dy' | 'ik:<id>:x|y'   // cibles IK : étape 5
Group.rig.tracks?: Record<canal, Keyframe[]>               // squelette d'un groupe (étape 5) : même timeline
```

- Les valeurs de base restent où elles étaient (`skeleton.pose`, `deformers[].dx/dy`) : comme
  `Layer.props` pour `Layer.tracks`.
- Supprimer un os ou un point souple oublie ses clés (timeline et clips). Un canal orphelin dans un
  fichier édité à la main est ignoré à la lecture ; un id de clip en double est une erreur localisée.
- **Version** : un projet est en version 2 s'il contient une déformation (donc toute animation de
  déformation) **ou une clé « bezier »** sur n'importe quelle propriété — courbe inconnue des versions
  antérieures, qui refusent alors le fichier au lieu de le lire faux. Les autres projets restent en v1.

### Mélange des clips

Canal par canal, du clip le plus ancien au plus récent : valeur = mélange(valeur de la timeline, clip A,
poids A), puis avec le clip B… Un nouveau clip entre **par-dessus** les précédents (fondu de
`transition` ms), qui disparaissent quand il est entièrement entré : un fondu enchaîné passe donc
directement de A à B, sans repasser par la timeline (un bras ne « retombe » pas au milieu d'une
transition — défaut trouvé par les tests et corrigé). Un canal qu'aucun clip n'anime garde la valeur de
la timeline.

### Cycle de vie : horloge de fond

- Pendant la lecture de la séquence, la boucle principale fait avancer les clips.
- À l'arrêt (point d'arrêt, pause), une **horloge de fond** prend le relais — seulement s'il y a un clip
  actif. Elle ne redessine que les calques concernés, avec leur dernier état (pas de recalcul de la scène).
- Elle s'arrête d'elle-même : plus de clip actif, clips en pause, lecteur **hors de l'écran**
  (`IntersectionObserver` : une page qui défile ne fait pas tourner un lecteur invisible), onglet
  masqué (le navigateur suspend `requestAnimationFrame` ; un pas est borné à 100 ms, donc pas de bond au
  retour), lecteur détruit.
- Les clips ne jouent que dans le lecteur (y compris l'**Aperçu** de l'éditeur) ; sur la scène de
  l'éditeur, seul le clip en cours d'édition est montré, au temps choisi.
- Une image déformée sans animation garde le même objet de déformation : rien n'est réévalué ni
  redessiné (vérifié par les tests).

## Mesures

Le coût par image d'une animation de déformation est celui du skinning et du rendu, déjà mesurés
(étapes 2 et 3 : moins de 0,2 ms de calcul ; rendu selon la taille et le nombre de calques).
L'échantillonnage des canaux s'y ajoute pour quelques dizaines de canaux au plus.

Pendant cette étape, le poste de mesure était saturé (charge moyenne de 15 à plus de 100, avec un
`spindump` système) : les cadences relevées dans Chrome sans écran (21 i/s dans l'éditeur, 8 à 21 i/s
dans la démo, qui relit en plus les pixels à chaque image) **ne sont pas significatives** et ne sont pas
retenues. Ce qui est vérifié : une image différente à chaque rafraîchissement pendant le mouvement, et
pendant l'attente à un point d'arrêt.

## Correction d'un défaut antérieur du lecteur

La démonstration a révélé un défaut **présent avant cette extension** : la boucle de lecture cherchait
l'arrêt suivant avec une tolérance d'1 ms ; si une image tombait à moins d'1 ms avant un point d'arrêt
(intervalles d'images irréguliers : machine chargée, écran 120 Hz), l'arrêt était sauté, puis la fin de
la séquence aussi — la lecture ne s'arrêtait plus. Reproduit 2 fois sur 3 dans la démo avant correction,
0 sur 4 après ; test de non-régression ajouté (`player.test.ts`), qui échoue sans le correctif.

## Limites connues

- Les **sommets déplacés directement** (mode « points du maillage ») ne sont pas animables : on anime
  des points souples ou des os.
- Pas de **courbes d'animation** éditables graphiquement (graphe des valeurs) : une courbe par clé, à
  choisir ou régler numériquement.
- Les clips se lancent par **programme** seulement ; leurs déclencheurs arrivent à l'étape 6.
- La timeline n'a pas de sous-lignes par canal de déformation : leurs clés apparaissent sur la ligne
  du calque (comme « toutes les propriétés »), le détail par canal est dans l'inspecteur.
- Créer un nouveau point souple pendant l'édition d'un clip règle sa position de base, pas une clé du
  clip ; on l'anime ensuite.
- Piste d'optimisation de l'étape 2 non faite (suppression de la recopie des canevas WebGL) : poste
  trop chargé pour la mesurer honnêtement.
- Firefox, Safari, iPad et mobile : non vérifiés (API utilisées : `requestAnimationFrame`,
  `IntersectionObserver`, déjà disponibles partout).

## Vérifications

```bash
npm test             # courbes, canaux, clés, clips, mélangeur, persistance ; lecteur (horloge simulée) ; éditeur monté
npm run e2e:anim     # Test C (clés posées à la souris, Bézier, lecture fluide, clip) et Test F
npm run demo:anim    # Test G : export autonome, arrêt à 2 s, clip de fond pendant l'attente, clip « Salut » + clipend (http et file://)
```
