/**
 * Banc de mesure du rendu des images déformées (étape 2 : choix du rendu par défaut).
 *
 * Pour chaque rendu (Canvas 2D, WebGL), densité de maillage et nombre de calques simultanés, anime une
 * déformation souple à chaque image (pire cas : tout est redessiné à chaque image) et mesure :
 *  - le temps CPU par image passé dans la mise à jour des calques (évaluation + dessin) ;
 *  - l'intervalle réel entre deux images (`requestAnimationFrame`), d'où les images par seconde obtenues
 *    — il inclut le travail GPU et la composition, que le temps CPU seul ne voit pas.
 *
 * Ouvrir `deform-bench.html` dans le navigateur à mesurer (ordinateur, iPad, téléphone), ou lancer
 * `npm run bench:deform` pour une mesure automatique dans Chrome. Paramètres d'URL : `?quick=1`
 * (moins de combinaisons), `?image=chemin.png` (image fournie plutôt que générée), `?rig=8` (étape 3 :
 * chaque calque est animé par un squelette de 8 os qui tournent tous à chaque image, au lieu d'un
 * point souple — skinning compris dans le temps CPU).
 */
import { addBone, addSoftDeformer, createLayerForAsset, createProject, enableDeform, enableRig, setBonePose, setMeshDensity, updateSoftDeformer, type Layer } from '@turbomedia/core';
import { DeformSurface, WebGLMeshRasterizer, type DeformBackend } from '../src';

interface Row {
  backend: DeformBackend;
  path: string;
  divisions: number;
  triangles: number;
  layers: number;
  /** Os animés par calque (`?rig=`), 0 : animation par point souple. */
  bones: number;
  cpuMsMedian: number;
  cpuMsP95: number;
  frameMsMedian: number;
  /** Images/s d'après l'intervalle MOYEN (plus stable que la médiane, quantifiée à 16,7/33,3 ms par la synchro écran). */
  fps: number;
  /** Part des images tenues dans le budget de 60 i/s (intervalle ≤ 17,5 ms). */
  onTimePct: number;
}

const params = new URLSearchParams(location.search);
const quick = params.has('quick');
/** `?filecheck=1` : une seule combinaison par rendu, pour vérifier quel chemin est réellement utilisé (ex. page ouverte en file://). */
const fileCheck = params.has('filecheck');
/** `?webglonly=1` : seulement le rendu WebGL (et le témoin), pour comparer rapidement des variantes. */
const webglOnly = params.has('webglonly');
const FRAMES = quick || fileCheck ? 60 : 120;
const DIVISIONS = fileCheck ? [10] : quick ? [10, 24, 48] : [8, 16, 24, 32, 48];
const LAYER_COUNTS = fileCheck ? [1] : quick ? [1, 10] : [1, 5, 10, 20];
const BACKENDS: DeformBackend[] = webglOnly ? ['webgl'] : ['canvas2d', 'webgl'];
const LAYER_SIZE = 300;
const RIG_BONES = Math.max(0, Math.round(Number(params.get('rig')) || 0));
/** `?batch=0` : sans regroupement des dessins WebGL (comparaison avant/après). */
WebGLMeshRasterizer.batching = params.get('batch') !== '0';

const log = (text: string) => {
  const el = document.getElementById('log')!;
  el.textContent += `${text}\n`;
};

/** Image de test : un personnage stylisé sur fond transparent (bords antialiasés, dégradés), 1024 px. */
async function makeTestImage(): Promise<string> {
  const provided = params.get('image');
  if (provided) return provided;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 1024, 1024);
  grad.addColorStop(0, '#e94f37');
  grad.addColorStop(1, '#3f88c5');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(512, 300, 180, 200, 0, 0, Math.PI * 2); // tête
  ctx.fill();
  ctx.fillRect(362, 480, 300, 420); // corps
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 12;
  for (let i = 0; i < 24; i++) {
    ctx.beginPath();
    ctx.moveTo(380 + i * 11, 500);
    ctx.lineTo(380 + i * 11, 880);
    ctx.stroke();
  }
  const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/png'));
  return URL.createObjectURL(blob);
}

const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const onTime = (xs: number[]) => Math.round((100 * xs.filter((x) => x <= 17.5).length) / xs.length);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.95)]!;

