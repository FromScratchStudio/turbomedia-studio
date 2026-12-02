import type { MeshSource } from './canvas2d';

const VERTEX_SHADER = `
attribute vec2 aPos;
attribute vec2 aUv;
uniform vec2 uSize;
varying vec2 vUv;
void main() {
  vec2 clip = aPos / uSize * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  vUv = aUv;
}`;

/**
 * Biais de niveau de détail −0,5 : en légère réduction (le cas courant : image un peu plus grande que
 * son affichage), le filtrage trilinéaire mélangerait déjà le niveau de demi-résolution et flouterait
 * l'image ; le biais garde le niveau plein jusqu'à ~0,7× et ne lisse qu'en forte réduction.
 */
const FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D uTex;
varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(uTex, vUv, -0.5);
}`;

/** Au-delà, on laisse la main au rendu Canvas 2D plutôt que d'agrandir le tampon partagé sans limite. */
const MAX_TARGET_SIZE = 4096;

interface TextureEntry {
  texture: WebGLTexture;
  /** Canevas de calque qui l'utilisent : la texture d'une même image (même URL) est partagée, et libérée avec son dernier utilisateur. */
  owners: Set<object>;
}

type GL = WebGLRenderingContext | WebGL2RenderingContext;

/** Dessin en attente dans un lot (voir `WebGLMeshRasterizer.beginBatch`) ; `x`/`y` : sa zone dans le tampon partagé. */
interface DrawJob {
  target: CanvasRenderingContext2D;
  texture: WebGLTexture;
  uvs: Float32Array;
  positions: Float32Array;
  indices: Uint16Array;
  width: number;
  height: number;
  x: number;
  y: number;
}

/**
 * Rangement « en étagères » de rectangles dans un tampon de `max` × `max` px : de gauche à droite, une
 * nouvelle rangée quand la largeur est pleine, une nouvelle passe quand la hauteur l'est. Chaque
 * rectangle (≤ `max` de côté) reçoit sa position dans sa passe ; chaque passe, la taille utile du tampon.
 */
export function shelfLayout(sizes: readonly { width: number; height: number }[], max: number): { positions: { x: number; y: number }[]; passes: { items: number[]; width: number; height: number }[] } {
  const positions: { x: number; y: number }[] = [];
  const passes: { items: number[]; width: number; height: number }[] = [];
  let pass = { items: [] as number[], width: 0, height: 0 };
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  sizes.forEach((size, i) => {
    if (x + size.width > max) {
      y += rowHeight;
      x = 0;
      rowHeight = 0;
    }
    if (y + size.height > max) {
      passes.push(pass);
      pass = { items: [], width: 0, height: 0 };
      x = y = rowHeight = 0;
    }
    positions[i] = { x, y };
    pass.items.push(i);
    x += size.width;
    rowHeight = Math.max(rowHeight, size.height);
    pass.width = Math.max(pass.width, x);
    pass.height = Math.max(pass.height, y + rowHeight);
  });
  if (pass.items.length > 0) passes.push(pass);
  return { positions, passes };
}

/**
 * Rendu de maillages texturés par WebGL, avec UN SEUL contexte partagé par document : chaque maillage
 * est dessiné dans un tampon hors écran, puis recopié (`drawImage`, copie GPU → GPU dans les
 * navigateurs actuels) dans le canevas 2D de son calque. Les calques restent ainsi des éléments DOM
 * ordinaires (z-index, masques, filtres CSS inchangés), sans multiplier les contextes WebGL — leur
 * nombre est plafonné par les navigateurs (une quinzaine, moins sur certains iPad) et l'éditeur affiche
 * parfois deux rendus de la même scène (canevas + aperçu).
 *
 * WebGL 2 de préférence (mipmaps sur des textures de toutes tailles : réduction propre d'une grande
 * image), WebGL 1 sinon. `draw()` renvoie `false` dès qu'il ne peut pas dessiner (contexte perdu,
 * texture refusée — image d'une autre origine sans CORS ou page en `file://` —, taille excessive) :
 * l'appelant bascule alors sur le rendu Canvas 2D.
 */
export class WebGLMeshRasterizer {
  private static readonly instances = new WeakMap<Document, WebGLMeshRasterizer | null>();

  /** Rasteriseur partagé du document ; `null` si WebGL est indisponible (ex. jsdom, navigateur sans GPU autorisé). */
  static for(doc: Document): WebGLMeshRasterizer | null {
    if (WebGLMeshRasterizer.instances.has(doc)) return WebGLMeshRasterizer.instances.get(doc)!;
    let instance: WebGLMeshRasterizer | null = null;
    try {
      instance = new WebGLMeshRasterizer(doc);
    } catch {
      instance = null;
    }
    WebGLMeshRasterizer.instances.set(doc, instance);
    return instance;
  }

