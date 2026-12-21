import { HINOIA_LOGO_DATA_URI } from './brand';

const STYLE_ID = 'turbomedia-player-styles';

export const PLAYER_CSS = `
.tm-stage{position:relative;overflow:hidden;transform-origin:0 0;isolation:isolate}
.tm-layer{position:absolute;left:0;top:0;box-sizing:border-box;transform-origin:50% 50%;margin:0;border:0;max-width:none}
.tm-layer--audio{display:none!important}
.tm-blend-veil{position:absolute;inset:0;pointer-events:none;-webkit-backdrop-filter:invert(1);backdrop-filter:invert(1)}
.tm-layer--text{display:flex;align-items:center;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.2;padding:.2em .4em}
.tm-layer--rough svg{display:block;width:100%;height:100%}
.tm-layer--panel svg{display:block;width:100%;height:100%;overflow:visible}
.tm-layer--deform{overflow:visible}
.tm-deform-canvas{position:absolute;left:0;top:0;display:block;pointer-events:none;max-width:none}
.tm-border-overlay{position:absolute;left:0;top:0;pointer-events:none;box-sizing:border-box;display:none}
.tm-player{--tm-bg:#000;--tm-fg:#fff;--tm-bar:rgba(0,0,0,.65);--tm-btn:rgba(255,255,255,.15);--tm-btn-hover:rgba(255,255,255,.3);--tm-tint:rgba(0,0,0,.45);--tm-track:rgba(255,255,255,.16);color-scheme:dark;position:relative;width:100%;max-height:100%;overflow:hidden;background:var(--tm-bg);color:var(--tm-fg);outline:none;user-select:none;-webkit-user-select:none;cursor:pointer;font-family:system-ui,sans-serif;touch-action:manipulation}
.tm-player--light{--tm-bg:#f4f3ef;--tm-fg:#1b1c20;--tm-bar:rgba(244,243,239,.85);--tm-btn:rgba(0,0,0,.07);--tm-btn-hover:rgba(0,0,0,.15);--tm-tint:rgba(244,243,239,.5);--tm-track:rgba(0,0,0,.12);color-scheme:light}
.tm-player:fullscreen{max-height:none;height:100%;aspect-ratio:auto!important}
.tm-frame{position:absolute;left:0;top:0;width:100%;height:100%;transform-origin:0 0;container-type:inline-size}
.tm-player--swipe{touch-action:pan-y pinch-zoom}
.tm-player--fullscreen{position:fixed;inset:0;z-index:2147483646;width:100%;height:100%;height:100dvh;max-height:none;aspect-ratio:auto!important}
.tm-player:fullscreen .tm-controls,.tm-player--fullscreen .tm-controls{padding-left:max(10px,env(safe-area-inset-left));padding-right:max(10px,env(safe-area-inset-right));padding-bottom:max(8px,env(safe-area-inset-bottom))}
.tm-player:fullscreen .tm-annotate-bar,.tm-player--fullscreen .tm-annotate-bar,.tm-player:fullscreen .tm-rec-badge,.tm-player--fullscreen .tm-rec-badge{top:max(8px,env(safe-area-inset-top))}
.tm-viewport{position:absolute;left:0;top:0;transform-origin:0 0}
.tm-cover{position:absolute;left:0;top:0;object-fit:cover;z-index:15;pointer-events:none}
.tm-start{position:absolute;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;background:var(--tm-tint);border:0;cursor:pointer;width:100%;padding:0;color:var(--tm-fg)}
.tm-start::before{content:"";width:0;height:0;border-style:solid;border-width:28px 0 28px 46px;border-color:transparent transparent transparent var(--tm-fg);margin-left:10px;filter:drop-shadow(0 2px 8px rgba(0,0,0,.35))}
.tm-controls{position:absolute;left:0;right:0;bottom:0;z-index:10;display:flex;align-items:center;gap:6px;padding:8px 10px;background:linear-gradient(transparent,var(--tm-bar));color:var(--tm-fg);opacity:0;transition:opacity .2s;cursor:default;font-size:13px}
.tm-player:hover .tm-controls,.tm-player:focus-within .tm-controls{opacity:1}
@media (hover:none){.tm-controls{opacity:1}}
@media (pointer:coarse){.tm-controls button{min-width:40px;height:36px;font-size:16px;border-radius:6px}.tm-annotate-bar button{min-width:36px;height:34px;font-size:15px}.tm-annotate-bar__color{min-width:30px!important;width:30px}}
@container (max-width:560px){.tm-controls{gap:4px;padding:6px 8px;font-size:12px}.tm-controls .tm-brand{display:none}.tm-controls button{min-width:34px}.tm-annotate-bar{top:4px;flex-wrap:nowrap;justify-content:flex-start;overflow-x:auto;max-width:calc(100% - 8px);padding:4px 6px;scrollbar-width:none;-webkit-overflow-scrolling:touch}.tm-annotate-bar::-webkit-scrollbar{display:none}.tm-annotate-bar>*{flex:none}.tm-notice{bottom:52px}}
@container (max-width:400px){.tm-controls [data-tm-role=theme]{display:none}.tm-controls .tm-counter{font-size:11px}.tm-start::before{border-width:20px 0 20px 33px}.tm-start .tm-brand{width:32px;height:32px;right:10px;bottom:10px}}
@container (max-width:300px){.tm-controls [data-tm-role=prev],.tm-controls [data-tm-role=next]{display:none}}
.tm-controls button{background:var(--tm-btn);color:inherit;border:0;border-radius:4px;min-width:32px;height:28px;cursor:pointer;font-size:14px;line-height:1}
.tm-controls button:hover{background:var(--tm-btn-hover)}
.tm-controls .tm-counter{margin-left:auto;font-variant-numeric:tabular-nums;opacity:.85}
.tm-progress{position:absolute;left:0;bottom:0;height:3px;background:var(--tm-fg);opacity:.8;z-index:11;pointer-events:none;transition:width .1s linear}
.tm-brand{flex:none;display:inline-block;width:22px;height:22px;margin-left:4px;background:currentColor;opacity:.8;-webkit-mask:url(${HINOIA_LOGO_DATA_URI}) center/contain no-repeat;mask:url(${HINOIA_LOGO_DATA_URI}) center/contain no-repeat;pointer-events:none}
.tm-splash{position:absolute;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;background:var(--tm-bg);color:var(--tm-fg);cursor:progress;transition:opacity .7s ease,visibility 0s linear 0s}
.tm-splash--done{opacity:0;visibility:hidden;pointer-events:none;transition:opacity .7s ease,visibility 0s linear .7s}
.tm-splash__content{display:flex;flex-direction:column;align-items:center;gap:clamp(14px,4vmin,28px);width:100%;animation:tm-splash-in .5s ease .2s both}
.tm-splash--done .tm-splash__content,.tm-splash--done .tm-splash__logo,.tm-splash--done .tm-splash__bar{animation:none}
.tm-splash__logo{display:block;width:clamp(44px,18%,132px);aspect-ratio:1;background:currentColor;-webkit-mask:url(${HINOIA_LOGO_DATA_URI}) center/contain no-repeat;mask:url(${HINOIA_LOGO_DATA_URI}) center/contain no-repeat;animation:tm-splash-breathe 2.4s ease-in-out infinite}
.tm-splash__logo--image{aspect-ratio:auto;width:auto;height:auto;max-width:clamp(64px,30%,220px);max-height:clamp(48px,30vh,200px);object-fit:contain;background:none;-webkit-mask:none;mask:none}
.tm-splash__track{position:relative;width:clamp(64px,22%,180px);height:2px;border-radius:2px;overflow:hidden;background:var(--tm-track)}
.tm-splash__bar{position:absolute;left:0;top:0;bottom:0;width:100%;border-radius:inherit;background:currentColor;transform-origin:0 50%;transform:scaleX(.04);transition:transform .45s cubic-bezier(.2,.7,.2,1)}
.tm-splash__message{box-sizing:border-box;max-width:min(88%,32em);margin:0;padding:0 12px;font-size:clamp(11px,1.7vmin,14px);line-height:1.5;letter-spacing:.01em;text-align:center;text-wrap:balance;opacity:.62}
.tm-splash--indeterminate .tm-splash__bar{width:35%;transition:none;animation:tm-splash-slide 1.3s ease-in-out infinite}
@keyframes tm-splash-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@keyframes tm-splash-breathe{0%,100%{opacity:.92}50%{opacity:.55}}
@keyframes tm-splash-slide{from{transform:translateX(-100%)}to{transform:translateX(290%)}}
@media (prefers-reduced-motion:reduce){.tm-splash__logo,.tm-splash--indeterminate .tm-splash__bar,.tm-splash__content{animation:none}.tm-splash__bar{transition:none}}
.tm-player--placeholder{aspect-ratio:16/9;cursor:progress}
.tm-start .tm-brand{position:absolute;right:16px;bottom:16px;width:44px;height:44px;margin:0;opacity:.55}
.tm-annotations{position:absolute;left:0;top:0;z-index:5;overflow:visible;pointer-events:none}
.tm-annotations--active{pointer-events:auto;cursor:crosshair;touch-action:none}
.tm-player--annotating{cursor:crosshair}
.tm-player--annotating .tm-controls{opacity:1}
.tm-annotate-bar{position:absolute;top:8px;left:50%;transform:translateX(-50%);z-index:12;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:4px;max-width:calc(100% - 16px);box-sizing:border-box;padding:5px 8px;border-radius:10px;background:var(--tm-bar);color:var(--tm-fg);box-shadow:0 4px 18px rgba(0,0,0,.3);cursor:default;font-size:13px;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
.tm-annotate-bar button{background:var(--tm-btn);color:inherit;border:1px solid transparent;border-radius:6px;min-width:30px;height:28px;cursor:pointer;font-size:14px;line-height:1;padding:0 6px}
.tm-annotate-bar button:hover:not(:disabled){background:var(--tm-btn-hover)}
.tm-annotate-bar button[aria-pressed=true]{border-color:currentColor;background:var(--tm-btn-hover)}
.tm-annotate-bar button:disabled{opacity:.4;cursor:default}
.tm-annotate-bar__color{min-width:24px!important;width:24px;padding:0!important;background:var(--tm-swatch)!important;border:2px solid rgba(128,128,128,.6)!important}
.tm-annotate-bar__color[aria-pressed=true]{outline:2px solid currentColor;outline-offset:1px}
.tm-annotate-bar__size::after{content:"";display:inline-block;width:var(--tm-dot);height:var(--tm-dot);border-radius:50%;background:currentColor;vertical-align:middle}
.tm-annotate-bar__sep{width:1px;height:20px;margin:0 3px;background:currentColor;opacity:.25}
.tm-annotate-bar__status{font-size:12px;opacity:.85;padding:0 4px}
.tm-annotate-bar__status:empty{display:none}
.tm-annotate-input{position:absolute;z-index:13;min-width:10em;transform:translateY(-2px);padding:3px 6px;border:1px dashed currentColor;border-radius:4px;background:rgba(0,0,0,.55);font:600 15px system-ui,sans-serif;outline:none;cursor:text;user-select:text;-webkit-user-select:text}
.tm-player--capturing .tm-viewport{isolation:isolate;transform-style:flat;clip-path:inset(0)}
.tm-controls button.tm-record--on,.tm-annotate-bar button.tm-record--on{color:#ff4d4f}
.tm-rec-badge{position:absolute;top:8px;right:8px;z-index:14;display:flex;align-items:center;gap:4px;padding:3px 9px;border:0;border-radius:999px;background:rgba(200,20,30,.88);color:#fff;font:600 12px system-ui,sans-serif;font-variant-numeric:tabular-nums;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.3);animation:tm-rec-pulse 1.6s ease-in-out infinite}
.tm-rec-badge:hover{background:#c8141e}
@keyframes tm-rec-pulse{0%,100%{opacity:1}50%{opacity:.7}}
@media (prefers-reduced-motion:reduce){.tm-rec-badge{animation:none}}
.tm-notice{position:absolute;left:50%;bottom:48px;transform:translateX(-50%);z-index:14;max-width:calc(100% - 24px);box-sizing:border-box;padding:6px 12px;border-radius:8px;background:var(--tm-bar);color:var(--tm-fg);font-size:12px;text-align:center;pointer-events:none;box-shadow:0 2px 12px rgba(0,0,0,.3)}
`;