async function runCase(url: string, backend: DeformBackend, divisions: number, count: number): Promise<Row> {
  const project = createProject({ title: 'bench', width: 1920, height: 1080 });
  const asset = { id: 'a', type: 'image' as const, name: 'img', src: url, width: 1024, height: 1024 };
  const stage = document.getElementById('stage')!;
  stage.replaceChildren();
  const surfaces: { surface: DeformSurface; layer: Layer; soft: string; bones: string[] }[] = [];
  for (let i = 0; i < count; i++) {
    let layer = createLayerForAsset(asset, project.stage, { start: 0, end: 1000 });
    layer = setMeshDensity(enableDeform(layer, 1), divisions, divisions);
    const bones: string[] = [];
    if (RIG_BONES > 0) {
      // Chaîne d'os du haut vers le bas de l'image (colonne vertébrale qui ondule).
      layer = enableRig(layer, 1);
      for (let b = 0; b < RIG_BONES; b++) {
        const added = addBone(layer, { x: 0.5, y: 0.1 + (0.8 * b) / RIG_BONES }, { x: 0.5, y: 0.1 + (0.8 * (b + 1)) / RIG_BONES }, bones.at(-1));
        layer = added.layer;
        bones.push(added.id!);
      }
    }
    const added = addSoftDeformer(layer, 0.5, 0.35, 0.3);
    const surface = new DeformSurface(document, url, layer.id, backend, () => window.devicePixelRatio || 1);
    Object.assign(surface.el.style, {
      position: 'absolute',
      width: `${LAYER_SIZE}px`,
      height: `${LAYER_SIZE}px`,
      transform: `translate(${(i % 6) * 310}px, ${Math.floor(i / 6) * 310}px)`,
    });
    stage.appendChild(surface.el);
    surfaces.push({ surface, layer: added.layer, soft: added.id!, bones });
  }
  // Attente du décodage de l'image par chaque surface.
  for (let i = 0; i < 100 && surfaces.some(({ surface }) => !(surface as unknown as { loaded: boolean }).loaded); i++) await nextFrame();

  const frame = { width: LAYER_SIZE, height: LAYER_SIZE, scale: 1 };
  const cpu: number[] = [];
  const intervals: number[] = [];
  let last = await nextFrame();
  for (let f = 0; f < FRAMES + 10; f++) {
    const t0 = performance.now();
    // Comme `SceneRenderer.render()` : un lot par image.
    const batch = backend === 'canvas2d' ? null : WebGLMeshRasterizer.for(document);
    batch?.beginBatch();
    for (const s of surfaces) {
      // Nouvelle valeur à chaque image : comme une animation par images clés, tout est réévalué et redessiné.
      if (s.bones.length > 0) s.bones.forEach((id, b) => (s.layer = setBonePose(s.layer, id, { rotation: 8 * Math.sin(f / 6 + b) })));
      else s.layer = updateSoftDeformer(s.layer, s.soft, { dx: 0.08 * Math.sin(f / 6), dy: 0.05 * Math.cos(f / 7) });
      s.surface.update(s.layer, frame);
    }
    batch?.endBatch();
    const t1 = performance.now();
    const now = await nextFrame();
    if (f >= 10) {
      // 10 premières images ignorées : téléversement des textures, compilation des shaders.
      cpu.push(t1 - t0);
      intervals.push(now - last);
    }
    last = now;
  }
  const stats = surfaces[0]!.surface.lastStats;
  for (const s of surfaces) s.surface.dispose();
  const frameMs = median(intervals);
  return {
    backend,
    path: stats.path,
    divisions,
    triangles: stats.triangleCount,
    layers: count,
    bones: RIG_BONES,
    cpuMsMedian: +median(cpu).toFixed(2),
    cpuMsP95: +p95(cpu).toFixed(2),
    frameMsMedian: +frameMs.toFixed(2),
    fps: +(1000 / mean(intervals)).toFixed(1),
    onTimePct: onTime(intervals),
  };
}