  readonly canvas: HTMLCanvasElement;
  readonly webgl2: boolean;
  private readonly gl: GL;
  private program!: WebGLProgram;
  private aPos = 0;
  private aUv = 0;
  private uSize!: WebGLUniformLocation;
  private posBuffer!: WebGLBuffer;
  private uvBuffer!: WebGLBuffer;
  private indexBuffer!: WebGLBuffer;
  /** Textures par clé de source (URL de l'image) : partagées entre calques et rendus affichant la même image. */
  private textures = new Map<string, TextureEntry>();
  /** Sources dont la texture a été refusée (sécurité) : inutile de réessayer à chaque image. */
  private refused = new Set<string>();
  private lost = false;
  private readonly maxTexture: number;
  private readonly restoreListeners = new Set<() => void>();

  private constructor(doc: Document) {
    this.canvas = doc.createElement('canvas');
    this.canvas.width = 1;
    this.canvas.height = 1;
    const attrs: WebGLContextAttributes = { alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: false };
    const gl2 = this.canvas.getContext('webgl2', attrs) as WebGL2RenderingContext | null;
    const gl = gl2 ?? (this.canvas.getContext('webgl', attrs) as WebGLRenderingContext | null);
    if (!gl) throw new Error('WebGL indisponible');
    this.gl = gl;
    this.webgl2 = Boolean(gl2);
    this.maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    this.init();
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault(); // autorise la restauration
      this.lost = true;
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.textures = new Map();
      this.refused = new Set();
      this.init();
      this.lost = false;
      for (const listener of this.restoreListeners) listener();
    });
  }

  /** Prévient quand le contexte, perdu (onglet en arrière-plan sur iPad, pilote réinitialisé…), est restauré : les calques doivent être redessinés. */
  onRestore(listener: () => void): () => void {
    this.restoreListeners.add(listener);
    return () => this.restoreListeners.delete(listener);
  }

  private init(): void {
    const gl = this.gl;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader');
      return shader;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX_SHADER));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'program');
    this.program = program;
    this.aPos = gl.getAttribLocation(program, 'aPos');
    this.aUv = gl.getAttribLocation(program, 'aUv');
    this.uSize = gl.getUniformLocation(program, 'uSize')!;
    this.posBuffer = gl.createBuffer()!;
    this.uvBuffer = gl.createBuffer()!;
    this.indexBuffer = gl.createBuffer()!;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // couleurs prémultipliées : un pli qui recouvre le maillage se compose correctement
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  }

  private textureFor(source: MeshSource, key: string, owner: object): WebGLTexture | null {
    const cached = this.textures.get(key);
    if (cached) {
      cached.owners.add(owner);
      return cached.texture;
    }
    if (this.refused.has(key)) return null;
    const gl = this.gl;
    let upload: TexImageSource = source.image as TexImageSource;
    if (Math.max(source.width, source.height) > this.maxTexture) {
      // Image plus grande que ce que le GPU accepte : réduite une fois, à la taille maximale autorisée.
      const scale = this.maxTexture / Math.max(source.width, source.height);
      const reduced = this.canvas.ownerDocument.createElement('canvas');
      reduced.width = Math.max(1, Math.floor(source.width * scale));
      reduced.height = Math.max(1, Math.floor(source.height * scale));
      const ctx = reduced.getContext('2d');
      if (!ctx) return null;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source.image, 0, 0, reduced.width, reduced.height);
      upload = reduced;
    }
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, upload);
    } catch {
      // SecurityError : image d'une autre origine sans CORS, ou page ouverte en file://.
      gl.deleteTexture(texture);
      this.refused.add(key);
      return null;
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (this.webgl2) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    this.textures.set(key, { texture, owners: new Set([owner]) });
    return texture;
  }

  /** `owner` n'utilise plus la texture `key` (calque supprimé, image remplacée) ; libérée s'il était le dernier. */
  release(key: string, owner: object): void {
    const entry = this.textures.get(key);
    if (!entry) return;
    entry.owners.delete(owner);
    if (entry.owners.size > 0) return;
    if (!this.lost) this.gl.deleteTexture(entry.texture);
    this.textures.delete(key);
  }

  /** Nombre de textures en mémoire GPU (mesures, tests). */
  get textureCount(): number {
    return this.textures.size;
  }

  /** Regroupement des dessins d'une même image (voir `beginBatch`) ; désactivable pour les mesures comparatives. */
  static batching = true;
  private queue: DrawJob[] = [];
  private batchDepth = 0;

  /**
   * Ouvre un lot : les dessins demandés jusqu'à `endBatch()` sont regroupés — tous tracés dans des zones
   * distinctes du tampon partagé, PUIS recopiés dans leurs canevas. Chaque recopie depuis un canevas
   * WebGL impose au navigateur de synchroniser le GPU : un dessin suivi de sa recopie, calque après
   * calque, en provoque autant que de calques (mesuré : 30 images/s plafonnées dès 10 calques sur un
   * GPU intégré, quel que soit le maillage) ; regroupés, une seule par image. Le renderer ouvre un lot
   * autour de chaque `render()`.
   */
  beginBatch(): void {
    this.batchDepth++;
  }

  endBatch(): void {
    this.batchDepth = Math.max(0, this.batchDepth - 1);
    if (this.batchDepth === 0) this.flush();
  }

  /**
   * Dessine le maillage dans `target` (canevas 2D de `width` × `height` px, effacé au préalable) — tout
   * de suite hors lot, à la fermeture du lot sinon. `positions` en pixels de `target`, `uvs` en 0–1 de
   * la source ; `key` identifie la source (son URL) pour partager sa texture. `false` : impossible
   * (contexte perdu, texture refusée, taille excessive), à dessiner autrement par l'appelant.
   */
  draw(target: CanvasRenderingContext2D, source: MeshSource, key: string, uvs: Float32Array, positions: Float32Array, indices: Uint16Array, width: number, height: number): boolean {
    if (this.lost || width > MAX_TARGET_SIZE || height > MAX_TARGET_SIZE || width < 1 || height < 1) return false;
    if (this.gl.isContextLost()) return false;
    const texture = this.textureFor(source, key, target.canvas);
    if (!texture) return false;
    // Copie des positions : l'appelant réutilise son tableau d'une image à l'autre.
    this.queue.push({ target, texture, uvs, positions: positions.slice(), indices, width, height, x: 0, y: 0 });
    if (this.batchDepth === 0 || !WebGLMeshRasterizer.batching) this.flush();
    return true;
  }

  /** Dessine les maillages en attente, rangés en étagères dans le tampon partagé (plusieurs passes s'il déborde), puis les recopie. */
  private flush(): void {
    if (this.queue.length === 0) return;
    const jobs = this.queue;
    this.queue = [];
    if (this.lost || this.gl.isContextLost()) return; // les canevas gardent leur image ; redessinés à la restauration du contexte
    const layout = shelfLayout(jobs, MAX_TARGET_SIZE);
    for (const pass of layout.passes) {
      const passJobs = pass.items.map((i) => {
        const job = jobs[i]!;
        job.x = layout.positions[i]!.x;
        job.y = layout.positions[i]!.y;
        return job;
      });
      this.drawPass(passJobs, pass.width, pass.height);
    }
  }

  private drawPass(jobs: DrawJob[], width: number, height: number): void {
    if (jobs.length === 0) return;
    const gl = this.gl;
    // Le tampon partagé ne fait que grandir (une réallocation par image coûterait plus cher que la mémoire économisée).
    if (this.canvas.width < width || this.canvas.height < height) {
      this.canvas.width = Math.max(this.canvas.width, width);
      this.canvas.height = Math.max(this.canvas.height, height);
    }
    const bufferHeight = this.canvas.height;
    gl.useProgram(this.program);
    gl.enable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.activeTexture(gl.TEXTURE0);
    for (const job of jobs) {
      // Zones rangées depuis le coin haut-gauche (repère de `drawImage`) ; WebGL compte depuis le bas.
      const glY = bufferHeight - job.y - job.height;
      gl.viewport(job.x, glY, job.width, job.height);
      gl.scissor(job.x, glY, job.width, job.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(this.uSize, job.width, job.height);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, job.positions, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(this.aPos);
      gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, job.uvs, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(this.aUv);
      gl.vertexAttribPointer(this.aUv, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, job.indices, gl.DYNAMIC_DRAW);
      gl.bindTexture(gl.TEXTURE_2D, job.texture);
      gl.drawElements(gl.TRIANGLES, job.indices.length, gl.UNSIGNED_SHORT, 0);
    }
    gl.disable(gl.SCISSOR_TEST);
    // Recopies dans la même tâche que le dessin : le contenu reste lisible sans `preserveDrawingBuffer` (plus coûteux).
    for (const job of jobs) {
      job.target.setTransform(1, 0, 0, 1, 0, 0);
      job.target.clearRect(0, 0, job.width, job.height);
      job.target.drawImage(this.canvas, job.x, job.y, job.width, job.height, 0, 0, job.width, job.height);
    }
  }
}