/** Injecte la feuille de style du player une seule fois par document. */
export function injectPlayerStyles(doc: Document = document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = PLAYER_CSS;
  doc.head.appendChild(style);
}

const CATALOG_STYLE_ID = 'turbomedia-catalog-styles';

/** Styles neutres (fonctionnent sur fond clair ou sombre) du widget catalogue multi-projets. */
export const CATALOG_CSS = `
.tm-catalog{display:flex;height:100%;min-height:200px;font-family:system-ui,sans-serif;box-sizing:border-box}
.tm-catalog *{box-sizing:border-box}
.tm-catalog__sidebar{width:260px;flex:none;overflow:auto;border-right:1px solid rgba(128,128,128,.3);padding:10px}
.tm-catalog__item{display:flex;flex-direction:column;gap:4px;width:100%;text-align:left;background:rgba(128,128,128,.08);border:1px solid rgba(128,128,128,.3);border-radius:8px;padding:8px 10px;margin-bottom:8px;cursor:pointer;font:inherit;color:inherit}
.tm-catalog__item:hover{border-color:#6ea8fe}
.tm-catalog__item--active{border-color:#6ea8fe;background:rgba(110,168,254,.15)}
.tm-catalog__item small{opacity:.7;font-size:.85em}
.tm-catalog__main{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0}
.tm-catalog__tabs{display:flex;gap:6px;flex-wrap:wrap;padding:8px}
.tm-catalog__tabs:empty{display:none}
.tm-catalog__tabs button{background:rgba(128,128,128,.08);border:1px solid rgba(128,128,128,.3);border-radius:6px;padding:5px 10px;cursor:pointer;font:inherit;color:inherit}
.tm-catalog__tabs button:hover{border-color:#6ea8fe}
.tm-catalog__tab--active{border-color:#6ea8fe;background:rgba(110,168,254,.15)}
.tm-catalog__host{flex:1;min-height:0}
.tm-catalog__status{margin:0;padding:6px 10px;font-size:.85em;opacity:.7}
`;

/** Injecte la feuille de style du catalogue une seule fois par document. */
export function injectCatalogStyles(doc: Document = document): void {
  if (doc.getElementById(CATALOG_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = CATALOG_STYLE_ID;
  style.textContent = CATALOG_CSS;
  doc.head.appendChild(style);
}