/**
 * Cas témoin : les mêmes canevas, redessinés à chaque image par un simple `drawImage` de l'image entière
 * (aucune déformation). Mesure le coût incompressible de N canevas mis à jour à chaque image
 * (téléversement, composition par le navigateur) — ce qu'aucun rendu de maillage ne peut faire mieux.
 */
async function runControl(url: string, count: number): Promise<Row> {
  const stage = document.getElementById('stage')!;
  stage.replaceChildren();
  const img = new Image();
  img.src = url;
  await img.decode();
  const ctxs: CanvasRenderingContext2D[] = [];
  for (let i = 0; i < count; i++) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = LAYER_SIZE;
    Object.assign(canvas.style, { width: `${LAYER_SIZE}px`, height: `${LAYER_SIZE}px`, transform: `translate(${(i % 6) * 310}px, ${Math.floor(i / 6) * 310}px)` });
    stage.appendChild(canvas);
    ctxs.push(canvas.getContext('2d')!);
  }
  const cpu: number[] = [];
  const intervals: number[] = [];
  let last = await nextFrame();
  for (let f = 0; f < FRAMES + 10; f++) {
    const t0 = performance.now();
    for (const ctx of ctxs) {
      ctx.clearRect(0, 0, LAYER_SIZE, LAYER_SIZE);
      ctx.drawImage(img, Math.sin(f / 6) * 10, 0, LAYER_SIZE, LAYER_SIZE);
    }
    const t1 = performance.now();
    const now = await nextFrame();
    if (f >= 10) {
      cpu.push(t1 - t0);
      intervals.push(now - last);
    }
    last = now;
  }
  const frameMs = median(intervals);
  return { backend: 'auto', path: 'témoin', divisions: 0, triangles: 0, layers: count, bones: 0, cpuMsMedian: +median(cpu).toFixed(2), cpuMsP95: +p95(cpu).toFixed(2), frameMsMedian: +frameMs.toFixed(2), fps: +(1000 / mean(intervals)).toFixed(1), onTimePct: onTime(intervals) };
}

function gpuName(): string {
  const gl = document.createElement('canvas').getContext('webgl');
  if (!gl) return 'WebGL indisponible';
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
}

async function main() {
  const url = await makeTestImage();
  const rasterizer = WebGLMeshRasterizer.for(document);
  const env = {
    userAgent: navigator.userAgent,
    devicePixelRatio: window.devicePixelRatio,
    gpu: gpuName(),
    webgl2: rasterizer?.webgl2 ?? false,
    protocol: location.protocol,
    frames: FRAMES,
    rigBones: RIG_BONES,
  };
  log(JSON.stringify(env));
  const rows: Row[] = [];
  if (!fileCheck) {
    for (const count of LAYER_COUNTS) {
      const row = await runControl(url, count);
      rows.push(row);
      log(`témoin   (drawImage seul)          × ${String(count).padStart(2)} calques : CPU ${row.cpuMsMedian} ms (p95 ${row.cpuMsP95}) · ${row.fps} i/s · ${row.onTimePct} % à l'heure`);
    }
  }
  for (const backend of BACKENDS) {
    for (const divisions of DIVISIONS) {
      for (const count of LAYER_COUNTS) {
        const row = await runCase(url, backend, divisions, count);
        rows.push(row);
        log(`${row.backend.padEnd(8)} (${row.path.padEnd(8)}) ${String(divisions).padStart(2)}×${divisions} ${String(row.triangles).padStart(5)} tri × ${String(count).padStart(2)} calques${RIG_BONES ? ` · ${RIG_BONES} os` : ''} : CPU ${row.cpuMsMedian} ms (p95 ${row.cpuMsP95}) · ${row.fps} i/s · ${row.onTimePct} % à l'heure`);
      }
    }
  }
  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  const result = { env, rows, jsHeapMB: mem ? +(mem.usedJSHeapSize / 1048576).toFixed(1) : null, textures: rasterizer?.textureCount ?? 0 };
  (window as unknown as { __benchResult: unknown }).__benchResult = result;
  document.getElementById('result')!.textContent = JSON.stringify(result, null, 2);
  log('Terminé.');
}

main().catch((error) => {
  log(`Erreur : ${error instanceof Error ? error.stack : String(error)}`);
  (window as unknown as { __benchResult: unknown }).__benchResult = { error: String(error) };
});
