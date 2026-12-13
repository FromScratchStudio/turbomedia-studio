# Déploiement GitHub Pages HINOIA (turbomedia-studio)

## Résultat de l’audit (obligatoire)

- Le dépôt n’héberge **pas** une application Next.js : il s’agit d’un workspace npm avec une app **React + Vite** (`apps/editor`).
- Il n’existe pas de `next.config.*`, ni de dépendance `next`, ni de routes App/Pages Router.
- Le build statique est déjà natif via Vite (`apps/editor/dist`), compatible avec GitHub Pages.
- Un serveur Node local existe (`apps/server`) pour le mode disque local (`/api/*`), mais l’éditeur supporte aussi un mode 100 % navigateur (statique), adapté à Pages.

Conséquence : la logique `output: "export"`/`out/` de Next.js ne s’applique pas à ce projet.

## Architecture cible

1. **Source of truth** : `FromScratchStudio/turbomedia-studio` (code, tests, build).
2. **CI/CD** : workflow GitHub Actions dans le repo source.
3. **Publication** : push **uniquement** du contenu compilé de `apps/editor/dist/` vers `HINOIA/turbomedia-studio` branche `main`.
4. **Serveur public** : GitHub Pages configuré sur le repo cible.

URL attendue avec un repo Pages de projet `HINOIA/turbomedia-studio` :

- `https://hinoia.github.io/turbomedia-studio/`

## Workflow ajouté/adapté

Fichier : `.github/workflows/deploy-pages.yml`

Déclencheurs :

- `push` sur `main`
- `workflow_dispatch` (manuel), avec garde-fou `allow_unmanaged_target`

Pipeline :

1. `npm ci` (reproductible via `package-lock.json`)
2. `npm run typecheck`
3. `npm test`
4. `npm run build`
5. Vérification des artefacts (`apps/editor/dist/index.html`, `apps/editor/dist/assets`)
6. Publication vers `HINOIA/turbomedia-studio:main` avec `HINOIA_DEPLOY_TOKEN`

Sécurité/fiabilité :

- Concurrency activée (pas de déploiements concurrents).
- Refus d’écraser un repo cible qui contient déjà des fichiers hors `.github/` s’il n’est pas encore marqué comme “géré” (`.hinoia-generated-site`), sauf exécution manuelle explicite avec `allow_unmanaged_target=true`. Les fichiers de configuration GitHub déjà présents (par exemple le workflow Pages initial) sont remplacés lors de la première publication.
- Publication limitée aux fichiers générés (`dist`), sans sources ni `.env`.

## Commandes locales de vérification

Depuis la racine du repo :

```bash
cd turbomedia-studio
npm ci
npm run typecheck
npm test
npm run build
test -f apps/editor/dist/index.html
```

## Secret requis (inter-organisation)

Secret GitHub Actions à créer dans le repo source :

- Nom : `HINOIA_DEPLOY_TOKEN`
- Emplacement : `FromScratchStudio/turbomedia-studio` → **Settings** → **Secrets and variables** → **Actions**

Token conseillé : **Fine-grained Personal Access Token** (PAT) limité à :

- Resource owner : `HINOIA`
- Repository access : **Only select repositories** → `turbomedia-studio`
- Repository permissions minimales :
  - **Contents: Read and write**
  - **Metadata: Read** (par défaut)

Ne jamais stocker ce token ailleurs que dans les secrets GitHub Actions.

## Réglages GitHub Pages côté repo cible (manuel, admin requis)

Dans `HINOIA/turbomedia-studio` :

1. `Settings` → `Pages`
2. `Build and deployment` → **Deploy from a branch**
3. Branch : `main`
4. Folder : `/(root)`
5. Sauvegarder

Pré-requis organisation :

- Le repo doit être public (ou politique Enterprise compatible Pages privée).
- GitHub Pages doit être autorisé par la politique de l’organisation HINOIA.

## Première publication (ordre recommandé)

1. Créer le repo cible `HINOIA/turbomedia-studio` (si absent) et confirmer qu’il est dédié à l’hébergement du build.
2. Configurer GitHub Pages (main / root).
3. Créer le secret `HINOIA_DEPLOY_TOKEN` dans le repo source.
4. Lancer le workflow manuellement avec `allow_unmanaged_target=true` **une seule fois** (bootstrap si le repo cible contient déjà des fichiers non gérés).
5. Vérifier la disponibilité de `https://hinoia.github.io/turbomedia-studio/`.
6. Revenir aux déclenchements automatiques sur push `main`.

## Rollback

Option recommandée (reproductible depuis la source) :

1. Identifier le commit source stable à restaurer.
2. Relancer le workflow `deploy-pages.yml` sur ce commit (Run workflow avec le bon ref).
3. Vérifier l’URL publique.

Option alternative (repo cible) :

1. Revenir au commit de publication précédent dans `HINOIA/turbomedia-studio`.
2. Pousser ce revert sur `main`.

## Limites et diagnostic

- Le mode serveur local (`apps/server`) n’est pas disponible sur GitHub Pages (pas de backend Node). Le site publié fonctionne en mode statique navigateur.
- En cas d’échec :
  - `Missing required secret: HINOIA_DEPLOY_TOKEN` : secret absent/invalide.
  - Erreur clone/push : token sans droits suffisants sur `HINOIA/turbomedia-studio`.
  - Refus “unmanaged target repository content” : vérifier le rôle des fichiers existants hors `.github/` puis relancer manuellement avec `allow_unmanaged_target=true` si validé.
