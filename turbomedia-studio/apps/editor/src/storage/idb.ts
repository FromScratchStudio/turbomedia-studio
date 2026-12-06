/**
 * Mini-surcouche promesse d'IndexedDB. Plusieurs magasins clé/valeur dans une seule base :
 * - `projects`   : registre du mode navigateur (poignées `FileSystemDirectoryHandle`).
 * - `idbProjects`: registre du mode `indexeddb` (voir `idbBackend.ts`).
 * - `idbFiles`   : contenu des fichiers du mode `indexeddb` (un `Blob` par chemin de projet).
 * - `session`    : dernier projet ouvert, pour reprendre la session à la réouverture (voir `session.ts`).
 */
const DB_NAME = 'turbomedia-studio';
const DB_VERSION = 2;

const STORE_PROJECTS = 'projects';
const STORE_IDB_PROJECTS = 'idbProjects';
const STORE_IDB_FILES = 'idbFiles';
const STORE_SESSION = 'session';
/** Index secondaire de `idbFiles`, pour retrouver/supprimer tous les fichiers d'un projet sans tout lister. */
const IDB_FILES_PROJECT_INDEX = 'projectId';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_IDB_PROJECTS)) db.createObjectStore(STORE_IDB_PROJECTS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_IDB_FILES)) {
        const files = db.createObjectStore(STORE_IDB_FILES, { keyPath: 'key' });
        files.createIndex(IDB_FILES_PROJECT_INDEX, 'projectId');
      }
      if (!db.objectStoreNames.contains(STORE_SESSION)) db.createObjectStore(STORE_SESSION, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

function run<T>(storeName: string, mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const request = action(db.transaction(storeName, mode).objectStore(storeName));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }),
  );
}

/** Registre du mode navigateur (inchangé). */
export const projectStore = {
  getAll: <T>() => run<T[]>(STORE_PROJECTS, 'readonly', (s) => s.getAll() as IDBRequest<T[]>),
  get: <T>(id: string) => run<T | undefined>(STORE_PROJECTS, 'readonly', (s) => s.get(id) as IDBRequest<T | undefined>),
  put: <T>(value: T) => run(STORE_PROJECTS, 'readwrite', (s) => s.put(value)),
  delete: (id: string) => run(STORE_PROJECTS, 'readwrite', (s) => s.delete(id)),
};

/** Registre du mode `indexeddb` : une entrée `ProjectRef` par projet. */
export const idbProjectStore = {
  getAll: <T>() => run<T[]>(STORE_IDB_PROJECTS, 'readonly', (s) => s.getAll() as IDBRequest<T[]>),
  get: <T>(id: string) => run<T | undefined>(STORE_IDB_PROJECTS, 'readonly', (s) => s.get(id) as IDBRequest<T | undefined>),
  put: <T>(value: T) => run(STORE_IDB_PROJECTS, 'readwrite', (s) => s.put(value)),
  delete: (id: string) => run(STORE_IDB_PROJECTS, 'readwrite', (s) => s.delete(id)),
};

export interface IdbFileEntry {
  /** Clé primaire opaque (`${projectId}/${path}`) ; `projectId`/`path` servent à la requête et à l'affichage. */
  key: string;
  projectId: string;
  path: string;
  blob: Blob;
}

/** Fichiers du mode `indexeddb`, organisés par projet (voir `IDB_FILES_PROJECT_INDEX`). */
export const idbFileStore = {
  get: (key: string) => run<IdbFileEntry | undefined>(STORE_IDB_FILES, 'readonly', (s) => s.get(key)),
  put: (entry: IdbFileEntry): Promise<void> => run(STORE_IDB_FILES, 'readwrite', (s) => s.put(entry)).then(() => undefined),
  delete: (key: string): Promise<void> => run(STORE_IDB_FILES, 'readwrite', (s) => s.delete(key)).then(() => undefined),
  /** Chemins de tous les fichiers d'un projet. */
  async listPaths(projectId: string): Promise<string[]> {
    const db = await openDb();
    return new Promise<string[]>((resolve, reject) => {
      const paths: string[] = [];
      const tx = db.transaction(STORE_IDB_FILES, 'readonly');
      const request = tx.objectStore(STORE_IDB_FILES).index(IDB_FILES_PROJECT_INDEX).openCursor(IDBKeyRange.only(projectId));
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        paths.push((cursor.value as IdbFileEntry).path);
        cursor.continue();
      };
      tx.oncomplete = () => resolve(paths.sort());
      tx.onerror = () => reject(tx.error);
    });
  },
  /** Supprime tous les fichiers d'un projet (utilisé quand on le retire de la liste). */
  async deleteByProject(projectId: string): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_IDB_FILES, 'readwrite');
      const index = tx.objectStore(STORE_IDB_FILES).index(IDB_FILES_PROJECT_INDEX);
      const request = index.openCursor(IDBKeyRange.only(projectId));
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};

/** Dernier projet ouvert (une seule ligne, `id: 'current'`), pour reprendre la session à la réouverture. */
export const sessionStore = {
  get: <T>() => run<T | undefined>(STORE_SESSION, 'readonly', (s) => s.get('current') as IDBRequest<T | undefined>),
  put: <T extends object>(value: T): Promise<void> => run(STORE_SESSION, 'readwrite', (s) => s.put({ ...value, id: 'current' })).then(() => undefined),
  clear: (): Promise<void> => run(STORE_SESSION, 'readwrite', (s) => s.delete('current')).then(() => undefined),
};
