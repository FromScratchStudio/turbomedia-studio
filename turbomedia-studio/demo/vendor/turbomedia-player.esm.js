var N = Object.defineProperty;
var R = (n, t, e) => t in n ? N(n, t, { enumerable: !0, configurable: !0, writable: !0, value: e }) : n[t] = e;
var l = (n, t, e) => R(n, typeof t != "symbol" ? t + "" : t, e);
const q = "turbomedia";
const L = ["image", "video", "audio", "html", "embed", "code"], D = [...L, "text"], C = ["x", "y", "width", "height", "rotation", "scale", "opacity", "volume", "pan"], P = ["linear", "ease-in", "ease-out", "ease-in-out", "hold"], U = ["fill", "contain", "cover"], j = ["left", "center", "right"], G = ["none", "lowpass", "highpass"];
function _(n, t) {
  const e = Math.min(1, Math.max(0, t));
  switch (n) {
    case "linear":
      return e;
    case "ease-in":
      return e * e * e;
    case "ease-out":
      return 1 - (1 - e) ** 3;
    case "ease-in-out":
      return e < 0.5 ? 4 * e * e * e : 1 - (-2 * e + 2) ** 3 / 2;
    case "hold":
      return e >= 1 ? 1 : 0;
  }
}
function z(n, t, e) {
  if (!n || n.length === 0) return e;
  const i = n[0], s = n[n.length - 1];
  if (t <= i.t) return i.v;
  if (t >= s.t) return s.v;
  let r = 0, o = n.length - 1;
  for (; o - r > 1; ) {
    const m = r + o >> 1;
    n[m].t <= t ? r = m : o = m;
  }
  const a = n[r], h = n[o], u = h.t - a.t, c = u <= 0 ? 1 : (t - a.t) / u;
  return a.v + (h.v - a.v) * _(a.ease, c);
}
function V(n, t) {
  return n.visible && t >= n.start && t < n.end;
}
function B(n, t, e) {
  return z(n.tracks[t], e, n.props[t]);
}
function Y(n, t) {
  const e = { active: V(n, t) };
  for (const i of C) e[i] = B(n, i, t);
  return e;
}
function H(n) {
  return { x: 0, y: 0, width: n.width, height: n.height, rotation: 0, scale: 1, opacity: 1, volume: 1, pan: 0 };
}
const d = {
  eq: { low: 0, mid: 0, high: 0 },
  filter: { type: "none", frequency: 1e3, resonance: 1 },
  compressor: { enabled: !1, threshold: -24, ratio: 4, attack: 0.02, release: 0.25 },
  reverb: { mix: 0, decay: 1.5 }
};
function W(n) {
  var t;
  return (t = n.audioEffects) != null ? t : d;
}
const v = {
  text: "Texte",
  fontFamily: "system-ui, sans-serif",
  fontSize: 64,
  color: "#ffffff",
  background: "transparent",
  align: "center"
};
function K(n) {
  return /^(https?:)?\/\//i.test(n) || n.startsWith("data:") || n.startsWith("blob:");
}
class b extends Error {
  constructor(t, e) {
    super(`${t} : ${e}`), this.path = t, this.name = "ProjectValidationError";
  }
}
class g {
  constructor(t, e) {
    this.value = t, this.path = e;
  }
  static of(t, e) {
    if (typeof t != "object" || t === null || Array.isArray(t))
      throw new b(e, "objet attendu");
    return new g(t, e);
  }
  fail(t, e) {
    throw new b(`${this.path}.${t}`, e);
  }
  string(t, e) {
    const i = this.value[t];
    return i === void 0 && e !== void 0 ? e : (typeof i != "string" && this.fail(t, "chaîne attendue"), i);
  }
  optionalString(t) {
    return this.value[t] === void 0 ? void 0 : this.string(t);
  }
  number(t, e) {
    const i = this.value[t];
    return i === void 0 && e !== void 0 ? e : ((typeof i != "number" || !Number.isFinite(i)) && this.fail(t, "nombre fini attendu"), i);
  }
  optionalNumber(t) {
    return this.value[t] === void 0 ? void 0 : this.number(t);
  }
  boolean(t, e) {
    const i = this.value[t];
    return i === void 0 ? e : (typeof i != "boolean" && this.fail(t, "booléen attendu"), i);
  }
  oneOf(t, e, i) {
    const s = this.string(t, i);
    return e.includes(s) || this.fail(t, `valeur parmi ${e.join(", ")} attendue`), s;
  }
  array(t, e, i) {
    const s = this.value[t];
    return s === void 0 && i !== void 0 ? i : (Array.isArray(s) || this.fail(t, "tableau attendu"), s.map((r, o) => e(r, `${this.path}.${t}[${o}]`)));
  }
  child(t) {
    const e = this.value[t];
    return e === void 0 ? void 0 : g.of(e, `${this.path}.${t}`);
  }
  raw(t) {
    return this.value[t];
  }
}
function Q(n) {
  return {
    width: Math.max(1, n.number("width")),
    height: Math.max(1, n.number("height")),
    background: n.string("background", "#000000")
  };
}
function J(n, t) {
  const e = g.of(n, t);
  return { originalName: e.string("originalName", ""), backup: e.string("backup", ""), replacedAt: e.string("replacedAt", "") };
}
function X(n, t) {
  const e = g.of(n, t), i = {
    id: e.string("id"),
    type: e.oneOf("type", L),
    name: e.string("name", ""),
    src: e.string("src")
  }, s = e.optionalNumber("width"), r = e.optionalNumber("height"), o = e.optionalNumber("duration"), a = e.optionalString("originalName"), h = e.array("history", J, []);
  return s !== void 0 && (i.width = s), r !== void 0 && (i.height = r), o !== void 0 && (i.duration = o), a !== void 0 && (i.originalName = a), h.length > 0 && (i.history = h), i;
}
function Z(n, t) {
  const e = g.of(n, t);
  return { t: Math.max(0, e.number("t")), v: e.number("v"), ease: e.oneOf("ease", P, "linear") };
}
function tt(n) {
  const t = {};
  if (!n) return t;
  for (const e of C) {
    if (n.raw(e) === void 0) continue;
    const i = n.array(e, Z).sort((s, r) => s.t - r.t);
    i.length > 0 && (t[e] = i);
  }
  return t;
}
function et(n) {
  return n ? {
    text: n.string("text", v.text),
    fontFamily: n.string("fontFamily", v.fontFamily),
    fontSize: n.number("fontSize", v.fontSize),
    color: n.string("color", v.color),
    background: n.string("background", v.background),
    align: n.oneOf("align", j, v.align)
  } : { ...v };
}
function it(n) {
  var r, o, a, h, u, c, m, f, p, x, y, I, M;
  if (!n) return;
  const t = n.child("eq"), e = n.child("filter"), i = n.child("compressor"), s = n.child("reverb");
  return {
    eq: {
      low: (r = t == null ? void 0 : t.number("low", d.eq.low)) != null ? r : d.eq.low,
      mid: (o = t == null ? void 0 : t.number("mid", d.eq.mid)) != null ? o : d.eq.mid,
      high: (a = t == null ? void 0 : t.number("high", d.eq.high)) != null ? a : d.eq.high
    },
    filter: {
      type: (h = e == null ? void 0 : e.oneOf("type", G, d.filter.type)) != null ? h : d.filter.type,
      frequency: (u = e == null ? void 0 : e.number("frequency", d.filter.frequency)) != null ? u : d.filter.frequency,
      resonance: (c = e == null ? void 0 : e.number("resonance", d.filter.resonance)) != null ? c : d.filter.resonance
    },
    compressor: {
      enabled: (m = i == null ? void 0 : i.boolean("enabled", d.compressor.enabled)) != null ? m : d.compressor.enabled,
      threshold: (f = i == null ? void 0 : i.number("threshold", d.compressor.threshold)) != null ? f : d.compressor.threshold,
      ratio: (p = i == null ? void 0 : i.number("ratio", d.compressor.ratio)) != null ? p : d.compressor.ratio,
      attack: (x = i == null ? void 0 : i.number("attack", d.compressor.attack)) != null ? x : d.compressor.attack,
      release: (y = i == null ? void 0 : i.number("release", d.compressor.release)) != null ? y : d.compressor.release
    },
    reverb: {
      mix: (I = s == null ? void 0 : s.number("mix", d.reverb.mix)) != null ? I : d.reverb.mix,
      decay: (M = s == null ? void 0 : s.number("decay", d.reverb.decay)) != null ? M : d.reverb.decay
    }
  };
}
function st(n, t, e, i) {
  var f;
  const s = g.of(n, t), r = s.oneOf("kind", D), o = H(e), a = s.child("props"), h = { ...o };
  for (const p of C) h[p] = (f = a == null ? void 0 : a.number(p, o[p])) != null ? f : o[p];
  const u = Math.max(0, s.number("start", 0)), c = {
    id: s.string("id"),
    name: s.string("name", r),
    kind: r,
    start: u,
    end: Math.max(u + 1, s.number("end")),
    visible: s.boolean("visible", !0),
    locked: s.boolean("locked", !1),
    interactive: s.boolean("interactive", !1),
    muted: s.boolean("muted", !1),
    fit: s.oneOf("fit", U, "fill"),
    mediaOffset: s.number("mediaOffset", 0),
    loop: s.boolean("loop", !1),
    props: h,
    tracks: tt(s.child("tracks"))
  }, m = it(s.child("audioEffects"));
  if (m && (c.audioEffects = m), r === "text")
    c.text = et(s.child("text"));
  else {
    const p = s.string("assetId");
    if (!i.has(p)) throw new b(`${t}.assetId`, `asset inconnu « ${p} »`);
    c.assetId = p;
  }
  return c;
}
function nt(n, t) {
  const e = g.of(n, t);
  return { id: e.string("id"), t: Math.max(0, e.number("t")), label: e.string("label", "") };
}
function rt(n, t, e, i) {
  const s = g.of(n, t);
  return {
    id: s.string("id"),
    name: s.string("name", "Séquence"),
    duration: Math.max(1, s.number("duration")),
    background: s.string("background", "transparent"),
    layers: s.array("layers", (r, o) => st(r, o, e, i), []),
    markers: s.array("markers", nt, []).sort((r, o) => r.t - o.t)
  };
}
function $(n) {
  const t = g.of(n, "$");
  if (t.string("format") !== q) throw new b("$.format", `« ${q} » attendu`);
  const e = t.number("version");
  if (e > 1)
    throw new b("$.version", `version ${e} plus récente que ce logiciel (1)`);
  const i = t.child("stage");
  if (!i) throw new b("$.stage", "champ obligatoire");
  const s = Q(i), r = t.array("assets", X, []), o = new Set(r.map((u) => u.id)), a = t.array("sequences", (u, c) => rt(u, c, s, o));
  if (a.length === 0) throw new b("$.sequences", "au moins une séquence attendue");
  const h = (/* @__PURE__ */ new Date()).toISOString();
  return {
    format: q,
    version: 1,
    id: t.string("id"),
    title: t.string("title", "Sans titre"),
    createdAt: t.string("createdAt", h),
    updatedAt: t.string("updatedAt", h),
    stage: s,
    assets: r,
    sequences: a
  };
}
function ot(n, t) {
  return t ? n.assets.find((e) => e.id === t) : void 0;
}
function at(n) {
  const t = n.markers.map((e) => e.t).filter((e) => e > 0 && e < n.duration);
  return t.push(n.duration), [...new Set(t)].sort((e, i) => e - i);
}
const O = (n) => Math.min(1, Math.max(0, n)), ct = (n) => Math.min(1, Math.max(-1, n));
class lt {
  constructor(t, e) {
    l(this, "source");
    l(this, "low");
    l(this, "mid");
    l(this, "high");
    l(this, "filter");
    l(this, "compressor");
    l(this, "dryGain");
    l(this, "wetGain");
    l(this, "convolver");
    l(this, "pan");
    l(this, "gain");
    l(this, "reverbDecay", -1);
    l(this, "lastVolume", 1);
    this.context = t, this.source = t.createMediaElementSource(e), this.low = t.createBiquadFilter(), this.low.type = "lowshelf", this.low.frequency.value = 320, this.mid = t.createBiquadFilter(), this.mid.type = "peaking", this.mid.frequency.value = 1e3, this.mid.Q.value = 0.8, this.high = t.createBiquadFilter(), this.high.type = "highshelf", this.high.frequency.value = 3200, this.filter = t.createBiquadFilter(), this.compressor = t.createDynamicsCompressor(), this.dryGain = t.createGain(), this.wetGain = t.createGain(), this.wetGain.gain.value = 0, this.convolver = t.createConvolver(), this.pan = t.createStereoPanner(), this.gain = t.createGain(), this.source.connect(this.low), this.low.connect(this.mid), this.mid.connect(this.high), this.high.connect(this.filter), this.filter.connect(this.compressor), this.compressor.connect(this.dryGain), this.compressor.connect(this.convolver), this.convolver.connect(this.wetGain), this.dryGain.connect(this.pan), this.wetGain.connect(this.pan), this.pan.connect(this.gain), this.gain.connect(t.destination);
  }
  /** Applique les réglages courants (effets, volume/pan animés, mixeur). Sans effet audible si rien n'a changé. */
  update(t, e, i, s) {
    this.low.gain.value = t.eq.low, this.mid.gain.value = t.eq.mid, this.high.gain.value = t.eq.high, t.filter.type === "none" ? (this.filter.type = "allpass", this.filter.frequency.value = 2e4, this.filter.Q.value = 0) : (this.filter.type = t.filter.type, this.filter.frequency.value = t.filter.frequency, this.filter.Q.value = t.filter.resonance), t.compressor.enabled ? (this.compressor.threshold.value = t.compressor.threshold, this.compressor.ratio.value = t.compressor.ratio, this.compressor.attack.value = t.compressor.attack, this.compressor.release.value = t.compressor.release) : (this.compressor.threshold.value = 0, this.compressor.ratio.value = 1, this.compressor.attack.value = 3e-3, this.compressor.release.value = 0.25);
    const r = O(t.reverb.mix);
    this.dryGain.gain.value = 1 - r, this.wetGain.gain.value = r, r > 0 && this.reverbDecay !== t.reverb.decay && (this.convolver.buffer = ht(this.context, t.reverb.decay), this.reverbDecay = t.reverb.decay), this.pan.pan.value = ct(i), this.lastVolume = O(e), this.gain.gain.value = s ? 0 : this.lastVolume;
  }
  /** Mise en sourdine immédiate (mixeur global), sans attendre le prochain `update`. */
  setMuted(t) {
    this.gain.gain.value = t ? 0 : this.lastVolume;
  }
  dispose() {
    for (const t of [this.source, this.low, this.mid, this.high, this.filter, this.compressor, this.dryGain, this.wetGain, this.convolver, this.pan, this.gain])
      t.disconnect();
  }
}
function ht(n, t) {
  const e = Math.min(8, Math.max(0.1, t)), i = Math.max(1, Math.floor(n.sampleRate * e)), s = n.createBuffer(2, i, n.sampleRate);
  for (let r = 0; r < s.numberOfChannels; r++) {
    const o = s.getChannelData(r);
    for (let a = 0; a < i; a++) o[a] = (Math.random() * 2 - 1) * (1 - a / i) ** 2.5;
  }
  return s;
}
const dt = 0.3, ut = 0.04, T = (n) => Math.min(1, Math.max(0, n));
function mt() {
  var n;
  return (n = window.AudioContext) != null ? n : window.webkitAudioContext;
}
function pt(n) {
  const t = n.indexOf(",");
  if (t < 0) return "";
  try {
    return decodeURIComponent(n.slice(t + 1));
  } catch {
    return "";
  }
}
function ft(n) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
iframe, embed, object, video { display: block; width: 100% !important; height: 100% !important; border: 0; }
</style></head><body>${n}</body></html>`;
}
class gt {
  constructor(t, e) {
    l(this, "stage");
    l(this, "nodes", /* @__PURE__ */ new Map());
    l(this, "audioChains", /* @__PURE__ */ new Map());
    l(this, "audioContext", null);
    l(this, "muted", !1);
    this.options = e, this.stage = t.ownerDocument.createElement("div"), this.stage.className = "tm-stage", t.appendChild(this.stage);
  }
  /** Synchronise les éléments DOM avec les calques (création, mise à jour, suppression). */
  setScene(t, e) {
    const i = e.background && e.background !== "transparent" ? e.background : t.stage.background;
    Object.assign(this.stage.style, {
      width: `${t.stage.width}px`,
      height: `${t.stage.height}px`,
      background: i
    });
    const s = /* @__PURE__ */ new Set();
    e.layers.forEach((r, o) => {
      var m;
      const a = ot(t, r.assetId), h = a ? this.options.resolveUrl(a) : "", u = `${r.kind}|${(m = r.assetId) != null ? m : ""}|${h}`;
      let c = this.nodes.get(r.id);
      c && c.signature !== u && (this.dispose(c), c = void 0), c || (c = this.createNode(r, h, u), this.stage.appendChild(c.el), this.nodes.set(r.id, c)), c.layer = r, this.configure(c, o), s.add(r.id);
    });
    for (const [r, o] of this.nodes)
      s.has(r) || (this.dispose(o), this.nodes.delete(r));
  }
  render(t, e) {
    var i;
    e && ((i = this.audioContext) == null ? void 0 : i.state) === "suspended" && this.audioContext.resume().catch(() => {
    });
    for (const s of this.nodes.values()) {
      const r = Y(s.layer, t), { style: o } = s.el;
      if (!r.active) {
        o.display = "none", s.media && !s.media.paused && s.media.pause();
        continue;
      }
      o.display = "", o.width = `${r.width}px`, o.height = `${r.height}px`, o.opacity = String(T(r.opacity)), o.transform = `translate(${r.x}px, ${r.y}px) rotate(${r.rotation}deg) scale(${r.scale})`, s.media && this.syncMedia(s, t, e, r);
    }
  }
  /** Coupe le son de toutes les pistes (indépendamment du mixeur par calque). */
  setMuted(t) {
    this.muted = t;
    for (const e of this.nodes.values()) {
      if (!e.media) continue;
      const i = t || e.layer.muted, s = this.audioChains.get(e.layer.id);
      s ? s.setMuted(i) : e.media.muted = i;
    }
  }
  /** Met en pause tous les médias (ex. fermeture de l'aperçu). */
  pauseAll() {
    var t;
    for (const e of this.nodes.values()) (t = e.media) == null || t.pause();
  }
  destroy() {
    for (const t of this.nodes.values()) this.dispose(t);
    this.nodes.clear(), this.stage.remove(), this.audioContext && (this.audioContext.close().catch(() => {
    }), this.audioContext = null);
  }
  createNode(t, e, i) {
    const s = this.stage.ownerDocument;
    let r, o = null;
    switch (t.kind) {
      case "image": {
        const a = s.createElement("img");
        a.alt = "", a.draggable = !1, a.decoding = "async", a.src = e, r = a;
        break;
      }
      case "video":
      case "audio": {
        o = s.createElement(t.kind), o.src = e, o.preload = "auto", o instanceof HTMLVideoElement && (o.playsInline = !0), r = o, this.attachAudioChain(t.id, o);
        break;
      }
      case "html":
      case "embed": {
        const a = s.createElement("iframe");
        a.src = e, a.allow = "autoplay; fullscreen; encrypted-media; picture-in-picture", a.referrerPolicy = "strict-origin-when-cross-origin", a.setAttribute("frameborder", "0"), r = a;
        break;
      }
      case "code": {
        const a = s.createElement("iframe");
        a.srcdoc = ft(pt(e)), a.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share", a.referrerPolicy = "strict-origin-when-cross-origin", a.setAttribute("frameborder", "0"), r = a;
        break;
      }
      case "text":
        r = s.createElement("div");
        break;
    }
    return r.classList.add("tm-layer", `tm-layer--${t.kind}`), r.dataset.layerId = t.id, { signature: i, el: r, media: o, layer: t };
  }
  configure(t, e) {
    const { el: i, layer: s } = t;
    i.style.zIndex = String(e + 1);
    const r = this.options.mode === "player" && s.interactive;
    if (i.classList.toggle("tm-layer--interactive", r), i.style.pointerEvents = r ? "auto" : "none", (s.kind === "image" || s.kind === "video") && (i.style.objectFit = s.fit), t.media && (t.media.loop = !1, this.audioChains.has(s.id) || (t.media.muted = this.muted || s.muted), t.media instanceof HTMLVideoElement && (t.media.controls = r)), s.kind === "text" && s.text) {
      const { text: o, fontFamily: a, fontSize: h, color: u, background: c, align: m } = s.text;
      i.textContent !== o && (i.textContent = o), Object.assign(i.style, {
        fontFamily: a,
        fontSize: `${h}px`,
        color: u,
        background: c,
        textAlign: m,
        justifyContent: m === "left" ? "flex-start" : m === "right" ? "flex-end" : "center"
      });
    }
  }
  syncMedia(t, e, i, s) {
    const { media: r, layer: o } = t;
    if (!r) return;
    let a = Math.max(0, (e - o.start + o.mediaOffset) / 1e3);
    const h = r.duration, u = Number.isFinite(h) && h > 0;
    u && (a = o.loop ? a % h : Math.min(a, h));
    const c = this.audioChains.get(o.id), m = this.muted || o.muted;
    c ? c.update(W(o), s.volume, s.pan, m) : (r.volume = T(s.volume), r.muted = m);
    const f = Math.abs(r.currentTime - a);
    try {
      if (i) {
        f > dt && (r.currentTime = a);
        const p = u && !o.loop && a >= h - 0.05;
        r.paused && !p && r.play().catch(() => {
        });
      } else
        r.paused || r.pause(), f > ut && (r.currentTime = a);
    } catch {
    }
  }
  dispose(t) {
    var e;
    (e = this.audioChains.get(t.layer.id)) == null || e.dispose(), this.audioChains.delete(t.layer.id), t.media && (t.media.pause(), t.media.removeAttribute("src"), t.media.load()), t.el.remove();
  }
  /** Relie le média au graphe Web Audio partagé ; repli silencieux sur le volume natif si indisponible. */
  attachAudioChain(t, e) {
    try {
      if (!this.audioContext) {
        const i = mt();
        if (!i) return;
        this.audioContext = new i();
      }
      this.audioChains.set(t, new lt(this.audioContext, e));
    } catch {
    }
  }
}
const F = "turbomedia-player-styles", vt = `
.tm-stage{position:relative;overflow:hidden;transform-origin:0 0}
.tm-layer{position:absolute;left:0;top:0;box-sizing:border-box;transform-origin:50% 50%;margin:0;border:0;max-width:none}
.tm-layer--audio{display:none!important}
.tm-layer--text{display:flex;align-items:center;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.2;padding:.2em .4em}
.tm-player{position:relative;width:100%;max-height:100%;overflow:hidden;background:#000;outline:none;user-select:none;-webkit-user-select:none;cursor:pointer;font-family:system-ui,sans-serif;touch-action:manipulation}
.tm-player:fullscreen{max-height:none;height:100%;aspect-ratio:auto!important}
.tm-viewport{position:absolute;left:0;top:0;transform-origin:0 0}
.tm-start{position:absolute;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);border:0;cursor:pointer;width:100%;padding:0}
.tm-start::before{content:"";width:0;height:0;border-style:solid;border-width:28px 0 28px 46px;border-color:transparent transparent transparent #fff;margin-left:10px;filter:drop-shadow(0 2px 8px rgba(0,0,0,.6))}
.tm-controls{position:absolute;left:0;right:0;bottom:0;z-index:10;display:flex;align-items:center;gap:6px;padding:8px 10px;background:linear-gradient(transparent,rgba(0,0,0,.65));color:#fff;opacity:0;transition:opacity .2s;cursor:default;font-size:13px}
.tm-player:hover .tm-controls,.tm-player:focus-within .tm-controls{opacity:1}
@media (hover:none){.tm-controls{opacity:1}}
.tm-controls button{background:rgba(255,255,255,.15);color:#fff;border:0;border-radius:4px;min-width:32px;height:28px;cursor:pointer;font-size:14px;line-height:1}
.tm-controls button:hover{background:rgba(255,255,255,.3)}
.tm-controls .tm-counter{margin-left:auto;font-variant-numeric:tabular-nums;opacity:.85}
.tm-progress{position:absolute;left:0;bottom:0;height:3px;background:#fff;opacity:.8;z-index:11;pointer-events:none;transition:width .1s linear}
`;
function bt(n = document) {
  if (n.getElementById(F)) return;
  const t = n.createElement("style");
  t.id = F, t.textContent = vt, n.head.appendChild(t);
}
const w = 1;
class S {
  constructor(t, e, i = {}) {
    l(this, "root");
    l(this, "viewport");
    l(this, "renderer");
    l(this, "options");
    l(this, "listeners", /* @__PURE__ */ new Map());
    l(this, "cleanups", []);
    l(this, "controls", null);
    l(this, "seqIndex", 0);
    l(this, "time", 0);
    l(this, "playing", !1);
    l(this, "started", !1);
    l(this, "stops", []);
    l(this, "rafId", 0);
    l(this, "lastFrame", 0);
    l(this, "tick", (t) => {
      if (!this.playing) return;
      const e = Math.min(Math.max(0, t - this.lastFrame), 100);
      this.lastFrame = t;
      const i = this.nextStop(this.time), s = this.time + e;
      if (i !== void 0 && s >= i) {
        if (this.landOnStop(i), !this.playing) return;
      } else
        this.time = s, this.draw(), this.emit("timeupdate");
      this.rafId = requestAnimationFrame(this.tick);
    });
    var a, h, u, c, m, f, p, x;
    this.project = e;
    const s = t.ownerDocument;
    bt(s), this.options = {
      mode: (a = i.mode) != null ? a : "step",
      controls: (h = i.controls) != null ? h : !0,
      startOverlay: (u = i.startOverlay) != null ? u : !0,
      keyboard: (c = i.keyboard) != null ? c : !0,
      clickToAdvance: (m = i.clickToAdvance) != null ? m : !0,
      loop: (f = i.loop) != null ? f : !1
    };
    const r = (p = i.baseUrl) != null ? p : s.baseURI, o = (x = i.resolveUrl) != null ? x : ((y) => K(y.src) ? y.src : new URL(y.src, r).href);
    this.root = s.createElement("div"), this.root.className = "tm-player", this.root.tabIndex = 0, this.root.style.aspectRatio = `${e.stage.width} / ${e.stage.height}`, this.root.setAttribute("role", "region"), this.root.setAttribute("aria-label", e.title), this.viewport = s.createElement("div"), this.viewport.className = "tm-viewport", this.root.appendChild(this.viewport), this.renderer = new gt(this.viewport, { mode: "player", resolveUrl: o }), this.options.controls && this.buildControls(), t.appendChild(this.root), this.bindEvents(), this.goToSequence(this.resolveSequenceIndex(i.sequence), 0), this.options.startOverlay ? this.buildStartOverlay() : this.start();
  }
  /** Charge un projet depuis une URL de JSON, un objet déjà parsé ou un JSON brut, puis monte le player. */
  static async load(t, e, i = {}) {
    if (typeof e == "string") {
      const s = new URL(e, document.baseURI).href, r = await fetch(s);
      if (!r.ok) throw new Error(`TurboMedia : impossible de charger ${s} (${r.status})`);
      return new S(t, $(await r.json()), { baseUrl: s, ...i });
    }
    return new S(t, $(e), i);
  }
  // ─── API publique ──────────────────────────────────────────────────────────
  get state() {
    const t = this.stops.filter((e) => e <= this.time + w).length;
    return {
      sequenceIndex: this.seqIndex,
      sequenceCount: this.project.sequences.length,
      time: this.time,
      duration: this.sequence.duration,
      playing: this.playing,
      step: t,
      stepCount: this.stops.length
    };
  }
  on(t, e) {
    var s;
    const i = (s = this.listeners.get(t)) != null ? s : /* @__PURE__ */ new Set();
    return i.add(e), this.listeners.set(t, i), () => i.delete(e);
  }
  play() {
    this.playing || this.atSequenceEnd() && !this.advanceSequence() || (this.playing = !0, this.lastFrame = performance.now(), this.rafId = requestAnimationFrame(this.tick), this.emit("play"));
  }
  pause() {
    this.playing && (this.playing = !1, cancelAnimationFrame(this.rafId), this.draw(), this.emit("pause"));
  }
  toggle() {
    this.playing ? this.pause() : this.play();
  }
  /** Avance d'une étape : termine la transition en cours ou lance la suivante. */
  next() {
    if (!this.started) return this.start();
    if (this.playing) {
      const t = this.nextStop(this.time);
      t !== void 0 && this.landOnStop(t);
      return;
    }
    this.play();
  }
  /** Revient à l'arrêt précédent (sans animation), éventuellement dans la séquence précédente. */
  prev() {
    this.pause();
    const t = [0, ...this.stops].filter((e) => e < this.time - w).pop();
    if (t !== void 0) return this.seek(t);
    if (this.seqIndex > 0) {
      const e = this.seqIndex - 1;
      this.goToSequence(e, this.project.sequences[e].duration);
    }
  }
  seek(t) {
    this.time = Math.min(this.sequence.duration, Math.max(0, t)), this.draw(), this.emit("timeupdate");
  }
  goToSequence(t, e = 0) {
    const i = Math.min(this.project.sequences.length - 1, Math.max(0, t));
    this.seqIndex = i, this.stops = this.options.mode === "continuous" ? [this.sequence.duration] : at(this.sequence), this.renderer.setScene(this.project, this.sequence), this.layout(), this.seek(e), this.emit("sequencechange");
  }
  setMuted(t) {
    this.renderer.setMuted(t);
  }
  toggleFullscreen() {
    var e, i;
    const t = this.root.ownerDocument;
    t.fullscreenElement ? t.exitFullscreen() : (i = (e = this.root).requestFullscreen) == null || i.call(e).catch(() => {
    });
  }
  destroy() {
    cancelAnimationFrame(this.rafId), this.playing = !1;
    for (const t of this.cleanups) t();
    this.listeners.clear(), this.renderer.destroy(), this.root.remove();
  }
  // ─── Lecture ───────────────────────────────────────────────────────────────
  get sequence() {
    return this.project.sequences[this.seqIndex];
  }
  landOnStop(t) {
    this.time = t, this.draw();
    const e = t >= this.sequence.duration - w;
    e && this.options.mode === "continuous" && this.advanceSequence() || (this.pause(), this.emit(e && this.isLastSequence() ? "end" : "step"));
  }
  /** Passe à la séquence suivante (ou boucle). Renvoie `false` s'il n'y en a pas. */
  advanceSequence() {
    if (!this.isLastSequence()) this.goToSequence(this.seqIndex + 1, 0);
    else if (this.options.loop) this.goToSequence(0, 0);
    else return !1;
    return !0;
  }
  nextStop(t) {
    return this.stops.find((e) => e > t + w);
  }
  atSequenceEnd() {
    return this.time >= this.sequence.duration - w;
  }
  isLastSequence() {
    return this.seqIndex >= this.project.sequences.length - 1;
  }
  draw() {
    const t = Math.min(this.time, this.sequence.duration - w);
    this.renderer.render(t, this.playing), this.updateControls();
  }
  start() {
    this.dismissStartOverlay(), this.play();
  }
  dismissStartOverlay() {
    var t;
    this.started = !0, (t = this.root.querySelector(".tm-start")) == null || t.remove();
  }
  resolveSequenceIndex(t) {
    if (typeof t == "number") return t;
    if (typeof t == "string") {
      const e = this.project.sequences.findIndex((s) => s.id === t);
      if (e >= 0) return e;
      const i = Number(t);
      if (Number.isInteger(i)) return i;
    }
    return 0;
  }
  emit(t) {
    const e = this.listeners.get(t);
    if (!e || e.size === 0) return;
    const i = this.state;
    for (const s of e) s(i);
  }
  // ─── Mise en page & interface ──────────────────────────────────────────────
  layout() {
    const { width: t, height: e } = this.project.stage, i = this.root.getBoundingClientRect();
    if (i.width === 0 || i.height === 0) return;
    const s = Math.min(i.width / t, i.height / e), r = (i.width - t * s) / 2, o = (i.height - e * s) / 2;
    this.viewport.style.transform = `translate(${r}px, ${o}px) scale(${s})`;
  }
  bindEvents() {
    const t = this.root.ownerDocument.defaultView;
    if (t && "ResizeObserver" in t) {
      const i = new t.ResizeObserver(() => this.layout());
      i.observe(this.root), this.cleanups.push(() => i.disconnect());
    }
    const e = (i) => {
      const s = i.target;
      !this.options.clickToAdvance || s.closest(".tm-controls, .tm-start, .tm-layer--interactive") || this.next();
    };
    if (this.root.addEventListener("click", e), this.cleanups.push(() => this.root.removeEventListener("click", e)), this.options.keyboard) {
      const i = (s) => {
        const r = ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"], o = ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"];
        if (r.includes(s.key)) this.next();
        else if (o.includes(s.key)) this.prev();
        else if (s.key === "f" || s.key === "F") this.toggleFullscreen();
        else return;
        s.preventDefault();
      };
      this.root.addEventListener("keydown", i), this.cleanups.push(() => this.root.removeEventListener("keydown", i));
    }
  }
  buildStartOverlay() {
    const e = this.root.ownerDocument.createElement("button");
    e.className = "tm-start", e.type = "button", e.setAttribute("aria-label", "Lancer la lecture"), e.addEventListener("click", () => {
      this.root.focus(), this.start();
    }), this.root.appendChild(e);
  }
  buildControls() {
    const t = this.root.ownerDocument, e = t.createElement("div");
    e.className = "tm-controls";
    const i = (a, h, u) => {
      const c = t.createElement("button");
      return c.type = "button", c.textContent = a, c.title = h, c.setAttribute("aria-label", h), c.addEventListener("click", () => {
        this.dismissStartOverlay(), u();
      }), e.appendChild(c), c;
    };
    i("⏮", "Précédent", () => this.prev());
    const s = i("▶", "Lecture / pause", () => this.toggle());
    i("⏭", "Suivant", () => this.next());
    const r = t.createElement("span");
    r.className = "tm-counter", e.appendChild(r), i("⛶", "Plein écran", () => this.toggleFullscreen());
    const o = t.createElement("div");
    o.className = "tm-progress", this.root.append(e, o), this.controls = { bar: e, play: s, counter: r, progress: o };
  }
  updateControls() {
    if (!this.controls) return;
    const { step: t, stepCount: e, sequenceIndex: i, sequenceCount: s, time: r, duration: o } = this.state;
    this.controls.play.textContent = this.playing ? "⏸" : "▶";
    const a = s > 1 ? ` · séquence ${i + 1}/${s}` : "";
    this.controls.counter.textContent = `${t}/${e}${a}`, this.controls.progress.style.width = `${r / o * 100}%`;
  }
}
const k = "data-turbomedia-ready", E = /* @__PURE__ */ new WeakMap();
function qt(n) {
  const t = typeof n == "string" ? document.querySelector(n) : n;
  return t ? E.get(t) : void 0;
}
async function A(n, t, e) {
  var s;
  (s = E.get(n)) == null || s.destroy();
  const i = await S.load(n, t, e);
  return E.set(n, i), i;
}
function kt(n, t, e = {}) {
  const i = typeof n == "string" ? document.querySelector(n) : n;
  return i ? A(i, t, e) : Promise.reject(new Error(`TurboMedia : conteneur introuvable (${String(n)})`));
}
const yt = (n) => n === void 0 ? void 0 : n !== "false" && n !== "0";
function wt(n) {
  const { dataset: t } = n, e = {};
  (t.mode === "step" || t.mode === "continuous") && (e.mode = t.mode), t.sequence && (e.sequence = t.sequence), t.baseUrl && (e.baseUrl = t.baseUrl);
  const i = { controls: "controls", startOverlay: "startOverlay", keyboard: "keyboard", loop: "loop", clickToAdvance: "clickToAdvance" };
  for (const [s, r] of Object.entries(i)) {
    const o = yt(t[r]);
    o !== void 0 && (e[s] = o);
  }
  return e;
}
function xt(n = document) {
  const t = n.querySelectorAll(`[data-turbomedia]:not([${k}]), [data-turbomedia-json]:not([${k}])`), e = Array.from(t, async (i) => {
    var o;
    i.setAttribute(k, "");
    const s = wt(i), r = i.dataset.turbomediaJson;
    try {
      if (r) {
        const a = document.querySelector(r);
        if (!(a != null && a.textContent)) throw new Error(`TurboMedia : données introuvables (${r})`);
        return await A(i, JSON.parse(a.textContent), s);
      }
      return await A(i, (o = i.dataset.turbomedia) != null ? o : "", s);
    } catch (a) {
      throw i.textContent = a instanceof Error ? a.message : String(a), a;
    }
  });
  return Promise.all(e);
}
if (typeof document != "undefined") {
  const n = () => void xt().catch((t) => console.error(t));
  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", n, { once: !0 }) : n();
}
export {
  vt as PLAYER_CSS,
  gt as SceneRenderer,
  S as TurboMediaPlayer,
  xt as autoInit,
  qt as getPlayer,
  bt as injectPlayerStyles,
  kt as mount,
  wt as readDatasetOptions
};
