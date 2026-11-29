/**
 * Générateur ZIP minimal, zéro dépendance : méthode « stocké » (aucune compression), suffisant pour
 * télécharger d'un coup un ensemble de fichiers déjà produits (ex. le dossier `export/` en mode
 * `indexeddb`, qui n'a pas de dossier visible sur le disque). Ne vise pas à remplacer un outil de zip
 * complet (pas de zip64, donc limité à des archives de quelques Go) — largement suffisant ici.
 */

export interface ZipEntryInput {
  /** Chemin dans l'archive, séparé par `/` (ex. `assets/photo.png`) — devient la structure de dossiers une fois décompressé. */
  path: string;
  data: Blob;
}

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_FILE_HEADER_SIG = 0x02014b50;
const END_OF_CENTRAL_DIR_SIG = 0x06054b50;
/** Bit 11 du « general purpose bit flag » : noms de fichiers encodés en UTF-8. */
const UTF8_NAME_FLAG = 0x0800;

const CRC_TABLE = buildCrcTable();

function buildCrcTable(): Uint32Array {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Date/heure au format DOS attendu par le ZIP (résolution 2 s). */
function dosDateTime(date: Date): { time: number; date: number } {
  const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f);
  const dosDate = ((Math.max(0, date.getFullYear() - 1980) & 0x7f) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, date: dosDate };
}

/** Accumulateur d'octets : écrit les champs little-endian du format ZIP sans jamais recopier le buffer entier. */
class ByteWriter {
  private readonly chunks: Uint8Array[] = [];
  private length = 0;

  get size(): number {
    return this.length;
  }

  bytes(value: Uint8Array): void {
    this.chunks.push(value);
    this.length += value.length;
  }

  u16(value: number): void {
    this.bytes(Uint8Array.of(value & 0xff, (value >>> 8) & 0xff));
  }

  u32(value: number): void {
    this.bytes(Uint8Array.of(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff));
  }

  toBlob(): Blob {
    return new Blob(this.chunks as BlobPart[], { type: 'application/zip' });
  }
}

interface CentralRecord {
  nameBytes: Uint8Array;
  crc: number;
  size: number;
  offset: number;
  time: number;
  date: number;
}

/** Construit une archive ZIP (méthode « stocké ») à partir d'une liste de fichiers déjà en mémoire. */
export async function createZip(entries: readonly ZipEntryInput[]): Promise<Blob> {
  const writer = new ByteWriter();
  const central: CentralRecord[] = [];
  const { time, date } = dosDateTime(new Date());

  for (const entry of entries) {
    const nameBytes = new TextEncoder().encode(entry.path);
    const data = new Uint8Array(await entry.data.arrayBuffer());
    const crc = crc32(data);
    const offset = writer.size;

    writer.u32(LOCAL_FILE_HEADER_SIG);
    writer.u16(20); // version minimale requise
    writer.u16(UTF8_NAME_FLAG);
    writer.u16(0); // méthode : stocké
    writer.u16(time);
    writer.u16(date);
    writer.u32(crc);
    writer.u32(data.length); // taille « compressée » = taille réelle (stocké)
    writer.u32(data.length);
    writer.u16(nameBytes.length);
    writer.u16(0); // pas de champ extra
    writer.bytes(nameBytes);
    writer.bytes(data);

    central.push({ nameBytes, crc, size: data.length, offset, time, date });
  }

  const centralStart = writer.size;
  for (const e of central) {
    writer.u32(CENTRAL_FILE_HEADER_SIG);
    writer.u16(20); // version ayant produit l'archive
    writer.u16(20); // version minimale requise
    writer.u16(UTF8_NAME_FLAG);
    writer.u16(0);
    writer.u16(e.time);
    writer.u16(e.date);
    writer.u32(e.crc);
    writer.u32(e.size);
    writer.u32(e.size);
    writer.u16(e.nameBytes.length);
    writer.u16(0); // champ extra
    writer.u16(0); // commentaire
    writer.u16(0); // numéro de disque
    writer.u16(0); // attributs internes
    writer.u32(0); // attributs externes
    writer.u32(e.offset);
    writer.bytes(e.nameBytes);
  }
  const centralSize = writer.size - centralStart;

  writer.u32(END_OF_CENTRAL_DIR_SIG);
  writer.u16(0); // numéro de ce disque
  writer.u16(0); // disque du début du répertoire central
  writer.u16(central.length);
  writer.u16(central.length);
  writer.u32(centralSize);
  writer.u32(centralStart);
  writer.u16(0); // longueur du commentaire

  return writer.toBlob();
}
