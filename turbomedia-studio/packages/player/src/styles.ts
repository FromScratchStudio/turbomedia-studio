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
.tm-viewport{position:absolute;left:0;top:0;transform-origin:0 0}
.tm-cover{position:absolute;left:0;top:0;object-fit:cover;z-index:15;pointer-events:none}
.tm-start{position:absolute;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;background:var(--tm-tint);border:0;cursor:pointer;width:100%;padding:0;color:var(--tm-fg)}
.tm-start::before{content:"";width:0;height:0;border-style:solid;border-width:28px 0 28px 46px;border-color:transparent transparent transparent var(--tm-fg);margin-left:10px;filter:drop-shadow(0 2px 8px rgba(0,0,0,.35))}
.tm-controls{position:absolute;left:0;right:0;bottom:0;z-index:10;display:flex;align-items:center;gap:6px;padding:8px 10px;background:linear-gradient(transparent,var(--tm-bar));color:var(--tm-fg);opacity:0;transition:opacity .2s;cursor:default;font-size:13px}
.tm-player:hover .tm-controls,.tm-player:focus-within .tm-controls{opacity:1}
@media (hover:none){.tm-controls{opacity:1}}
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
