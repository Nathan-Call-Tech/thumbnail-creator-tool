// The document model. Pure functions only: no DOM, so it runs under node --test.
//
// Projects, templates and styles are all JSON with the same envelope.
//   project  (.thumbproj)  everything needed to reopen the work, images included
//   template (.thumbtpl)   layers + recommended style + artwork, without the
//                          profile photo or the wording of one thumbnail
//   style    (.thumbstyle) colours, fonts and photo treatment only

export const FORMAT = 'thumbnail-creator-tool';
export const VERSION = 1;
export const WIDTH = 1280;
export const HEIGHT = 720;
export const SLOTS = ['profile', 'background', 'logo'];
export const FIELDS = ['title', 'subtitle', 'speaker', 'date'];
export const PALETTE_KEYS = ['background', 'surface', 'primary', 'accent', 'text', 'onAccent'];
const LAYER_TYPES = ['shape', 'image', 'text'];
/** Which corners a radius applies to. One corner makes a tab that sits flush in a corner of the frame. */
export const CORNERS = ['all', 'top-left', 'top-right', 'bottom-right', 'bottom-left'];

export const DEFAULT_STYLE = {
  name: 'Navy & White',
  palette: {
    background: '#0a1530', surface: '#15244a', primary: '#2c4f8f',
    accent: '#8fb4f5', text: '#ffffff', onAccent: '#0a1530',
  },
  fonts: { heading: 'Karla', headingWeight: 700, body: 'Karla', bodyWeight: 700 },
  photo: { brightness: 1, contrast: 1, saturate: 1 },
};

export const DEFAULT_FRAMING = { zoom: 1, x: 0, y: 0, flip: false };

export const clone = (v) => structuredClone(v);
/** Copies a document but shares its (immutable, often large) image data. */
export const cloneDoc = ({ assets, ...rest }) => ({ ...clone(rest), assets: { ...assets } });
let counter = 0;
export const newId = (prefix = 'l') => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;

export function createProject(template, name = 'Untitled') {
  const doc = {
    format: FORMAT, version: VERSION, kind: 'project', name,
    template: '', style: clone(DEFAULT_STYLE), customStyle: false,
    fields: { title: '', subtitle: '', speaker: '', date: '' },
    slots: { profile: null, background: null, logo: null },
    framing: {}, layers: [], assets: {},
  };
  return template ? applyTemplate(doc, template) : doc;
}

/** Swap the layout while keeping the wording, pictures and any style the user chose. */
export function applyTemplate(doc, template) {
  const next = cloneDoc(doc);
  const tpl = cloneDoc(template);
  next.template = tpl.name;
  next.layers = tpl.layers.map((l) => ({ ...l, id: newId() }));
  if (!next.customStyle) next.style = tpl.style;
  // Templates may bring artwork. Re-key it so ids never collide with the project's.
  const map = {};
  for (const [id, asset] of Object.entries(tpl.assets)) {
    map[id] = newId('a');
    next.assets[map[id]] = asset;
  }
  for (const layer of next.layers) if (layer.asset) layer.asset = map[layer.asset] ?? null;
  for (const slot of SLOTS) {
    if (!next.slots[slot] && tpl.slots[slot]) {
      next.slots[slot] = map[tpl.slots[slot]] ?? null;
      if (tpl.framing[slot]) next.framing[slot] = tpl.framing[slot];
    }
  }
  return pruneAssets(next);
}

export function toTemplate(doc, name) {
  const tpl = cloneDoc(doc);
  tpl.kind = 'template';
  tpl.name = name;
  tpl.fields = { title: '', subtitle: '', speaker: '', date: '' };
  tpl.slots.profile = null;
  delete tpl.framing.profile;
  delete tpl.template;
  delete tpl.customStyle;
  return pruneAssets(tpl);
}

export function toStyleFile(style, name) {
  return { format: FORMAT, version: VERSION, kind: 'style', ...clone(style), name };
}

