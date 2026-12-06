import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addAsset, createProject, PROJECT_FILE } from '@turbomedia/core';
import { installFakeIndexedDb } from './helpers/fakeIndexedDb';
import { createZip, readZip } from '../src/services/zip';
import { isArchivable, readProjectArchive, safeFolderName, uniqueFolderNames } from '../src/services/projectArchive';

const blobOf = (text: string) => new Blob([text]);

describe('zip : lecture', () => {
  it('relit ce que createZip a écrit, octet pour octet', async () => {
    const zip = await createZip([
      { path: 'a/un.txt', data: blobOf('bonjour') },
      { path: 'b/é à.bin', data: new Blob([new Uint8Array([0, 1, 2, 255])]) },
    ]);
    const entries = await readZip(zip);
    expect(entries.map((e) => e.path)).toEqual(['a/un.txt', 'b/é à.bin']);
    expect(await (await entries[0]!.read()).text()).toBe('bonjour');
    expect([...new Uint8Array(await (await entries[1]!.read()).arrayBuffer())]).toEqual([0, 1, 2, 255]);
  });

  it('lit aussi une entrée compressée (zip fait par un autre outil)', async () => {
    const payload = Buffer.from('compressé '.repeat(50));
    const packed = deflateRawSync(payload);
    const name = Buffer.from('doc.txt');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(payload.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(payload.length, 24);
    central.writeUInt16LE(name.length, 28);
    const centralStart = local.length + name.length + packed.length;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(central.length + name.length, 12);
    end.writeUInt32LE(centralStart, 16);
    const file = Buffer.concat([local, name, packed, central, name, end]);
    const [entry] = await readZip(new Blob([file]));
    expect(await (await entry!.read()).text()).toBe(payload.toString());
  });

  it('refuse un fichier qui n’est pas un zip et les chemins qui sortent de l’archive', async () => {
    await expect(readZip(blobOf('pas un zip du tout'))).rejects.toThrow(/ZIP/);
    const evil = await createZip([{ path: '../dehors.txt', data: blobOf('x') }]);
    await expect(readZip(evil)).rejects.toThrow(/refusé/);
  });
});

describe('noms de dossiers et fichiers archivés', () => {
  it('noms sûrs et distincts', () => {
    expect(safeFolderName('Mon: projet/1?')).toBe('Mon projet1');
    expect(uniqueFolderNames(['Même', 'même', 'Autre', 'Même'])).toEqual(['Même', 'même (2)', 'Autre', 'Même (3)']);
  });

  it('le dossier export/ et les fichiers cachés de la racine ne partent pas', () => {
    expect(isArchivable('assets/a.png')).toBe(true);
    expect(isArchivable('assets/.backup/x.png')).toBe(true);
    expect(isArchivable('export/index.html')).toBe(false);
    expect(isArchivable('.git/config')).toBe(false);
    expect(isArchivable(PROJECT_FILE)).toBe(true);
  });
});

describe('export / import entre navigateurs (mode « cet appareil »)', () => {
  let uninstall: () => void;
  beforeEach(() => {
    uninstall = installFakeIndexedDb();
    vi.resetModules();
  });
  afterEach(() => uninstall());

  async function seed(title: string, assets: Record<string, string>) {
    const { IndexedDbBackend } = await import('../src/storage/idbBackend');
    const { serializeProject } = await import('../src/storage/types');
    const backend = new IndexedDbBackend();
    const ref = await backend.createProject({ kind: 'none' }, createProject({ title }));
    const opened = await backend.openProject(ref);
    let project = opened.project;
    for (const [path, content] of Object.entries(assets)) {
      await opened.files.writeBlob(path, blobOf(content));
      if (path.startsWith('assets/') && !path.includes('.backup')) project = addAsset(project, { id: path, type: 'image', name: path, src: path });
    }
    await opened.files.writeText(PROJECT_FILE, serializeProject(project));
    return { backend, ref };
  }

  it('exporte tout le dossier de chaque projet et le recrée à l’identique ailleurs', async () => {
    const a = await seed('Premier', { 'assets/a.png': 'AAA', 'assets/.backup/old.png': 'OLD', 'export/index.html': 'GENERE', 'fonts/f.woff2': 'FONT' });
    const { ref: refB } = await seed('Second', { 'assets/b.png': 'BBB' });
    const { exportProjects } = await import('../src/services/projectArchive');
    const progress: string[] = [];
    const exported = await exportProjects(a.backend, (await a.backend.listProjects()).filter((r) => [a.ref.id, refB.id].includes(r.id)), (d, t, title) => progress.push(`${d}/${t}${title}`));
    expect(exported.failed).toEqual([]);
    expect(exported.exported.map((r) => r.title).sort()).toEqual(['Premier', 'Second']);
    expect(progress[0]).toMatch(/^0\/2/);

    // « Autre navigateur » : base vierge.
    uninstall();
    uninstall = installFakeIndexedDb();
    vi.resetModules();
    const { IndexedDbBackend: Fresh } = await import('../src/storage/idbBackend');
    const { readProjectArchive: read, importProjects } = await import('../src/services/projectArchive');
    const target = new Fresh();
    const found = await read(exported.archive);
    expect(found.map((p) => p.title).sort()).toEqual(['Premier', 'Second']);
    const result = await importProjects(target, found, async () => ({ kind: 'none' }));
    expect(result.failed).toEqual([]);
    expect(result.imported).toHaveLength(2);

    const first = (await target.listProjects()).find((r) => r.title === 'Premier')!;
    const opened = await target.openProject(first);
    const files = await opened.files.listFiles();
    expect(files.sort()).toEqual(['assets/.backup/old.png', 'assets/a.png', 'fonts/f.woff2', PROJECT_FILE]); // export/ non archivé
    expect(await opened.files.readText('assets/a.png')).toBe('AAA');
    expect(await opened.files.readText('assets/.backup/old.png')).toBe('OLD');
    expect(opened.project.assets.map((x) => x.src)).toEqual(['assets/a.png']);
  });

  it('un import ne remplace jamais : réimporter deux fois donne deux projets', async () => {
    const { backend, ref } = await seed('Unique', { 'assets/a.png': 'A' });
    const { exportProjects, readProjectArchive: read, importProjects } = await import('../src/services/projectArchive');
    const { archive } = await exportProjects(backend, [ref]);
    const found = await read(archive);
    await importProjects(backend, found, async () => ({ kind: 'none' }));
    await importProjects(backend, found, async () => ({ kind: 'none' }));
    expect((await backend.listProjects()).filter((r) => r.title === 'Unique')).toHaveLength(3);
  });

  it('dossier cible déjà pris : essaie « nom (2) »', async () => {
    const { backend, ref } = await seed('Collision', {});
    const { exportProjects, readProjectArchive: read, importProjects, FolderTakenError } = await import('../src/services/projectArchive');
    const found = await read((await exportProjects(backend, [ref])).archive);
    const asked: string[] = [];
    await importProjects(backend, found, async (name) => {
      asked.push(name);
      if (name === 'Collision') throw new FolderTakenError(name);
      return { kind: 'none' };
    });
    expect(asked).toEqual(['Collision', 'Collision (2)']);
  });

  it('un projet illisible n’empêche pas les autres', async () => {
    const { backend, ref } = await seed('Bon', {});
    const broken = { ...ref, id: 'inconnu', title: 'Cassé' };
    const { exportProjects } = await import('../src/services/projectArchive');
    const result = await exportProjects(backend, [broken, ref]);
    expect(result.exported.map((r) => r.title)).toEqual(['Bon']);
    expect(result.failed.map((f) => f.ref.title)).toEqual(['Cassé']);
  });

  it('une archive faite à la main (un projet à la racine) est reconnue ; sans projet : liste vide', async () => {
    const doc = JSON.stringify(createProject({ title: 'À la main' }));
    const zip = await createZip([{ path: PROJECT_FILE, data: blobOf(doc) }, { path: 'assets/x.png', data: blobOf('X') }]);
    const found = await readProjectArchive(zip);
    expect(found).toHaveLength(1);
    expect(found[0]!.files.map((f) => f.path)).toEqual(['assets/x.png']);
    expect(await readProjectArchive(await createZip([{ path: 'lisez-moi.txt', data: blobOf('rien') }]))).toEqual([]);
  });
});
