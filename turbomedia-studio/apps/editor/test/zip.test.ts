import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createZip } from '../src/services/zip';

/** Lecteur minimal (entrées « stocké » uniquement) pour vérifier l'archive produite par `createZip`,
 *  sans dépendance externe : lit les en-têtes de fichier locaux séquentiellement, jusqu'au répertoire
 *  central (signature différente, donc boucle arrêtée naturellement). */
async function readStoredZip(blob: Blob): Promise<{ path: string; data: Uint8Array; crc: number }[]> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries: { path: string; data: Uint8Array; crc: number }[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    const crc = view.getUint32(offset + 14, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const path = new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLength));
    const data = bytes.subarray(dataStart, dataStart + compressedSize);
    entries.push({ path, data, crc });
    offset = dataStart + compressedSize;
  }
  return entries;
}

describe('createZip', () => {
  it('produit une archive lisible avec la structure de dossiers et le contenu exact', async () => {
    const zip = await createZip([
      { path: 'index.html', data: new Blob(['<html></html>'], { type: 'text/html' }) },
      { path: 'assets/photo.png', data: new Blob([new Uint8Array([137, 80, 78, 71])]) },
      { path: 'sub/dir/file.txt', data: new Blob(['contenu']) },
    ]);

    const entries = await readStoredZip(zip);
    expect(entries.map((e) => e.path)).toEqual(['index.html', 'assets/photo.png', 'sub/dir/file.txt']);
    expect(new TextDecoder().decode(entries[0]!.data)).toBe('<html></html>');
    expect([...entries[1]!.data]).toEqual([137, 80, 78, 71]);
    expect(new TextDecoder().decode(entries[2]!.data)).toBe('contenu');
  });

  it('gère une archive vide sans planter', async () => {
    const zip = await createZip([]);
    expect(zip.size).toBeGreaterThan(0); // l'en-tête de fin de répertoire central, à lui seul
    expect(await readStoredZip(zip)).toEqual([]);
  });

  it('conserve les caractères accentués dans les noms de fichiers (UTF-8)', async () => {
    const zip = await createZip([{ path: 'dossier Éà/fichier.txt', data: new Blob(['x']) }]);
    const entries = await readStoredZip(zip);
    expect(entries[0]!.path).toBe('dossier Éà/fichier.txt');
  });

  it('produit des tailles « compressées » et réelles identiques (méthode stockée, sans compression)', async () => {
    const payload = 'x'.repeat(5000);
    const zip = await createZip([{ path: 'gros.txt', data: new Blob([payload]) }]);
    const entries = await readStoredZip(zip);
    expect(entries[0]!.data.length).toBe(payload.length);
  });

  it('écrit un CRC-32 correct (vérifié contre l’implémentation indépendante de Node, zlib.crc32)', async () => {
    const zip = await createZip([{ path: 'a.bin', data: new Blob([new Uint8Array([1, 2, 3, 4, 5, 250, 251, 252])]) }]);
    const [entry] = await readStoredZip(zip);
    expect(entry!.crc).toBe(crc32(entry!.data));
  });
});
