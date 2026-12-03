/**
 * Outils partagés des scripts de mesure et de démonstration (sans dépendance) : encodeur PNG minimal
 * et pilotage de Chrome par le protocole DevTools.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, sum]);
}

/** PNG RGBA 8 bits ; `pixel(x, y)` renvoie [r, g, b, a]. */
export function encodePng(width, height, pixel) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixel(x, y);
      const i = row + 1 + x * 4;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
      raw[i + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Disque dégradé sur fond transparent, quadrillé (`grid` px) pour rendre une déformation lisible. */
export function testPng(size = 512, grid = 0) {
  return encodePng(size, size, (x, y) => {
    const inside = (x - size / 2) ** 2 + (y - size / 2) ** 2 < (size * 0.45) ** 2;
    if (!inside) return [0, 0, 0, 0];
    if (grid > 0 && (x % grid < 3 || y % grid < 3)) return [20, 20, 28, 255];
    return [(x * 255) / size, 90, (y * 255) / size, 255];
  });
}

/**
 * Pantin de test sur fond transparent, quadrillé (`grid` px) : tronc surmonté d'une tête, bras tendu à
 * l'horizontale vers la droite — une silhouette où un membre qui se plie se lit immédiatement.
 */
export function figurePng(size = 512, grid = 0) {
  const s = size / 512;
  const inRect = (x, y, x0, y0, x1, y1) => x >= x0 * s && x < x1 * s && y >= y0 * s && y < y1 * s;
  return encodePng(size, size, (x, y) => {
    const head = (x - 240 * s) ** 2 + (y - 95 * s) ** 2 < (62 * s) ** 2;
    const torso = inRect(x, y, 180, 150, 300, 480);
    const arm = inRect(x, y, 290, 200, 490, 252);
    if (!head && !torso && !arm) return [0, 0, 0, 0];
    if (grid > 0 && (x % grid < 3 || y % grid < 3)) return [20, 20, 28, 255];
    if (arm) return [235, 120 + (x * 100) / size, 60, 255];
    if (head) return [250, 205, 160, 255];
    return [60, 110 + (y * 120) / size, 210, 255];
  });
}

export const DEFAULT_CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/**
 * Lance un Chrome neuf (profil temporaire) sur `url` et s'y connecte par le protocole DevTools.
 * Renvoie `evaluate(expression)` (valeur JSON-isable), `screenshot()` (PNG en Buffer) et `close()`.
 */
export async function launchChrome(url, { headed = false, chromePath = DEFAULT_CHROME, width = 1600, height = 1000 } = {}) {
  const profile = await mkdtemp(join(tmpdir(), 'tm-chrome-'));
  const flags = [
    `--user-data-dir=${profile}`,
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--ignore-gpu-blocklist',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    `--window-size=${width},${height}`,
    ...(headed ? [] : ['--headless=new']),
    url,
  ];
  const proc = spawn(chromePath, flags, { stdio: 'ignore' });
  const close = async () => {
    proc.kill();
    await sleep(300);
    await rm(profile, { recursive: true, force: true }).catch(() => undefined);
  };
  try {
    let port;
    for (let i = 0; i < 300 && !port; i++) { // jusqu'à 30 s : premier lancement à froid parfois lent
      await sleep(100);
      port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((t) => t.split('\n')[0]).catch(() => undefined);
    }
    if (!port) throw new Error('Chrome n’a pas ouvert son port de débogage');
    let target;
    for (let i = 0; i < 50 && !target; i++) {
      const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
      target = list.find((t) => t.type === 'page');
      if (!target) await sleep(100);
    }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    };
    const call = (method, params) =>
      new Promise((resolve) => {
        const msgId = ++id;
        pending.set(msgId, resolve);
        ws.send(JSON.stringify({ id: msgId, method, params }));
      });
    return {
      call,
      async evaluate(expression) {
        const res = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description ?? 'erreur JavaScript');
        return res.result?.result?.value;
      },
      /** Événement souris RÉEL (Input.dispatchMouseEvent) : le navigateur produit lui-même pointerdown/move/up. */
      /** `modifiers` : masque DevTools (1 Alt, 2 Ctrl, 4 Méta/Cmd, 8 Maj). */
      async mouse(type, x, y, modifiers = 0) {
        await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: type === 'mouseMoved' ? 0 : 1, modifiers });
      },
      async drag(from, to, steps = 8, modifiers = 0) {
        await this.mouse('mousePressed', from.x, from.y, modifiers);
        for (let i = 1; i <= steps; i++) await this.mouse('mouseMoved', from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, modifiers);
        await this.mouse('mouseReleased', to.x, to.y, modifiers);
      },
      async click(x, y) {
        await this.mouse('mousePressed', x, y);
        await this.mouse('mouseReleased', x, y);
      },
      async key(key, code = key) {
        await call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: key === 'Escape' ? 27 : key === 'Delete' ? 46 : 0 });
        await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code });
      },
      async screenshot() {
        const res = await call('Page.captureScreenshot', { format: 'png' });
        return Buffer.from(res.result.data, 'base64');
      },
      async close() {
        ws.close();
        await close();
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
