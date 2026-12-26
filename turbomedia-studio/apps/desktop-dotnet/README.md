# TurboMédia Studio Desktop (.NET)

Portage desktop standalone en C# du studio TurboMédia via une stratégie **parité d'abord** :

- shell desktop natif (`Photino.NET`) ;
- serveur local **100 % C#** compatible avec l’API historique `/api` ;
- éditeur web existant embarqué (`apps/editor/dist`) pour conserver immédiatement toutes les fonctionnalités métier (timeline, canvas, rigging, déformation, export…).

## Pourquoi cette approche

Un rewrite complet de l’éditeur (React + moteur + outils avancés) en UI native prendrait plusieurs itérations et risquerait une régression fonctionnelle. Cette architecture permet un livrable desktop moderne immédiatement, puis une migration progressive de vues/outils vers du C# natif si souhaité.

## Préparer les assets web

Depuis la racine du repository :

```bash
npm run build
apps/desktop-dotnet/tools/sync-editor-assets.sh
```

Le script copie `apps/editor/dist` dans `apps/desktop-dotnet/wwwroot/editor`.

## Lancer

```bash
dotnet run --project apps/desktop-dotnet/TurboMedia.Desktop.csproj
```

Options et variables :

- `--data=/chemin` : remplace le dossier de registre des projets.
- `--server-only` : lance uniquement le serveur C# sur `127.0.0.1:4317` (utile en CI ou sans environnement graphique).
- `TURBOMEDIA_HOME=/chemin` : même rôle que `--data`.
- `TURBOMEDIA_EDITOR_DIST=/chemin/dist` : utilise un `dist` externe au bundle.

## API locale implémentée en C#

Routes compatibles avec le mode serveur historique :

- santé : `GET /api/health`
- FS : `GET /api/fs/home`, `GET /api/fs/list`, `POST /api/fs/mkdir`
- projets : `GET/POST/DELETE /api/projects...`, `POST /api/projects/import`
- fichiers projet : `GET/HEAD/PUT/DELETE /api/projects/{id}/files/{path}`
- listing complet : `GET /api/projects/{id}/file-list`

Sécurité reprise :

- écoute locale uniquement (`127.0.0.1`) ;
- filtrage d’hôte ;
- en-tête client obligatoire (`x-turbomedia-client: 1`) sur routes sensibles ;
- confinement strict des chemins au dossier projet.
