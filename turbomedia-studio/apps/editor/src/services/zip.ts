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

export interface ZipEntryOutput {
  /** Chemin dans l'archive, séparé par `/`. */
  path: string;
  /** Contenu (décompressé à la demande si l'entrée est compressée). */
  read(): Promise<Blob>;
}

const u16 = (v: DataView, o: number) => v.getUint16(o, true);
const u32 = (v: DataView, o: number) => v.getUint32(o, true);

/** Décompresse un flux « deflate » brut (méthode 8) ; disponible dans tous les navigateurs récents. */
async function inflateRaw(data: Blob): Promise<Blob> {
  if (typeof DecompressionStream === 'undefined') throw new Error('Ce navigateur ne sait pas décompresser cette archive (ZIP compressé) : recréez-la sans compression, ou utilisez un navigateur récent.');
  return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
}

/**
 * Lit une archive ZIP (méthodes « stocké » et « deflate », sans chiffrement ni zip64) d'après son répertoire central.
 * Les dossiers sont ignorés ; un chemin qui sortirait de l'archive (`..`, absolu) est refusé.
 */
export async function readZip(archive: Blob): Promise<ZipEntryOutput[]> {
  const tailSize = Math.min(archive.size, 22 + 0xffff);
  const tail = new DataView(await archive.slice(archive.size - tailSize).arrayBuffer());
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (u32(tail, i) === END_OF_CENTRAL_DIR_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Ce fichier n’est pas une archive ZIP valide.');
  const count = u16(tail, eocd + 10);
  const centralSize = u32(tail, eocd + 12);
  const centralStart = u32(tail, eocd + 16);
  if (count === 0xffff || centralStart === 0xffffffff) throw new Error('Archive ZIP64 non prise en charge.');
  const central = new DataView(await archive.slice(centralStart, centralStart + centralSize).arrayBuffer());

  const entries: ZipEntryOutput[] = [];
  let pos = 0;
  for (let n = 0; n < count; n++) {
    if (u32(central, pos) !== CENTRAL_FILE_HEADER_SIG) throw new Error('Répertoire central de l’archive illisible.');
    const flags = u16(central, pos + 8);
    const method = u16(central, pos + 10);
    const compressedSize = u32(central, pos + 20);
    const nameLength = u16(central, pos + 28);
    const extraLength = u16(central, pos + 30);
    const commentLength = u16(central, pos + 32);
    const localOffset = u32(central, pos + 42);
    const nameBytes = new Uint8Array(central.buffer, central.byteOffset + pos + 46, nameLength);
    const path = new TextDecoder('utf-8').decode(nameBytes).split(String.fromCharCode(92)).join('/'); // « \ » (zips Windows) → « / »
    pos += 46 + nameLength + extraLength + commentLength;
    if (path.endsWith('/')) continue; // dossier
    if (flags & 1) throw new Error('Archive chiffrée non prise en charge.');
    if (path.startsWith('/') || path.split('/').some((part) => part === '..')) throw new Error(`Chemin refusé dans l’archive : ${path}`);
    entries.push({
      path,
      async read() {
        const local = new DataView(await archive.slice(localOffset, localOffset + 30).arrayBuffer());
        if (u32(local, 0) !== LOCAL_FILE_HEADER_SIG) throw new Error(`Entrée illisible : ${path}`);
        const start = localOffset + 30 + u16(local, 26) + u16(local, 28);
        const raw = archive.slice(start, start + compressedSize);
        if (method === 0) return raw;
        if (method === 8) return inflateRaw(raw);
        throw new Error(`Méthode de compression ${method} non prise en charge : ${path}`);
      },
    });
  }
  return entries;
}
