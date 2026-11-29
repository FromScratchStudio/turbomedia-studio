/**
 * Faux IndexedDB minimal, suffisant pour exercer `storage/idb.ts` et ses usages (`idbBackend.ts`,
 * `session.ts`) sans dépendance externe. Couvre uniquement ce qu'ils utilisent réellement :
 * `open`, `createObjectStore`/`objectStoreNames.contains`, `get`/`getAll`/`put`/`delete`, un index
 * secondaire avec `openCursor` (parcours + suppression), `transaction.oncomplete`, et `IDBKeyRange.only`.
 * Toute opération se résout de façon asynchrone (microtask), comme la vraie API.
 */
import { vi } from 'vitest';

type Handler = ((this: unknown, ev: unknown) => void) | null;

class FakeRequest<T> {
  result: T | undefined;
  error: unknown = null;
  onsuccess: Handler = null;
  onerror: Handler = null;
}

function settle<T>(request: FakeRequest<T>, result: T): void {
  queueMicrotask(() => {
    request.result = result;
    request.onsuccess?.call(request, { target: request });
  });
}

interface OnlyRange {
  only: unknown;
}

function matchesRange(key: unknown, range: OnlyRange | undefined): boolean {
  return !range || key === range.only;
}

class FakeCursor {
  constructor(
    private readonly value_: Record<string, unknown>,
    private readonly key: unknown,
    private readonly store: FakeObjectStore,
    private readonly advance: () => void,
  ) {}

  get value(): Record<string, unknown> {
    return this.value_;
  }

  delete(): void {
    this.store.deleteKeySync(this.key);
  }

  continue(): void {
    this.advance();
  }
}

class FakeIndex {
  constructor(
    private readonly store: FakeObjectStore,
    private readonly keyPath: string,
  ) {}

  /** `onExhausted` (réservé à l'usage via une transaction) se déclenche juste après le dernier `onsuccess(null)`. */
  openCursor(range?: OnlyRange, onExhausted?: () => void): FakeRequest<FakeCursor | null> {
    const request = new FakeRequest<FakeCursor | null>();
    const matches = [...this.store.entries()].filter(([, v]) => matchesRange((v as Record<string, unknown>)[this.keyPath], range));
    let i = 0;
    const advance = () => {
      if (i >= matches.length) {
        settle(request, null);
        if (onExhausted) queueMicrotask(onExhausted);
        return;
      }
      const [key, value] = matches[i]!;
      i += 1;
      settle(request, new FakeCursor(value as Record<string, unknown>, key, this.store, advance));
    };
    advance();
    return request;
  }
}

class FakeObjectStore {
  private readonly data = new Map<unknown, unknown>();
  private readonly indexes = new Map<string, FakeIndex>();

  constructor(private readonly keyPath: string) {}

  createIndex(name: string, keyPath: string): FakeIndex {
    const index = new FakeIndex(this, keyPath);
    this.indexes.set(name, index);
    return index;
  }

  index(name: string): FakeIndex {
    const index = this.indexes.get(name);
    if (!index) throw new Error(`Index inconnu : ${name}`);
    return index;
  }

  get(key: unknown): FakeRequest<unknown> {
    const request = new FakeRequest<unknown>();
    settle(request, this.data.get(key));
    return request;
  }

  getAll(): FakeRequest<unknown[]> {
    const request = new FakeRequest<unknown[]>();
    settle(request, [...this.data.values()]);
    return request;
  }

  put(value: Record<string, unknown>): FakeRequest<unknown> {
    const request = new FakeRequest<unknown>();
    const key = value[this.keyPath];
    this.data.set(key, value);
    settle(request, key);
    return request;
  }

  delete(key: unknown): FakeRequest<undefined> {
    const request = new FakeRequest<undefined>();
    this.data.delete(key);
    settle(request, undefined);
    return request;
  }

  /** Suppression synchrone (utilisée par `FakeCursor.delete`, comme la vraie API). */
  deleteKeySync(key: unknown): void {
    this.data.delete(key);
  }

  entries(): IterableIterator<[unknown, unknown]> {
    return this.data.entries();
  }
}

/** Vue d'un magasin à travers une transaction : identique au magasin réel, sauf `index()` qui relie
 *  la fin d'un parcours de curseur à `transaction.oncomplete` (seul usage réel, dans `deleteByProject`). */
class BoundStore {
  constructor(
    private readonly store: FakeObjectStore,
    private readonly transaction: FakeTransaction,
  ) {}

  get = (key: unknown) => this.store.get(key);
  getAll = () => this.store.getAll();
  put = (value: Record<string, unknown>) => this.store.put(value);
  delete = (key: unknown) => this.store.delete(key);

  index(name: string): { openCursor: (range?: OnlyRange) => FakeRequest<FakeCursor | null> } {
    const index = this.store.index(name);
    return { openCursor: (range) => index.openCursor(range, () => this.transaction.complete()) };
  }
}

class FakeTransaction {
  oncomplete: Handler = null;
  onerror: Handler = null;

  constructor(private readonly stores: Map<string, FakeObjectStore>) {}

  objectStore(name: string): BoundStore {
    const store = this.stores.get(name);
    if (!store) throw new Error(`Magasin inconnu : ${name}`);
    return new BoundStore(store, this);
  }

  /** Une transaction de ce faux IndexedDB ne porte jamais qu'une seule opération logique (voir `run()`
   *  dans `idb.ts`) : la compléter une fois cette opération résolue est donc toujours correct. */
  complete(): void {
    queueMicrotask(() => this.oncomplete?.call(this, {}));
  }
}

class FakeDatabase {
  readonly stores = new Map<string, FakeObjectStore>();
  readonly objectStoreNames = { contains: (name: string) => this.stores.has(name) };

  createObjectStore(name: string, options: { keyPath: string }): FakeObjectStore {
    const store = new FakeObjectStore(options.keyPath);
    this.stores.set(name, store);
    return store;
  }

  transaction(name: string, _mode: IDBTransactionMode): FakeTransaction {
    void name;
    return new FakeTransaction(this.stores);
  }
}

class FakeOpenRequest {
  result!: FakeDatabase;
  onupgradeneeded: Handler = null;
  onsuccess: Handler = null;
  onerror: Handler = null;
}

class FakeIndexedDbFactory {
  private readonly databases = new Map<string, FakeDatabase>();

  open(name: string): FakeOpenRequest {
    const request = new FakeOpenRequest();
    queueMicrotask(() => {
      let db = this.databases.get(name);
      if (!db) {
        db = new FakeDatabase();
        this.databases.set(name, db);
        request.result = db;
        request.onupgradeneeded?.call(request, { target: request });
      } else {
        request.result = db;
      }
      request.onsuccess?.call(request, { target: request });
    });
    return request;
  }
}

/** Installe un faux `indexedDB` global frais (base vide) et renvoie la fonction de désinstallation. */
export function installFakeIndexedDb(): () => void {
  const factory = new FakeIndexedDbFactory();
  const keyRange = { only: (value: unknown): OnlyRange => ({ only: value }) };
  vi.stubGlobal('indexedDB', factory);
  vi.stubGlobal('IDBKeyRange', keyRange);
  return () => vi.unstubAllGlobals();
}