export function pruneAssets(doc) {
  const used = new Set([...Object.values(doc.slots), ...doc.layers.map((l) => l.asset)]);
  for (const id of Object.keys(doc.assets)) if (!used.has(id)) delete doc.assets[id];
  return doc;
}

export const slotAsset = (doc, layer) =>
  doc.assets[layer.slot ? doc.slots[layer.slot] : layer.asset] ?? null;

export const layerText = (doc, layer) => {
  const raw = layer.field ? doc.fields[layer.field] ?? '' : layer.text ?? '';
  return layer.upper ? raw.toLocaleUpperCase() : raw;
};

/** "@accent" -> the palette colour; anything else is already a colour. */
export function resolveColor(value, style) {
  if (typeof value === 'string' && value.startsWith('@')) {
    return style.palette[value.slice(1)] ?? '#ff00ff';
  }
  return value;
}

export function resolveFont(layer, style) {
  if (layer.font === '@body') {
    return { family: style.fonts.body, weight: layer.weight ?? style.fonts.bodyWeight };
  }
  if (!layer.font || layer.font === '@heading') {
    return { family: style.fonts.heading, weight: layer.weight ?? style.fonts.headingWeight };
  }
  return { family: layer.font, weight: layer.weight ?? 700 };
}

/** Parses "Walk by *faith*" into runs, with *starred* words marked as accented. */
export function parseRuns(text) {
  const runs = [];
  let accent = false;
  for (const part of text.split('*')) {
    if (part) runs.push({ text: part, accent });
    accent = !accent;
  }
  return runs;
}

/** Greedy wrap. `measure(str)` returns a width. Returns lines of words: {text, accent}. */
export function wrapText(text, maxWidth, measure) {
  const lines = [];
  const paragraphs = [[]];
  let glue = false; // true when the next run continues the previous word, as in *grace*,
  for (const run of parseRuns(text)) {
    run.text.split(/(\n|[^\S\n]+)/).forEach((piece) => {
      if (piece === '') return;
      if (piece === '\n') { paragraphs.push([]); glue = false; return; }
      if (/^\s+$/.test(piece)) { glue = false; return; }
      const words = paragraphs.at(-1);
      const part = { text: piece, accent: run.accent };
      if (glue && words.length) words.at(-1).push(part);
      else words.push([part]);
      glue = true;
    });
  }
  const str = (word) => word.map((p) => p.text).join('');
  for (const words of paragraphs) {
    let line = [];
    for (const word of words) {
      const candidate = [...line, word].map(str).join(' ');
      if (line.length && measure(candidate) > maxWidth) {
        lines.push(line);
        line = [word];
      } else line.push(word);
    }
    lines.push(line);
  }
  return lines;
}

export const lineString = (line) => line.map((w) => w.map((p) => p.text).join('')).join(' ');

/** The largest size, up to `max`, at which the wrapped text fits the box. */
export function fitText({ text, w, h, max, min, lineHeight, measureAt }) {
  const attempt = (size) => {
    const measure = measureAt(size);
    const lines = wrapText(text, w, measure);
    const width = Math.max(0, ...lines.map((l) => measure(lineString(l))));
    return { size, lines, width, fits: width <= w + 0.5 && lines.length * size * lineHeight <= h + 0.5 };
  };
  let lo = Math.min(min, max);
  let hi = max;
  let best = attempt(hi);
  if (best.fits) return best;
  best = attempt(lo);
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const result = attempt(mid);
    if (result.fits) { best = result; lo = mid; } else hi = mid;
  }
  return best;
}

