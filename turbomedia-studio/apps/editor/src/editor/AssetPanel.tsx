import { useRef, useState, type DragEvent } from 'react';
import { addAsset, removeAsset, renameAsset, replaceAssetRecord, type Asset } from '@turbomedia/core';
import { Dialog } from '../components/Dialog';
import { Field } from '../components/fields';
import { ASSET_ICONS } from '../components/format';
import { notify, notifyError } from '../components/notify';
import { createCodeAsset, createEmbedAsset, htmlFromCodeAsset, importFiles, updateCodeAsset } from '../services/assetImport';
import { replaceAssetFile } from '../services/replaceAsset';
import { useAssetUrlsVersion, useEditor, useSession } from '../state/context';
import { RecordDialog } from './RecordDialog';

/** Type MIME interne du glisser-déposer d'un asset vers le canvas. */
export const ASSET_DRAG_TYPE = 'application/x-turbomedia-asset';

const ACCEPT = 'image/*,video/*,audio/*,.html,.htm';

const REPLACE_ACCEPT: Record<Asset['type'], string> = {
  image: 'image/*',
  video: 'video/*',
  audio: 'audio/*',
  html: '.html,.htm',
  embed: '',
  code: '',
};

export function AssetPanel() {
  const { store, files, assetUrls, thumbnails, actions } = useSession();
  const assets = useEditor((s) => s.project.assets);
  const sequences = useEditor((s) => s.project.sequences);
  useAssetUrlsVersion();
  const input = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [embedOpen, setEmbedOpen] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false);
  const [editingCode, setEditingCode] = useState<Asset | null>(null);
  const [addingCode, setAddingCode] = useState(false);
  const [replacing, setReplacing] = useState<Asset | null>(null);

  const register = async (list: Asset[]) => {
    if (list.length === 0) return;
    store.updateProject((p) => list.reduce(addAsset, p));
    await assetUrls.load(list);
  };

  const importList = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    try {
      const { assets: imported, rejected } = await importFiles(Array.from(fileList), files);
      await register(imported);
      if (imported.length > 0) notify(`${imported.length} ressource(s) importée(s)`, 'success');
      if (rejected.length > 0) notify(`Format non pris en charge : ${rejected.join(', ')}`, 'error');
    } catch (error) {
      notifyError(error, 'Import');
    } finally {
      setBusy(false);
    }
  };

  /** Enregistrement micro : asset ajouté comme pour un import, calque inséré à l'instant où l'enregistrement a démarré. */
  const onRecorded = (asset: Asset, start: number) => {
    void register([asset]);
    actions.insertAssetLayerAt(asset, start);
    setRecordOpen(false);
    notify(`« ${asset.name} » enregistré`, 'success');
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDropping(false);
    void importList(e.dataTransfer.files);
  };

  const remove = (asset: Asset) => {
    const uses = sequences.reduce((n, s) => n + s.layers.filter((l) => l.assetId === asset.id).length, 0);
    const warning = uses > 0 ? `\n${uses} calque(s) l’utilisant seront supprimés.` : '';
    if (!confirm(`Retirer « ${asset.name} » du projet ?${warning}\nLe fichier reste dans le dossier assets/.`)) return;
    store.updateProject((p) => removeAsset(p, asset.id));
  };

  const rename = (asset: Asset) => {
    const name = prompt('Nouveau nom', asset.name);
    if (name?.trim()) store.updateProject((p) => renameAsset(p, asset.id, name.trim()));
  };

  const startReplace = (asset: Asset) => {
    setReplacing(asset);
    replaceInput.current?.click();
  };

  const onReplaceFile = async (fileList: FileList | null) => {
    const asset = replacing;
    setReplacing(null);
    const file = fileList?.[0];
    if (!file || !asset) return;
    setBusy(true);
    try {
      const oldSrc = asset.src;
      const update = await replaceAssetFile(asset, file, files);
      store.updateProject((p) => replaceAssetRecord(p, asset.id, update));
      assetUrls.invalidate([oldSrc, update.src]);
      thumbnails.invalidate([oldSrc, update.src]);
      await assetUrls.load([{ ...asset, src: update.src }]);
      notify(`« ${asset.name} » remplacé`, 'success');
    } catch (error) {
      notifyError(error, 'Remplacement');
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside
      className={`panel assets${dropping ? ' assets--dropping' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDropping(true);
        }
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDropping(false)}
      onDrop={onDrop}
    >
      <header className="panel__header">
        <h3>Ressources</h3>
      </header>
      <div className="assets__actions">
        <button type="button" className="primary" onClick={() => input.current?.click()} disabled={busy}>
          {busy ? 'Import…' : 'Importer'}
        </button>
        <button type="button" onClick={() => setEmbedOpen(true)} title="Ressource embarquée par URL (YouTube, page web…)">
          URL
        </button>
        <button type="button" onClick={() => setAddingCode(true)} title="Composant embarqué via du code HTML collé (code « Intégrer » YouTube, widget tiers…)">
          🧩 Code
        </button>
        <button type="button" onClick={() => setRecordOpen(true)} title="Enregistrer une voix off ou un dialogue depuis le micro">
          🎙 Micro
        </button>
        <button type="button" onClick={() => actions.addTextLayer()} title="Nouveau calque texte (T)">
          Texte
        </button>
        <button type="button" onClick={() => actions.addRoughLayer()} title="Nouveau calque croquis : esquissez positions et composition à main levée (R)">
          ✏️ Croquis
        </button>
        <button type="button" onClick={() => actions.addPanelLayer()} title="Nouveau panneau : surface de couleur uniforme, avec ou sans bord, de forme paramétrable (P)">
          ▭ Panneau
        </button>
        <button
          type="button"
          onClick={() => actions.addAdjustLayer()}
          title="Nouveau calque de réglages : teinte/saturation/luminosité/contraste/exposition appliqués à tous les calques en dessous de lui (G)"
        >
          🎛 Réglages
        </button>
        <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => void importList(e.target.files).finally(() => (e.target.value = ''))} />
        <input
          ref={replaceInput}
          type="file"
          accept={replacing ? REPLACE_ACCEPT[replacing.type] : undefined}
          hidden
          onChange={(e) => void onReplaceFile(e.target.files).finally(() => (e.target.value = ''))}
        />
      </div>

      <ul className="assets__list">
        {assets.length === 0 && <li className="assets__empty">Glissez des images, vidéos, sons ou pages HTML ici.</li>}
        {assets.map((asset) => (
          <li
            key={asset.id}
            className="asset"
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(ASSET_DRAG_TYPE, asset.id);
              e.dataTransfer.effectAllowed = 'copy';
            }}
            onDoubleClick={() => actions.addAssetLayer(asset)}
            title="Double-clic ou glisser sur la scène pour l’ajouter"
          >
            <span className="asset__thumb">
              {asset.type === 'image' && assetUrls.resolve(asset) ? <img src={assetUrls.resolve(asset)} alt="" /> : ASSET_ICONS[asset.type]}
            </span>
            <span className="asset__info">
              <span className="asset__name">{asset.name}</span>
              <span className="asset__meta">
                {asset.type}
                {asset.width ? ` · ${asset.width}×${asset.height}` : ''}
                {asset.duration ? ` · ${(asset.duration / 1000).toFixed(1)} s` : ''}
              </span>
            </span>
            <span className="asset__buttons">
              <button type="button" className="icon-button" onClick={() => actions.addAssetLayer(asset)} title="Ajouter à la séquence">
                ＋
              </button>
              <button type="button" className="icon-button" onClick={() => rename(asset)} title="Renommer">
                ✎
              </button>
              {asset.type === 'code' ? (
                <button type="button" className="icon-button" onClick={() => setEditingCode(asset)} title="Modifier le code HTML">
                  {'</>'}
                </button>
              ) : (
                asset.type !== 'embed' && (
                  <button type="button" className="icon-button" onClick={() => startReplace(asset)} disabled={busy} title="Remplacer le fichier (même id, ancien fichier archivé)">
                    ⇄
                  </button>
                )
              )}
              <button type="button" className="icon-button" onClick={() => remove(asset)} title="Retirer du projet">
                ✕
              </button>
            </span>
          </li>
        ))}
      </ul>

      {embedOpen && <EmbedDialog onClose={() => setEmbedOpen(false)} onCreate={(asset) => void register([asset]).then(() => setEmbedOpen(false))} />}
      {recordOpen && <RecordDialog onClose={() => setRecordOpen(false)} onCreate={onRecorded} />}
      {addingCode && <CodeAssetDialog onClose={() => setAddingCode(false)} onSubmit={(asset) => void register([asset]).then(() => setAddingCode(false))} />}
      {editingCode && (
        <CodeAssetDialog
          asset={editingCode}
          onClose={() => setEditingCode(null)}
          onSubmit={(updated) => {
            store.updateProject((p) => ({ ...p, assets: p.assets.map((a) => (a.id === updated.id ? updated : a)) }));
            setEditingCode(null);
            notify(`« ${updated.name} » mis à jour`, 'success');
          }}
        />
      )}
    </aside>
  );
}

function EmbedDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (asset: Asset) => void }) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const submit = () => {
    try {
      onCreate(createEmbedAsset(url.trim(), name));
    } catch (error) {
      notifyError(error, 'URL invalide');
    }
  };
  return (
    <Dialog
      title="Ressource embarquée"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Annuler
          </button>
          <button type="button" className="primary" disabled={!url.trim()} onClick={submit}>
            Ajouter
          </button>
        </>
      }
    >
      <Field label="URL (https://…)">
        <input autoFocus type="url" value={url} placeholder="https://www.youtube.com/embed/…" onChange={(e) => setUrl(e.target.value)} />
      </Field>
      <Field label="Nom">
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <p className="hint">Utilisez l’URL « embed » du service (ex. youtube.com/embed/ID) : beaucoup de sites interdisent l’affichage en iframe de leurs pages normales.</p>
    </Dialog>
  );
}

/** Création ou édition (si `asset` est fourni) d'un composant défini par un extrait HTML collé. */
function CodeAssetDialog({ asset, onClose, onSubmit }: { asset?: Asset; onClose: () => void; onSubmit: (asset: Asset) => void }) {
  const [name, setName] = useState(asset?.name ?? '');
  const [html, setHtml] = useState(() => (asset ? htmlFromCodeAsset(asset) : ''));
  const submit = () => {
    try {
      onSubmit(asset ? updateCodeAsset(asset, html, name) : createCodeAsset(html, name));
    } catch (error) {
      notifyError(error, 'Code HTML invalide');
    }
  };
  return (
    <Dialog
      title={asset ? 'Modifier le code HTML' : 'Composant via code HTML'}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" onClick={onClose}>
            Annuler
          </button>
          <button type="button" className="primary" disabled={!html.trim()} onClick={submit}>
            {asset ? 'Enregistrer' : 'Ajouter'}
          </button>
        </>
      }
    >
      <Field label="Nom">
        <input type="text" value={name} placeholder="Vidéo YouTube" onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Code HTML">
        <textarea
          autoFocus
          rows={8}
          className="code-textarea"
          value={html}
          placeholder='<iframe src="https://www.youtube.com/embed/XXXXXXXXXXX" allowfullscreen></iframe>'
          onChange={(e) => setHtml(e.target.value)}
        />
      </Field>
      <p className="hint">
        Collez le code « Intégrer » / « Embed » d’un lecteur (YouTube, Vimeo…), d’une carte, ou le HTML d’un widget tiers. Il s’exécute dans un cadre isolé
        (iframe), comme la ressource « URL ».
      </p>
    </Dialog>
  );
}
