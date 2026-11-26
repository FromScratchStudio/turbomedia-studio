var R = Object.defineProperty;
var D = (n, t, e) => t in n ? R(n, t, { enumerable: !0, configurable: !0, writable: !0, value: e }) : n[t] = e;
var c = (n, t, e) => D(n, typeof t != "symbol" ? t + "" : t, e);
const E = "turbomedia";
const P = ["image", "video", "audio", "html", "embed", "code"], U = [...P, "text"], I = ["x", "y", "width", "height", "rotation", "scale", "opacity", "volume", "pan"], z = ["linear", "ease-in", "ease-out", "ease-in-out", "hold"], G = ["fill", "contain", "cover"], V = ["left", "center", "right"], B = ["none", "lowpass", "highpass"];
function H(n, t) {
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
function Y(n, t, e) {
  if (!n || n.length === 0) return e;
  const s = n[0], i = n[n.length - 1];
  if (t <= s.t) return s.v;
  if (t >= i.t) return i.v;
  let o = 0, r = n.length - 1;
  for (; r - o > 1; ) {
    const u = o + r >> 1;
    n[u].t <= t ? o = u : r = u;
  }
  const a = n[o], d = n[r], h = d.t - a.t, l = h <= 0 ? 1 : (t - a.t) / h;
  return a.v + (d.v - a.v) * H(a.ease, l);
}
function W(n, t) {
  return n.visible && t >= n.start && t < n.end;
}
function K(n, t, e) {
  return Y(n.tracks[t], e, n.props[t]);
}
function Q(n, t) {
  const e = { active: W(n, t) };
  for (const s of I) e[s] = K(n, s, t);
  return e;
}
function J(n) {
  return { x: 0, y: 0, width: n.width, height: n.height, rotation: 0, scale: 1, opacity: 1, volume: 1, pan: 0 };
}
const m = {
  eq: { low: 0, mid: 0, high: 0 },
  filter: { type: "none", frequency: 1e3, resonance: 1 },
  compressor: { enabled: !1, threshold: -24, ratio: 4, attack: 0.02, release: 0.25 },
  reverb: { mix: 0, decay: 1.5 }
};
function X(n) {
  var t;
  return (t = n.audioEffects) != null ? t : m;
}
const b = {
  text: "Texte",
  fontFamily: "system-ui, sans-serif",
  fontSize: 64,
  color: "#ffffff",
  background: "transparent",
  align: "center"
};
function Z(n) {
  return /^(https?:)?\/\//i.test(n) || n.startsWith("data:") || n.startsWith("blob:");
}
class y extends Error {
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
      throw new y(e, "objet attendu");
    return new g(t, e);
  }
  fail(t, e) {
    throw new y(`${this.path}.${t}`, e);
  }
  string(t, e) {
    const s = this.value[t];
    return s === void 0 && e !== void 0 ? e : (typeof s != "string" && this.fail(t, "chaîne attendue"), s);
  }
  optionalString(t) {
    return this.value[t] === void 0 ? void 0 : this.string(t);
  }
  number(t, e) {
    const s = this.value[t];
    return s === void 0 && e !== void 0 ? e : ((typeof s != "number" || !Number.isFinite(s)) && this.fail(t, "nombre fini attendu"), s);
  }
  optionalNumber(t) {
    return this.value[t] === void 0 ? void 0 : this.number(t);
  }
  boolean(t, e) {
    const s = this.value[t];
    return s === void 0 ? e : (typeof s != "boolean" && this.fail(t, "booléen attendu"), s);
  }
  oneOf(t, e, s) {
    const i = this.string(t, s);
    return e.includes(i) || this.fail(t, `valeur parmi ${e.join(", ")} attendue`), i;
  }
  array(t, e, s) {
    const i = this.value[t];
    return i === void 0 && s !== void 0 ? s : (Array.isArray(i) || this.fail(t, "tableau attendu"), i.map((o, r) => e(o, `${this.path}.${t}[${r}]`)));
  }
  child(t) {
    const e = this.value[t];
    return e === void 0 ? void 0 : g.of(e, `${this.path}.${t}`);
  }
  raw(t) {
    return this.value[t];
  }
}
function tt(n) {
  return {
    width: Math.max(1, n.number("width")),
    height: Math.max(1, n.number("height")),
    background: n.string("background", "#000000")
  };
}
function et(n, t) {
  const e = g.of(n, t);
  return { originalName: e.string("originalName", ""), backup: e.string("backup", ""), replacedAt: e.string("replacedAt", "") };
}
function st(n, t) {
  const e = g.of(n, t), s = {
    id: e.string("id"),
    type: e.oneOf("type", P),
    name: e.string("name", ""),
    src: e.string("src")
  }, i = e.optionalNumber("width"), o = e.optionalNumber("height"), r = e.optionalNumber("duration"), a = e.optionalString("originalName"), d = e.array("history", et, []);
  return i !== void 0 && (s.width = i), o !== void 0 && (s.height = o), r !== void 0 && (s.duration = r), a !== void 0 && (s.originalName = a), d.length > 0 && (s.history = d), s;
}
function it(n, t) {
  const e = g.of(n, t);
  return { t: Math.max(0, e.number("t")), v: e.number("v"), ease: e.oneOf("ease", z, "linear") };
}
function nt(n) {
  const t = {};
  if (!n) return t;
  for (const e of I) {
    if (n.raw(e) === void 0) continue;
    const s = n.array(e, it).sort((i, o) => i.t - o.t);
    s.length > 0 && (t[e] = s);
  }
  return t;
}
function ot(n) {
  return n ? {
    text: n.string("text", b.text),
    fontFamily: n.string("fontFamily", b.fontFamily),
    fontSize: n.number("fontSize", b.fontSize),
    color: n.string("color", b.color),
    background: n.string("background", b.background),
    align: n.oneOf("align", V, b.align)
  } : { ...b };
}
function rt(n) {
  var o, r, a, d, h, l, u, f, p, x, v, $, _;
  if (!n) return;
  const t = n.child("eq"), e = n.child("filter"), s = n.child("compressor"), i = n.child("reverb");
  return {
    eq: {
      low: (o = t == null ? void 0 : t.number("low", m.eq.low)) != null ? o : m.eq.low,
      mid: (r = t == null ? void 0 : t.number("mid", m.eq.mid)) != null ? r : m.eq.mid,
      high: (a = t == null ? void 0 : t.number("high", m.eq.high)) != null ? a : m.eq.high
    },
    filter: {
      type: (d = e == null ? void 0 : e.oneOf("type", B, m.filter.type)) != null ? d : m.filter.type,
      frequency: (h = e == null ? void 0 : e.number("frequency", m.filter.frequency)) != null ? h : m.filter.frequency,
      resonance: (l = e == null ? void 0 : e.number("resonance", m.filter.resonance)) != null ? l : m.filter.resonance
    },
    compressor: {
      enabled: (u = s == null ? void 0 : s.boolean("enabled", m.compressor.enabled)) != null ? u : m.compressor.enabled,
      threshold: (f = s == null ? void 0 : s.number("threshold", m.compressor.threshold)) != null ? f : m.compressor.threshold,
      ratio: (p = s == null ? void 0 : s.number("ratio", m.compressor.ratio)) != null ? p : m.compressor.ratio,
      attack: (x = s == null ? void 0 : s.number("attack", m.compressor.attack)) != null ? x : m.compressor.attack,
      release: (v = s == null ? void 0 : s.number("release", m.compressor.release)) != null ? v : m.compressor.release
    },
    reverb: {
      mix: ($ = i == null ? void 0 : i.number("mix", m.reverb.mix)) != null ? $ : m.reverb.mix,
      decay: (_ = i == null ? void 0 : i.number("decay", m.reverb.decay)) != null ? _ : m.reverb.decay
    }
  };
}
function at(n, t, e, s) {
  var f;
  const i = g.of(n, t), o = i.oneOf("kind", U), r = J(e), a = i.child("props"), d = { ...r };
  for (const p of I) d[p] = (f = a == null ? void 0 : a.number(p, r[p])) != null ? f : r[p];
  const h = Math.max(0, i.number("start", 0)), l = {
    id: i.string("id"),
    name: i.string("name", o),
    kind: o,
    start: h,
    end: Math.max(h + 1, i.number("end")),
    visible: i.boolean("visible", !0),
    locked: i.boolean("locked", !1),
    interactive: i.boolean("interactive", !1),
    muted: i.boolean("muted", !1),
    fit: i.oneOf("fit", G, "fill"),
    mediaOffset: i.number("mediaOffset", 0),
    loop: i.boolean("loop", !1),
    props: d,
    tracks: nt(i.child("tracks"))
  }, u = rt(i.child("audioEffects"));
  if (u && (l.audioEffects = u), o === "text")
    l.text = ot(i.child("text"));
  else {
    const p = i.string("assetId");
    if (!s.has(p)) throw new y(`${t}.assetId`, `asset inconnu « ${p} »`);
    l.assetId = p;
  }
  return l;
}
function ct(n, t) {
  const e = g.of(n, t);
  return { id: e.string("id"), t: Math.max(0, e.number("t")), label: e.string("label", "") };
}
function lt(n, t, e, s) {
  const i = g.of(n, t);
  return {
    id: i.string("id"),
    name: i.string("name", "Séquence"),
    duration: Math.max(1, i.number("duration")),
    background: i.string("background", "transparent"),
    layers: i.array("layers", (o, r) => at(o, r, e, s), []),
    markers: i.array("markers", ct, []).sort((o, r) => o.t - r.t)
  };
}
function T(n) {
  const t = g.of(n, "$");
  if (t.string("format") !== E) throw new y("$.format", `« ${E} » attendu`);
  const e = t.number("version");
  if (e > 1)
    throw new y("$.version", `version ${e} plus récente que ce logiciel (1)`);
  const s = t.child("stage");
  if (!s) throw new y("$.stage", "champ obligatoire");
  const i = tt(s), o = t.array("assets", st, []), r = new Set(o.map((h) => h.id)), a = t.array("sequences", (h, l) => lt(h, l, i, r));
  if (a.length === 0) throw new y("$.sequences", "au moins une séquence attendue");
  const d = (/* @__PURE__ */ new Date()).toISOString();
  return {
    format: E,
    version: 1,
    id: t.string("id"),
    title: t.string("title", "Sans titre"),
    createdAt: t.string("createdAt", d),
    updatedAt: t.string("updatedAt", d),
    stage: i,
    assets: o,
    sequences: a
  };
}
function dt(n, t) {
  return t ? n.assets.find((e) => e.id === t) : void 0;
}
function ht(n) {
  const t = n.markers.map((e) => e.t).filter((e) => e > 0 && e < n.duration);
  return t.push(n.duration), [...new Set(t)].sort((e, s) => e - s);
}
const L = (n) => Math.min(1, Math.max(0, n)), ut = (n) => Math.min(1, Math.max(-1, n));
class mt {
  constructor(t, e) {
    c(this, "source");
    c(this, "low");
    c(this, "mid");
    c(this, "high");
    c(this, "filter");
    c(this, "compressor");
    c(this, "dryGain");
    c(this, "wetGain");
    c(this, "convolver");
    c(this, "pan");
    c(this, "gain");
    c(this, "reverbDecay", -1);
    c(this, "lastVolume", 1);
    this.context = t, this.source = t.createMediaElementSource(e), this.low = t.createBiquadFilter(), this.low.type = "lowshelf", this.low.frequency.value = 320, this.mid = t.createBiquadFilter(), this.mid.type = "peaking", this.mid.frequency.value = 1e3, this.mid.Q.value = 0.8, this.high = t.createBiquadFilter(), this.high.type = "highshelf", this.high.frequency.value = 3200, this.filter = t.createBiquadFilter(), this.compressor = t.createDynamicsCompressor(), this.dryGain = t.createGain(), this.wetGain = t.createGain(), this.wetGain.gain.value = 0, this.convolver = t.createConvolver(), this.pan = t.createStereoPanner(), this.gain = t.createGain(), this.source.connect(this.low), this.low.connect(this.mid), this.mid.connect(this.high), this.high.connect(this.filter), this.filter.connect(this.compressor), this.compressor.connect(this.dryGain), this.compressor.connect(this.convolver), this.convolver.connect(this.wetGain), this.dryGain.connect(this.pan), this.wetGain.connect(this.pan), this.pan.connect(this.gain), this.gain.connect(t.destination);
  }
  /** Applique les réglages courants (effets, volume/pan animés, mixeur). Sans effet audible si rien n'a changé. */
  update(t, e, s, i) {
    this.low.gain.value = t.eq.low, this.mid.gain.value = t.eq.mid, this.high.gain.value = t.eq.high, t.filter.type === "none" ? (this.filter.type = "allpass", this.filter.frequency.value = 2e4, this.filter.Q.value = 0) : (this.filter.type = t.filter.type, this.filter.frequency.value = t.filter.frequency, this.filter.Q.value = t.filter.resonance), t.compressor.enabled ? (this.compressor.threshold.value = t.compressor.threshold, this.compressor.ratio.value = t.compressor.ratio, this.compressor.attack.value = t.compressor.attack, this.compressor.release.value = t.compressor.release) : (this.compressor.threshold.value = 0, this.compressor.ratio.value = 1, this.compressor.attack.value = 3e-3, this.compressor.release.value = 0.25);
    const o = L(t.reverb.mix);
    this.dryGain.gain.value = 1 - o, this.wetGain.gain.value = o, o > 0 && this.reverbDecay !== t.reverb.decay && (this.convolver.buffer = pt(this.context, t.reverb.decay), this.reverbDecay = t.reverb.decay), this.pan.pan.value = ut(s), this.lastVolume = L(e), this.gain.gain.value = i ? 0 : this.lastVolume;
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
function pt(n, t) {
  const e = Math.min(8, Math.max(0.1, t)), s = Math.max(1, Math.floor(n.sampleRate * e)), i = n.createBuffer(2, s, n.sampleRate);
  for (let o = 0; o < i.numberOfChannels; o++) {
    const r = i.getChannelData(o);
    for (let a = 0; a < s; a++) r[a] = (Math.random() * 2 - 1) * (1 - a / s) ** 2.5;
  }
  return i;
}
const ft = 0.3, gt = 0.04, O = (n) => Math.min(1, Math.max(0, n));
function bt() {
  var n;
  return (n = window.AudioContext) != null ? n : window.webkitAudioContext;
}
function yt(n) {
  const t = n.indexOf(",");
  if (t < 0) return "";
  try {
    return decodeURIComponent(n.slice(t + 1));
  } catch {
    return "";
  }
}
function vt(n) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
iframe, embed, object, video { display: block; width: 100% !important; height: 100% !important; border: 0; }
</style></head><body>${n}</body></html>`;
}
class wt {
  constructor(t, e) {
    c(this, "stage");
    c(this, "nodes", /* @__PURE__ */ new Map());
    c(this, "audioChains", /* @__PURE__ */ new Map());
    c(this, "audioContext", null);
    c(this, "muted", !1);
    this.options = e, this.stage = t.ownerDocument.createElement("div"), this.stage.className = "tm-stage", t.appendChild(this.stage);
  }
  /** Synchronise les éléments DOM avec les calques (création, mise à jour, suppression). */
  setScene(t, e) {
    const s = e.background && e.background !== "transparent" ? e.background : t.stage.background;
    Object.assign(this.stage.style, {
      width: `${t.stage.width}px`,
      height: `${t.stage.height}px`,
      background: s
    });
    const i = /* @__PURE__ */ new Set();
    e.layers.forEach((o, r) => {
      var u;
      const a = dt(t, o.assetId), d = a ? this.options.resolveUrl(a) : "", h = `${o.kind}|${(u = o.assetId) != null ? u : ""}|${d}`;
      let l = this.nodes.get(o.id);
      l && l.signature !== h && (this.dispose(l), l = void 0), l || (l = this.createNode(o, d, h), this.stage.appendChild(l.el), this.nodes.set(o.id, l)), l.layer = o, this.configure(l, r), i.add(o.id);
    });
    for (const [o, r] of this.nodes)
      i.has(o) || (this.dispose(r), this.nodes.delete(o));
  }
  render(t, e) {
    var s;
    e && ((s = this.audioContext) == null ? void 0 : s.state) === "suspended" && this.audioContext.resume().catch(() => {
    });
    for (const i of this.nodes.values()) {
      const o = Q(i.layer, t), { style: r } = i.el;
      if (!o.active) {
        r.display = "none", i.media && !i.media.paused && i.media.pause();
        continue;
      }
      r.display = "", r.width = `${o.width}px`, r.height = `${o.height}px`, r.opacity = String(O(o.opacity)), r.transform = `translate(${o.x}px, ${o.y}px) rotate(${o.rotation}deg) scale(${o.scale})`, i.media && this.syncMedia(i, t, e, o);
    }
  }
  /** Coupe le son de toutes les pistes (indépendamment du mixeur par calque). */
  setMuted(t) {
    this.muted = t;
    for (const e of this.nodes.values()) {
      if (!e.media) continue;
      const s = t || e.layer.muted, i = this.audioChains.get(e.layer.id);
      i ? i.setMuted(s) : e.media.muted = s;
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
  createNode(t, e, s) {
    const i = this.stage.ownerDocument;
    let o, r = null;
    switch (t.kind) {
      case "image": {
        const a = i.createElement("img");
        a.alt = "", a.draggable = !1, a.decoding = "async", a.src = e, o = a;
        break;
      }
      case "video":
      case "audio": {
        r = i.createElement(t.kind), r.src = e, r.preload = "auto", r instanceof HTMLVideoElement && (r.playsInline = !0), o = r, this.attachAudioChain(t.id, r);
        break;
      }
      case "html":
      case "embed": {
        const a = i.createElement("iframe");
        a.src = e, a.allow = "autoplay; fullscreen; encrypted-media; picture-in-picture", a.referrerPolicy = "strict-origin-when-cross-origin", a.setAttribute("frameborder", "0"), o = a;
        break;
      }
      case "code": {
        const a = i.createElement("iframe");
        a.srcdoc = vt(yt(e)), a.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share", a.referrerPolicy = "strict-origin-when-cross-origin", a.setAttribute("frameborder", "0"), o = a;
        break;
      }
      case "text":
        o = i.createElement("div");
        break;
    }
    return o.classList.add("tm-layer", `tm-layer--${t.kind}`), o.dataset.layerId = t.id, { signature: s, el: o, media: r, layer: t };
  }
  configure(t, e) {
    const { el: s, layer: i } = t;
    s.style.zIndex = String(e + 1);
    const o = this.options.mode === "player" && i.interactive;
    if (s.classList.toggle("tm-layer--interactive", o), s.style.pointerEvents = o ? "auto" : "none", (i.kind === "image" || i.kind === "video") && (s.style.objectFit = i.fit), t.media && (t.media.loop = !1, this.audioChains.has(i.id) || (t.media.muted = this.muted || i.muted), t.media instanceof HTMLVideoElement && (t.media.controls = o)), i.kind === "text" && i.text) {
      const { text: r, fontFamily: a, fontSize: d, color: h, background: l, align: u } = i.text;
      s.textContent !== r && (s.textContent = r), Object.assign(s.style, {
        fontFamily: a,
        fontSize: `${d}px`,
        color: h,
        background: l,
        textAlign: u,
        justifyContent: u === "left" ? "flex-start" : u === "right" ? "flex-end" : "center"
      });
    }
  }
  syncMedia(t, e, s, i) {
    const { media: o, layer: r } = t;
    if (!o) return;
    let a = Math.max(0, (e - r.start + r.mediaOffset) / 1e3);
    const d = o.duration, h = Number.isFinite(d) && d > 0;
    h && (a = r.loop ? a % d : Math.min(a, d));
    const l = this.audioChains.get(r.id), u = this.muted || r.muted;
    l ? l.update(X(r), i.volume, i.pan, u) : (o.volume = O(i.volume), o.muted = u);
    const f = Math.abs(o.currentTime - a);
    try {
      if (s) {
        f > ft && (o.currentTime = a);
        const p = h && !r.loop && a >= d - 0.05;
        o.paused && !p && o.play().catch(() => {
        });
      } else
        o.paused || o.pause(), f > gt && (o.currentTime = a);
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
        const s = bt();
        if (!s) return;
        this.audioContext = new s();
      }
      this.audioChains.set(t, new mt(this.audioContext, e));
    } catch {
    }
  }
}
const j = "turbomedia-player-styles", xt = `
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
function St(n = document) {
  if (n.getElementById(j)) return;
  const t = n.createElement("style");
  t.id = j, t.textContent = xt, n.head.appendChild(t);
}
const N = "turbomedia-catalog-styles", qt = `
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
function Et(n = document) {
  if (n.getElementById(N)) return;
  const t = n.createElement("style");
  t.id = N, t.textContent = qt, n.head.appendChild(t);
}
const w = 1;
class q {
  constructor(t, e, s = {}) {
    c(this, "root");
    c(this, "viewport");
    c(this, "renderer");
    c(this, "options");
    c(this, "listeners", /* @__PURE__ */ new Map());
    c(this, "cleanups", []);
    c(this, "controls", null);
    c(this, "seqIndex", 0);
    c(this, "time", 0);
    c(this, "playing", !1);
    c(this, "started", !1);
    c(this, "stops", []);
    c(this, "rafId", 0);
    c(this, "lastFrame", 0);
    c(this, "tick", (t) => {
      if (!this.playing) return;
      const e = Math.min(Math.max(0, t - this.lastFrame), 100);
      this.lastFrame = t;
      const s = this.nextStop(this.time), i = this.time + e;
      if (s !== void 0 && i >= s) {
        if (this.landOnStop(s), !this.playing) return;
      } else
        this.time = i, this.draw(), this.emit("timeupdate");
      this.rafId = requestAnimationFrame(this.tick);
    });
    var a, d, h, l, u, f, p, x;
    this.project = e;
    const i = t.ownerDocument;
    St(i), this.options = {
      mode: (a = s.mode) != null ? a : "step",
      controls: (d = s.controls) != null ? d : !0,
      startOverlay: (h = s.startOverlay) != null ? h : !0,
      keyboard: (l = s.keyboard) != null ? l : !0,
      clickToAdvance: (u = s.clickToAdvance) != null ? u : !0,
      loop: (f = s.loop) != null ? f : !1
    };
    const o = (p = s.baseUrl) != null ? p : i.baseURI, r = (x = s.resolveUrl) != null ? x : ((v) => Z(v.src) ? v.src : new URL(v.src, o).href);
    this.root = i.createElement("div"), this.root.className = "tm-player", this.root.tabIndex = 0, this.root.style.aspectRatio = `${e.stage.width} / ${e.stage.height}`, this.root.setAttribute("role", "region"), this.root.setAttribute("aria-label", e.title), this.viewport = i.createElement("div"), this.viewport.className = "tm-viewport", this.root.appendChild(this.viewport), this.renderer = new wt(this.viewport, { mode: "player", resolveUrl: r }), this.options.controls && this.buildControls(), t.appendChild(this.root), this.bindEvents(), this.goToSequence(this.resolveSequenceIndex(s.sequence), 0), this.options.startOverlay ? this.buildStartOverlay() : this.start();
  }
  /** Charge un projet depuis une URL de JSON, un objet déjà parsé ou un JSON brut, puis monte le player. */
  static async load(t, e, s = {}) {
    if (typeof e == "string") {
      const i = new URL(e, document.baseURI).href, o = await fetch(i);
      if (!o.ok) throw new Error(`TurboMedia : impossible de charger ${i} (${o.status})`);
      return new q(t, T(await o.json()), { baseUrl: i, ...s });
    }
    return new q(t, T(e), s);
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
    var i;
    const s = (i = this.listeners.get(t)) != null ? i : /* @__PURE__ */ new Set();
    return s.add(e), this.listeners.set(t, s), () => s.delete(e);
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
    const s = Math.min(this.project.sequences.length - 1, Math.max(0, t));
    this.seqIndex = s, this.stops = this.options.mode === "continuous" ? [this.sequence.duration] : ht(this.sequence), this.renderer.setScene(this.project, this.sequence), this.layout(), this.seek(e), this.emit("sequencechange");
  }
  setMuted(t) {
    this.renderer.setMuted(t);
  }
  toggleFullscreen() {
    var e, s;
    const t = this.root.ownerDocument;
    t.fullscreenElement ? t.exitFullscreen() : (s = (e = this.root).requestFullscreen) == null || s.call(e).catch(() => {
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
      const e = this.project.sequences.findIndex((i) => i.id === t);
      if (e >= 0) return e;
      const s = Number(t);
      if (Number.isInteger(s)) return s;
    }
    return 0;
  }
  emit(t) {
    const e = this.listeners.get(t);
    if (!e || e.size === 0) return;
    const s = this.state;
    for (const i of e) i(s);
  }
  // ─── Mise en page & interface ──────────────────────────────────────────────
  layout() {
    const { width: t, height: e } = this.project.stage, s = this.root.getBoundingClientRect();
    if (s.width === 0 || s.height === 0) return;
    const i = Math.min(s.width / t, s.height / e), o = (s.width - t * i) / 2, r = (s.height - e * i) / 2;
    this.viewport.style.transform = `translate(${o}px, ${r}px) scale(${i})`;
  }
  bindEvents() {
    const t = this.root.ownerDocument.defaultView;
    if (t && "ResizeObserver" in t) {
      const s = new t.ResizeObserver(() => this.layout());
      s.observe(this.root), this.cleanups.push(() => s.disconnect());
    }
    const e = (s) => {
      const i = s.target;
      !this.options.clickToAdvance || i.closest(".tm-controls, .tm-start, .tm-layer--interactive") || this.next();
    };
    if (this.root.addEventListener("click", e), this.cleanups.push(() => this.root.removeEventListener("click", e)), this.options.keyboard) {
      const s = (i) => {
        const o = ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"], r = ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"];
        if (o.includes(i.key)) this.next();
        else if (r.includes(i.key)) this.prev();
        else if (i.key === "f" || i.key === "F") this.toggleFullscreen();
        else return;
        i.preventDefault();
      };
      this.root.addEventListener("keydown", s), this.cleanups.push(() => this.root.removeEventListener("keydown", s));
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
    const s = (a, d, h) => {
      const l = t.createElement("button");
      return l.type = "button", l.textContent = a, l.title = d, l.setAttribute("aria-label", d), l.addEventListener("click", () => {
        this.dismissStartOverlay(), h();
      }), e.appendChild(l), l;
    };
    s("⏮", "Précédent", () => this.prev());
    const i = s("▶", "Lecture / pause", () => this.toggle());
    s("⏭", "Suivant", () => this.next());
    const o = t.createElement("span");
    o.className = "tm-counter", e.appendChild(o), s("⛶", "Plein écran", () => this.toggleFullscreen());
    const r = t.createElement("div");
    r.className = "tm-progress", this.root.append(e, r), this.controls = { bar: e, play: i, counter: o, progress: r };
  }
  updateControls() {
    if (!this.controls) return;
    const { step: t, stepCount: e, sequenceIndex: s, sequenceCount: i, time: o, duration: r } = this.state;
    this.controls.play.textContent = this.playing ? "⏸" : "▶";
    const a = i > 1 ? ` · séquence ${s + 1}/${i}` : "";
    this.controls.counter.textContent = `${t}/${e}${a}`, this.controls.progress.style.width = `${o / r * 100}%`;
  }
}
class M {
  constructor(t, e) {
    c(this, "root");
    c(this, "sidebar");
    c(this, "title");
    c(this, "tabs");
    c(this, "host");
    c(this, "status");
    c(this, "listeners", /* @__PURE__ */ new Map());
    c(this, "player", null);
    c(this, "manifest", null);
    c(this, "projectData", null);
    c(this, "currentProjectId", null);
    /** URL résolue du catalogue lui-même : base de résolution des chemins relatifs de `project.path`. */
    c(this, "catalogUrl", null);
    c(this, "destroyed", !1);
    this.options = e;
    const s = t.ownerDocument;
    Et(s), this.root = s.createElement("div"), this.root.className = "tm-catalog", this.sidebar = s.createElement("div"), this.sidebar.className = "tm-catalog__sidebar";
    const i = s.createElement("div");
    i.className = "tm-catalog__main", this.title = s.createElement("h3"), this.tabs = s.createElement("div"), this.tabs.className = "tm-catalog__tabs", this.host = s.createElement("div"), this.host.className = "tm-catalog__host", this.status = s.createElement("p"), this.status.className = "tm-catalog__status", i.append(this.title, this.tabs, this.host, this.status), this.root.append(this.sidebar, i), t.innerHTML = "", t.appendChild(this.root), this.setStatus("Chargement du catalogue…");
  }
  /** Charge le catalogue (URL de `catalog.json`) puis monte le widget dans `container`. */
  static async load(t, e, s = {}) {
    const i = typeof t == "string" ? document.querySelector(t) : t;
    if (!i) throw new Error(`TurboMedia.catalog : conteneur introuvable (${String(t)})`);
    const o = new M(i, s);
    return await o.loadManifest(e), o;
  }
  on(t, e) {
    var i;
    const s = (i = this.listeners.get(t)) != null ? i : /* @__PURE__ */ new Set();
    return s.add(e), this.listeners.set(t, s), () => s.delete(e);
  }
  /** Sélectionne un projet du catalogue par id ou par index. */
  async select(t) {
    var i, o;
    const e = (o = (i = this.manifest) == null ? void 0 : i.projects) != null ? o : [], s = typeof t == "number" ? e[t] : e.find((r) => r.id === t);
    if (!s) throw new Error(`TurboMedia.catalog : projet introuvable (${String(t)})`);
    await this.openProject(s);
  }
  /** Le lecteur actuellement monté (ou `undefined` avant toute sélection / après destruction). */
  get currentPlayer() {
    var t;
    return (t = this.player) != null ? t : void 0;
  }
  destroy() {
    var t;
    this.destroyed || (this.destroyed = !0, (t = this.player) == null || t.destroy(), this.player = null, this.listeners.clear(), this.root.remove());
  }
  // ─── Chargement ────────────────────────────────────────────────────────────
  async loadManifest(t) {
    var e;
    try {
      const s = new URL(t, document.baseURI).href;
      this.catalogUrl = s;
      const i = await fetch(s);
      if (!i.ok) throw new Error(`TurboMedia.catalog : impossible de charger ${s} (${i.status})`);
      this.manifest = await i.json(), this.renderProjectList(), this.emit("catalogload", this.manifest), this.setStatus(this.manifest.projects.length > 0 ? "Choisissez un projet." : "Catalogue vide.");
      const o = (e = this.options.select) != null ? e : 0;
      this.manifest.projects.length > 0 && await this.select(o);
    } catch (s) {
      this.fail(s);
    }
  }
  /**
   * Un seul `fetch` par projet, réutilisé à la fois pour construire les onglets de séquence
   * (métadonnées) et pour monter le lecteur (contenu) — rien n'est chargé avant la sélection.
   */
  async openProject(t) {
    var e, s, i;
    if (this.currentProjectId !== t.id) {
      this.currentProjectId = t.id, this.markActiveProject(t.id), this.title.textContent = t.title, this.tabs.innerHTML = "", this.setStatus(`Chargement de « ${t.title} »…`);
      try {
        const o = new URL(t.path, (e = this.catalogUrl) != null ? e : document.baseURI).href, r = await fetch(o);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const a = await r.json();
        this.projectData = a, (s = this.player) == null || s.destroy(), this.player = await q.load(this.host, a, {
          // Les chemins d'assets relatifs du projet se résolvent depuis son propre dossier,
          // pas depuis celui de la page qui embarque le catalogue.
          ...this.options,
          baseUrl: o
        }), this.renderSequenceTabs((i = a.sequences) != null ? i : []), this.bindPlayerStatus(t), this.emit("projectchange", { project: t, player: this.player });
      } catch (o) {
        this.currentProjectId = null, this.fail(o);
      }
    }
  }
  // ─── Rendu ──────────────────────────────────────────────────────────────────
  renderProjectList() {
    var t, e;
    this.sidebar.innerHTML = "";
    for (const s of (e = (t = this.manifest) == null ? void 0 : t.projects) != null ? e : []) {
      const i = document.createElement("button");
      i.type = "button", i.className = "tm-catalog__item", i.dataset.projectId = s.id;
      const o = document.createElement("strong");
      if (o.textContent = s.title, i.appendChild(o), s.description) {
        const r = document.createElement("small");
        r.textContent = s.description, i.appendChild(r);
      }
      i.addEventListener("click", () => void this.select(s.id).catch((r) => this.fail(r))), this.sidebar.appendChild(i);
    }
  }
  markActiveProject(t) {
    for (const e of this.sidebar.querySelectorAll(".tm-catalog__item"))
      e.classList.toggle("tm-catalog__item--active", e.dataset.projectId === t);
  }
  renderSequenceTabs(t) {
    this.tabs.innerHTML = "", t.forEach((e, s) => {
      const i = document.createElement("button");
      i.type = "button", i.dataset.index = String(s), i.textContent = e.name || `Séquence ${s + 1}`, i.addEventListener("click", () => {
        var o;
        return (o = this.player) == null ? void 0 : o.goToSequence(s);
      }), this.tabs.appendChild(i);
    }), this.markActiveSequence(0);
  }
  markActiveSequence(t) {
    for (const e of this.tabs.querySelectorAll("button"))
      e.classList.toggle("tm-catalog__tab--active", Number(e.dataset.index) === t);
  }
  bindPlayerStatus(t) {
    const e = this.player;
    if (!e) return;
    const s = (i) => {
      var r, a, d;
      this.markActiveSequence(i.sequenceIndex);
      const o = (d = (a = (r = this.projectData) == null ? void 0 : r.sequences[i.sequenceIndex]) == null ? void 0 : a.name) != null ? d : `#${i.sequenceIndex + 1}`;
      this.setStatus(
        `« ${t.title} » — séquence « ${o} » (${i.sequenceIndex + 1}/${i.sequenceCount}) · étape ${i.step}/${i.stepCount} · ${i.playing ? "lecture" : "pause"}`
      );
    };
    for (const i of ["play", "pause", "step", "sequencechange", "end"]) e.on(i, s);
    s(e.state);
  }
  setStatus(t) {
    this.status.textContent = t;
  }
  fail(t) {
    const e = t instanceof Error ? t : new Error(String(t));
    this.setStatus(`Erreur : ${e.message}`), this.emit("error", e);
  }
  emit(t, e) {
    const s = this.listeners.get(t);
    if (!(!s || s.size === 0))
      for (const i of s) i(e);
  }
}
function Ct(n, t, e = {}) {
  return M.load(n, t, e);
}
const S = "data-turbomedia-ready", C = /* @__PURE__ */ new WeakMap(), k = /* @__PURE__ */ new WeakMap();
function $t(n) {
  const t = typeof n == "string" ? document.querySelector(n) : n;
  return t ? k.get(t) : void 0;
}
function _t(n) {
  const t = typeof n == "string" ? document.querySelector(n) : n;
  return t ? C.get(t) : void 0;
}
async function A(n, t, e) {
  var i;
  (i = C.get(n)) == null || i.destroy();
  const s = await q.load(n, t, e);
  return C.set(n, s), s;
}
function Tt(n, t, e = {}) {
  const s = typeof n == "string" ? document.querySelector(n) : n;
  return s ? A(s, t, e) : Promise.reject(new Error(`TurboMedia : conteneur introuvable (${String(n)})`));
}
const kt = (n) => n === void 0 ? void 0 : n !== "false" && n !== "0";
function F(n) {
  const { dataset: t } = n, e = {};
  (t.mode === "step" || t.mode === "continuous") && (e.mode = t.mode), t.sequence && (e.sequence = t.sequence), t.baseUrl && (e.baseUrl = t.baseUrl);
  const s = { controls: "controls", startOverlay: "startOverlay", keyboard: "keyboard", loop: "loop", clickToAdvance: "clickToAdvance" };
  for (const [i, o] of Object.entries(s)) {
    const r = kt(t[o]);
    r !== void 0 && (e[i] = r);
  }
  return e;
}
async function At(n, t, e) {
  var i;
  (i = k.get(n)) == null || i.destroy();
  const s = await Ct(n, t, e);
  return k.set(n, s), s;
}
function It(n = document) {
  const t = n.querySelectorAll(`[data-turbomedia]:not([${S}]), [data-turbomedia-json]:not([${S}])`), e = Array.from(t, async (o) => {
    var d;
    o.setAttribute(S, "");
    const r = F(o), a = o.dataset.turbomediaJson;
    try {
      if (a) {
        const h = document.querySelector(a);
        if (!(h != null && h.textContent)) throw new Error(`TurboMedia : données introuvables (${a})`);
        return await A(o, JSON.parse(h.textContent), r);
      }
      return await A(o, (d = o.dataset.turbomedia) != null ? d : "", r);
    } catch (h) {
      throw o.textContent = h instanceof Error ? h.message : String(h), h;
    }
  }), s = n.querySelectorAll(`[data-turbomedia-catalog]:not([${S}])`), i = Array.from(s, async (o) => {
    var l;
    o.setAttribute(S, "");
    const { sequence: r, baseUrl: a, ...d } = F(o), h = o.dataset.select;
    h && (d.select = h);
    try {
      return await At(o, (l = o.dataset.turbomediaCatalog) != null ? l : "", d);
    } catch (u) {
      throw o.textContent = u instanceof Error ? u.message : String(u), u;
    }
  });
  return Promise.all([...e, ...i]);
}
if (typeof document != "undefined") {
  const n = () => void It().catch((t) => console.error(t));
  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", n, { once: !0 }) : n();
}
export {
  qt as CATALOG_CSS,
  xt as PLAYER_CSS,
  wt as SceneRenderer,
  M as TurboMediaCatalog,
  q as TurboMediaPlayer,
  It as autoInit,
  Ct as catalog,
  $t as getCatalog,
  _t as getPlayer,
  Et as injectCatalogStyles,
  St as injectPlayerStyles,
  Tt as mount,
  F as readDatasetOptions
};
