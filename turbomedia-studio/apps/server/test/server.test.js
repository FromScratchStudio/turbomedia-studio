// @ts-check
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { parseRange } from '../src/files.js';
import { resolveInside } from '../src/paths.js';
import { ProjectRegistry } from '../src/registry.js';

describe('resolveInside', () => {
  const root = path.resolve('/tmp/projet');
  it('accepte un chemin interne', () => {
    expect(resolveInside(root, 'assets/a.png')).toBe(path.join(root, 'assets', 'a.png'));
  });
  it.each(['../secret', 'assets/../../x', '/etc/passwd', 'a\\..\\b', 'C:/x', 'a\0b', ''])('refuse « %s »', (p) => {
    expect(() => resolveInside(root, p)).toThrow();
  });
});

describe('parseRange', () => {
  it('interprète les formes usuelles', () => {
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=200-', 100)).toBe('invalid');
    expect(parseRange(undefined, 100)).toBeNull();
  });
});

describe('API du serveur local', () => {
  /** @type {import('node:http').Server} */
  let server;
  let base = '';
  let tmp = '';
  const client = { 'x-turbomedia-client': '1', 'content-type': 'application/json' };

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'tm-test-'));
    await mkdir(path.join(tmp, 'projet'));
    const registry = new ProjectRegistry(path.join(tmp, 'data', 'projects.json'));
    server = createServer(createApp({ registry, staticDir: null, version: 'test' }));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    const address = /** @type {import('node:net').AddressInfo} */ (server.address());
    base = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    server.close();
    await rm(tmp, { recursive: true, force: true });
  });

  it('refuse les routes protégées sans en-tête client', async () => {
    const res = await fetch(`${base}/api/projects`);
    expect(res.status).toBe(403);
  });

  it('refuse une origine étrangère', async () => {
    const res = await fetch(`${base}/api/projects`, { headers: { ...client, origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
  });

  it('crée un projet, écrit et relit des fichiers, gère les plages', async () => {
    const dir = path.join(tmp, 'projet');
    const created = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: client,
      body: JSON.stringify({ path: dir, document: { title: 'Mon épisode' } }),
    });
    expect(created.status).toBe(201);
    const ref = await created.json();
    expect(ref.title).toBe('Mon épisode');

    const again = await fetch(`${base}/api/projects`, { method: 'POST', headers: client, body: JSON.stringify({ path: dir, document: {} }) });
    expect(again.status).toBe(409);

    const put = await fetch(`${base}/api/projects/${ref.id}/files/assets/note%201.txt`, {
      method: 'PUT',
      headers: { 'x-turbomedia-client': '1' },
      body: '0123456789',
    });
    expect(put.status).toBe(204);
    expect(await readFile(path.join(dir, 'assets', 'note 1.txt'), 'utf8')).toBe('0123456789');

    const listing = await fetch(`${base}/api/projects/${ref.id}/file-list`, { headers: client });
    expect(listing.status).toBe(200);
    expect(await listing.json()).toEqual(['assets/note 1.txt', 'project.turbomedia.json']);
    expect((await fetch(`${base}/api/projects/${ref.id}/file-list`)).status).toBe(403); // protégée : pas de lecture depuis une page tierce

    const partial = await fetch(`${base}/api/projects/${ref.id}/files/assets/note%201.txt`, { headers: { range: 'bytes=2-4' } });
    expect(partial.status).toBe(206);
    expect(await partial.text()).toBe('234');

    const escape = await fetch(`${base}/api/projects/${ref.id}/files/..%2F..%2Fetc%2Fpasswd`);
    expect(escape.status).toBe(400);

    const delFile = await fetch(`${base}/api/projects/${ref.id}/files/assets/note%201.txt`, { method: 'DELETE', headers: client });
    expect(delFile.status).toBe(204);
    await expect(readFile(path.join(dir, 'assets', 'note 1.txt'), 'utf8')).rejects.toThrow();

    const delMissing = await fetch(`${base}/api/projects/${ref.id}/files/assets/note%201.txt`, { method: 'DELETE', headers: client });
    expect(delMissing.status).toBe(204);

    const delProjectFile = await fetch(`${base}/api/projects/${ref.id}/files/project.turbomedia.json`, { method: 'DELETE', headers: client });
    expect(delProjectFile.status).toBe(400);

    const putProject = await fetch(`${base}/api/projects/${ref.id}/files/project.turbomedia.json`, {
      method: 'PUT',
      headers: { 'x-turbomedia-client': '1' },
      body: JSON.stringify({ title: 'Renommé' }),
    });
    expect(putProject.status).toBe(204);
    const list = await (await fetch(`${base}/api/projects`, { headers: client })).json();
    expect(list[0].title).toBe('Renommé');

    const del = await fetch(`${base}/api/projects/${ref.id}`, { method: 'DELETE', headers: client });
    expect(del.status).toBe(204);
  });

  it('liste les sous-dossiers', async () => {
    const res = await fetch(`${base}/api/fs/list?path=${encodeURIComponent(tmp)}`, { headers: client });
    const body = await res.json();
    expect(body.folders.map((/** @type {{name: string}} */ f) => f.name)).toContain('projet');
  });
});