// ---- Reading files ---------------------------------------------------------

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, fallback = '', max = 2000) => (typeof v === 'string' ? v.slice(0, max) : fallback);
const num = (v, fallback, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const HEX = /^#[0-9a-f]{6}$/i;
const COLOR = /^(@[a-zA-Z]+|#[0-9a-f]{6}([0-9a-f]{2})?)$/i;
const color = (v, fallback) => (typeof v === 'string' && COLOR.test(v) ? v : fallback);

function readStyle(raw) {
  const s = isObject(raw) ? raw : {};
  const palette = {};
  for (const key of PALETTE_KEYS) {
    palette[key] = HEX.test(s.palette?.[key]) ? s.palette[key] : DEFAULT_STYLE.palette[key];
  }
  const f = s.fonts ?? {};
  const p = s.photo ?? {};
  return {
    name: str(s.name, 'Custom', 80),
    palette,
    fonts: {
      heading: str(f.heading, DEFAULT_STYLE.fonts.heading, 80),
      headingWeight: num(f.headingWeight, 900, 100, 900),
      body: str(f.body, DEFAULT_STYLE.fonts.body, 80),
      bodyWeight: num(f.bodyWeight, 700, 100, 900),
    },
    photo: {
      brightness: num(p.brightness, 1, 0, 3),
      contrast: num(p.contrast, 1, 0, 3),
      saturate: num(p.saturate, 1, 0, 3),
    },
  };
}

function readPaint(raw, fallback) {
  if (isObject(raw) && Array.isArray(raw.stops)) {
    return {
      type: raw.type === 'radial' ? 'radial' : 'linear',
      angle: num(raw.angle, 0, -360, 360),
      stops: raw.stops.slice(0, 8).filter(isObject).map((s) => ({
        at: num(s.at, 0, 0, 1), color: color(s.color, '#000000'), alpha: num(s.alpha, 1, 0, 1),
      })),
    };
  }
  return raw === null ? null : color(raw, fallback);
}

const readShadow = (s) => (isObject(s) ? {
  color: color(s.color, '#000000'), alpha: num(s.alpha, 0.5, 0, 1),
  blur: num(s.blur, 20, 0, 200), x: num(s.x, 0, -200, 200), y: num(s.y, 6, -200, 200),
} : null);
const readCorners = (v) => (CORNERS.includes(v) ? v : 'all');
const readStroke = (s) => (isObject(s) ? {
  color: color(s.color, '@text'), width: num(s.width, 4, 0, 80),
} : null);

function readLayer(raw) {
  if (!isObject(raw) || !LAYER_TYPES.includes(raw.type)) return null;
  const layer = {
    id: newId(), type: raw.type, name: str(raw.name, raw.type, 80),
    x: num(raw.x, 0, -5000, 5000), y: num(raw.y, 0, -5000, 5000),
    w: num(raw.w, 200, 4, 5000), h: num(raw.h, 100, 4, 5000),
    rotation: num(raw.rotation, 0, -360, 360), opacity: num(raw.opacity, 1, 0, 1),
    hidden: raw.hidden === true, locked: raw.locked === true,
    shadow: readShadow(raw.shadow),
  };
  if (raw.type === 'shape') {
    Object.assign(layer, {
      fill: readPaint(raw.fill, '@primary'), radius: num(raw.radius, 0, 0, 2500), corners: readCorners(raw.corners),
      skew: num(raw.skew, 0, -2000, 2000), stroke: readStroke(raw.stroke),
      blend: raw.blend === 'multiply' || raw.blend === 'screen' ? raw.blend : null,
    });
  } else if (raw.type === 'image') {
    Object.assign(layer, {
      slot: SLOTS.includes(raw.slot) ? raw.slot : null,
      asset: str(raw.asset, '', 80) || null,
      fit: raw.fit === 'contain' ? 'contain' : 'cover',
      anchor: ['top', 'center', 'bottom'].includes(raw.anchor) ? raw.anchor : 'center',
      mask: ['circle', 'rounded'].includes(raw.mask) ? raw.mask : 'none',
      radius: num(raw.radius, 24, 0, 2500), skew: num(raw.skew, 0, -2000, 2000),
      blur: num(raw.blur, 0, 0, 60), grayscale: raw.grayscale === true,
      tint: isObject(raw.tint)
        ? { color: color(raw.tint.color, '@primary'), amount: num(raw.tint.amount, 0.5, 0, 1) } : null,
      outline: readStroke(raw.outline),
      fade: isObject(raw.fade) ? {
        left: num(raw.fade.left, 0, 0, 1), right: num(raw.fade.right, 0, 0, 1),
        top: num(raw.fade.top, 0, 0, 1), bottom: num(raw.fade.bottom, 0, 0, 1),
      } : null,
    });
  } else {
    Object.assign(layer, {
      field: FIELDS.includes(raw.field) ? raw.field : null, text: str(raw.text),
      font: str(raw.font, '@heading', 80), size: num(raw.size, 80, 8, 600),
      minSize: num(raw.minSize, 20, 8, 600), lineHeight: num(raw.lineHeight, 1.05, 0.6, 3),
      tracking: num(raw.tracking, 0, -0.2, 1),
      align: ['left', 'center', 'right'].includes(raw.align) ? raw.align : 'left',
      valign: ['top', 'middle', 'bottom'].includes(raw.valign) ? raw.valign : 'middle',
      upper: raw.upper === true, italic: raw.italic === true,
      color: color(raw.color, '@text'), accentColor: color(raw.accentColor, '@accent'),
      stroke: readStroke(raw.stroke),
      box: isObject(raw.box) ? {
        color: color(raw.box.color, '@accent'), padX: num(raw.box.padX, 20, 0, 200),
        padY: num(raw.box.padY, 10, 0, 200), radius: num(raw.box.radius, 0, 0, 200),
        corners: readCorners(raw.box.corners),
      } : null,
    });
    if (Number.isFinite(raw.weight)) layer.weight = num(raw.weight, 700, 100, 900);
  }
  return layer;
}

/** Turns untrusted JSON into a well-formed document, or throws a message for the user. */
export function readDocument(raw, expected) {
  if (!isObject(raw) || raw.format !== FORMAT) {
    throw new Error('This file was not made by Thumbnail Creator Tool.');
  }
  if (!(raw.version <= VERSION)) {
    throw new Error('This file was made by a newer version of the app. Please update first.');
  }
  if (expected && raw.kind !== expected) {
    throw new Error(`This is a ${str(raw.kind, 'different kind of', 20)} file, not a ${expected}.`);
  }
  if (raw.kind === 'style') return { ...readStyle(raw), kind: 'style' };
  if (raw.kind !== 'project' && raw.kind !== 'template') throw new Error('Unknown file type.');

  const assets = Object.create(null);
  for (const [id, a] of Object.entries(isObject(raw.assets) ? raw.assets : {})) {
    if (isObject(a) && /^data:image\/(png|jpeg|webp);base64,/.test(a.data)) {
      assets[id] = { name: str(a.name, 'image', 200), data: a.data };
    }
  }
  const doc = {
    format: FORMAT, version: VERSION, kind: raw.kind, name: str(raw.name, 'Untitled', 120),
    style: readStyle(raw.style),
    fields: {}, slots: {}, framing: {}, assets: { ...assets },
    layers: (Array.isArray(raw.layers) ? raw.layers : []).slice(0, 200).map(readLayer).filter(Boolean),
  };
  for (const f of FIELDS) doc.fields[f] = str(raw.fields?.[f]);
  for (const s of SLOTS) {
    const id = raw.slots?.[s];
    doc.slots[s] = typeof id === 'string' && doc.assets[id] ? id : null;
    const fr = raw.framing?.[s];
    if (isObject(fr)) {
      doc.framing[s] = {
        zoom: num(fr.zoom, 1, 0.2, 6), x: num(fr.x, 0, -1, 1), y: num(fr.y, 0, -1, 1), flip: fr.flip === true,
      };
    }
  }
  if (raw.kind === 'project') {
    doc.template = str(raw.template, '', 120);
    doc.customStyle = raw.customStyle === true;
  }
  return doc;
}
