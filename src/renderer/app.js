import {
  WIDTH, HEIGHT, SLOTS, FIELDS, PALETTE_KEYS, CORNERS, DEFAULT_FRAMING, clone, cloneDoc, newId, createProject,
  applyTemplate, toTemplate, toStyleFile, pruneAssets, readDocument,
} from './model.js';
import { draw, prepare, render, exportBlob } from './render.js';
import { TEMPLATES } from './builtin/templates.js';
import { STYLES } from './builtin/styles.js';
import { FONTS } from './fonts/fonts.js';

const $ = (selector) => document.querySelector(selector);
const desktop = window.desktop;

let doc = createProject(TEMPLATES[0]);
let selectedId = null;
let tab = 'content';
let library = { template: [], style: [] }; // [{file, value}]
let undoStack = [];
let redoStack = [];
let lastKey = null; // edits sharing a key collapse into one undo step
let savedDoc = doc;

const FIELD_LABELS = {
  title: 'Title', subtitle: 'Series or subtitle', speaker: 'Speaker', date: 'Date or scripture',
};
const SLOT_LABELS = { profile: 'Profile photo', background: 'Background', logo: 'Logo' };
const COLOUR_LABELS = {
  background: 'Background', surface: 'Surface', primary: 'Primary', accent: 'Accent', text: 'Text', onAccent: 'On accent',
};

// ---- Small DOM helpers ------------------------------------------------------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((c) => c !== null));
  return node;
}

let fieldId = 0;
function field(label, input, wide = false) {
  input.id = `f${fieldId++}`;
  return el('div', { className: wide ? 'field wide' : 'field' }, el('label', { htmlFor: input.id }, label), input);
}

let toastTimer;
function toast(message, bad = false) {
  $('#toast').textContent = message;
  $('#toast').className = bad ? 'show bad' : 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').className = ''; }, bad ? 7000 : 3500);
}

function askName(label, value, note) {
  return new Promise((resolve) => {
    const dialog = $('#ask');
    dialog.querySelector('label').textContent = label;
    $('#ask-note').textContent = note;
    $('#ask-note').className = 'note';
    $('#ask-input').value = value;
    dialog.returnValue = '';
    dialog.onclose = () => resolve(dialog.returnValue === 'ok' ? $('#ask-input').value.trim() || null : null);
    dialog.showModal();
    $('#ask-input').select();
  });
}
$('#ask-cancel').onclick = () => $('#ask').close('');

// ---- State, undo and redraw -------------------------------------------------

/** All edits come through here. `key` groups a drag or a burst of typing into one undo step. */
function change(mutate, { key = null, panel = true } = {}) {
  if (!key || key !== lastKey) {
    undoStack.push(doc);
    if (undoStack.length > 100) undoStack.shift();
  }
  lastKey = key;
  redoStack = [];
  const next = cloneDoc(doc);
  doc = mutate(next) ?? next;
  refresh(panel);
}

function travel(from, to) {
  if (!from.length) return;
  to.push(doc);
  doc = from.pop();
  lastKey = null;
  refresh(true);
}

let galleryTimer;
function refresh(panel) {
  if (selectedId && !doc.layers.some((l) => l.id === selectedId)) selectedId = null;
  if (document.activeElement !== $('#name')) $('#name').value = doc.name;
  $('[data-command=undo]').disabled = !undoStack.length;
  $('[data-command=redo]').disabled = !redoStack.length;
  desktop.setState({ name: doc.name, dirty: doc !== savedDoc });
  paintPreview();
  drawSelection();
  if (panel) renderPanel();
  clearTimeout(galleryTimer);
  galleryTimer = setTimeout(renderGallery, 250);
}

let painting = false;
let paintAgain = false;
async function paintPreview() {
  if (painting) { paintAgain = true; return; }
  painting = true;
  do {
    paintAgain = false;
    const current = doc;
    await prepare(current);
    const width = Math.min(WIDTH * 2, Math.round($('#frame').clientWidth * devicePixelRatio)) || WIDTH;
    draw($('#canvas'), current, { width, showEmpty: true });
    await new Promise(requestAnimationFrame);
  } while (paintAgain);
  painting = false;
}

function fitStage() {
  const box = $('#stage').getBoundingClientRect();
  const width = Math.max(320, Math.floor(Math.min(box.width - 40, ((box.height - 80) * WIDTH) / HEIGHT)));
  $('#frame').style.width = `${width}px`;
  $('#frame').style.height = `${Math.round((width * HEIGHT) / WIDTH)}px`;
  paintPreview();
  drawSelection();
}
new ResizeObserver(fitStage).observe($('#stage'));

// ---- Template gallery -------------------------------------------------------

const allTemplates = () => [
  ...TEMPLATES.map((value) => ({ value })), ...library.template,
];

const SAMPLE = { title: 'Your *title* here', subtitle: 'Series name', speaker: 'Speaker name', date: 'John 3:16' };
/** Previews use the current words and photo, falling back to sample text. */
function previewDoc(template) {
  const preview = applyTemplate(doc, template);
  for (const f of FIELDS) preview.fields[f] ||= SAMPLE[f];
  return preview;
}

async function renderGallery() {
  const root = $('#templates');
  const entries = allTemplates();
  if (root.children.length !== entries.length) {
    root.replaceChildren(...entries.map(() => el('div', { className: 'card' })));
  }
  for (const [i, { value, file }] of entries.entries()) {
    const card = root.children[i];
    if (card.dataset.name !== value.name || !card.firstChild) {
      card.dataset.name = value.name;
      card.replaceChildren(el('button', {}, el('canvas'), el('span', {}, value.name)));
      if (file) {
        card.append(el('button', { className: 'remove', title: 'Remove template', ariaLabel: `Remove ${value.name}`, onclick: () => removeEntry('template', file) }, '×'));
      }
    }
    card.firstChild.onclick = () => change((d) => applyTemplate(d, value));
    card.firstChild.classList.toggle('current', doc.template === value.name);
    await render(card.querySelector('canvas'), previewDoc(value), { width: 384, showEmpty: true });
  }
}

async function loadLibrary(kind) {
  const files = await desktop.listLibrary(kind);
  const bad = [];
  library[kind] = files.flatMap(({ file, text }) => {
    try {
      return [{ file, value: readDocument(JSON.parse(text), kind) }];
    } catch {
      bad.push(file);
      return [];
    }
  });
  if (bad.length) toast(`Could not read: ${bad.join(', ')}`, true);
}

async function removeEntry(kind, file) {
  if (!(await desktop.removeFromLibrary(kind, file))) return;
  await loadLibrary(kind);
  refresh(true);
}

// ---- Images -----------------------------------------------------------------

const MAX_SIDE = 2560;
/** Shrinks huge camera files, applies EXIF rotation, and keeps transparency. */
async function importImage(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`"${file.name}" is not a picture this app can read. Use PNG, JPEG or WebP.`);
  }
  const k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * k)), Math.max(1, Math.round(bitmap.height * k)));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.93 });
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return { name: file.name, data };
}

async function setSlot(slot, file) {
  try {
    const asset = await importImage(file);
    change((d) => {
      const id = newId('a');
      d.assets[id] = asset;
      d.slots[slot] = id;
      delete d.framing[slot];
      return pruneAssets(d);
    });
    if (!doc.layers.some((l) => l.slot === slot && !l.hidden)) {
      toast(`This template has no ${SLOT_LABELS[slot].toLowerCase()}. It will appear in templates that do.`);
    }
  } catch (error) { toast(error.message, true); }
}

function pickFile(onFile) {
  const input = $('#file');
  input.value = '';
  input.onchange = () => input.files[0] && onFile(input.files[0]);
  input.click();
}

let dragDepth = 0;
addEventListener('dragenter', () => { dragDepth++; $('#stage').classList.add('drop'); });
addEventListener('dragleave', () => { if (--dragDepth <= 0) $('#stage').classList.remove('drop'); });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('#stage').classList.remove('drop');
  if (e.dataTransfer.files[0]) setSlot('profile', e.dataTransfer.files[0]);
});

// ---- Side panel -------------------------------------------------------------

function renderPanel() {
  for (const button of document.querySelectorAll('[role=tab]')) {
    button.setAttribute('aria-selected', button.dataset.tab === tab);
  }
  const body = $('#panel-body');
  const scroll = body.scrollTop;
  body.replaceChildren(...{ content: contentPanel, style: stylePanel, layers: layersPanel }[tab]());
  body.scrollTop = scroll;
}
for (const button of document.querySelectorAll('[role=tab]')) {
  button.onclick = () => { tab = button.dataset.tab; renderPanel(); };
}

function slider(label, value, min, max, step, key, apply) {
  return field(label, el('input', {
    type: 'range', min, max, step, value,
    oninput: (e) => change((d) => { apply(d, Number(e.target.value)); }, { key, panel: false }),
    onchange: () => { lastKey = null; },
  }));
}

function contentPanel() {
  const parts = [el('h2', {}, 'Pictures')];
  for (const slot of SLOTS) {
    const asset = doc.assets[doc.slots[slot]];
    const thumb = asset ? el('img', { className: 'thumb', src: asset.data, alt: '' }) : el('div', { className: 'thumb' });
    parts.push(el('div', { className: 'slot' }, thumb, el('div', { className: 'grow' },
      el('strong', {}, SLOT_LABELS[slot]),
      el('div', { className: 'row' },
        el('button', { 'data-slot': slot, onclick: () => pickFile((file) => setSlot(slot, file)) }, asset ? 'Replace' : 'Choose…'),
        asset ? el('button', {
          onclick: () => change((d) => { d.slots[slot] = null; delete d.framing[slot]; return pruneAssets(d); }),
        }, 'Remove') : null))));
    if (asset && slot !== 'logo') parts.push(...framingControls(slot));
  }
  parts.push(el('h2', {}, 'Words'));
  for (const name of FIELDS) {
    const used = doc.layers.some((l) => l.field === name && !l.hidden);
    const make = name === 'title' ? 'textarea' : 'input';
    parts.push(field(FIELD_LABELS[name] + (used ? '' : ' (not in this template)'), el(make, {
      value: doc.fields[name], 'data-field': name,
      oninput: (e) => change((d) => { d.fields[name] = e.target.value; }, { key: `field-${name}`, panel: false }),
    }), true));
  }
  parts.push(el('p', { className: 'note' }, 'Put *stars* around words to show them in the accent colour.'));
  return parts;
}

function framingControls(slot) {
  const f = { ...DEFAULT_FRAMING, ...doc.framing[slot] };
  const set = (d, patch) => { d.framing[slot] = { ...DEFAULT_FRAMING, ...d.framing[slot], ...patch }; };
  return [
    slider('Zoom', f.zoom, 0.3, 4, 0.01, `${slot}-zoom`, (d, v) => set(d, { zoom: v })),
    slider('Left / right', f.x, -1, 1, 0.005, `${slot}-x`, (d, v) => set(d, { x: v })),
    slider('Up / down', f.y, -1, 1, 0.005, `${slot}-y`, (d, v) => set(d, { y: v })),
    el('div', { className: 'row' },
      el('button', { onclick: () => change((d) => set(d, { flip: !f.flip })) }, 'Flip'),
      el('button', { onclick: () => change((d) => { delete d.framing[slot]; }) }, 'Reset position')),
    el('h2', {}, ''),
  ];
}

function stylePanel() {
  const setStyle = (mutate, options) => change((d) => { mutate(d.style); d.customStyle = true; }, options);
  const entries = [...STYLES.map((value) => ({ value })), ...library.style];
  const { style } = doc;
  const cards = entries.map(({ value, file }) => el('div', { className: 'card' },
    el('button', {
      className: value.name === style.name ? 'current' : '',
      onclick: () => change((d) => { const { kind, ...rest } = clone(value); d.style = rest; d.customStyle = true; }),
    }, swatches(value.palette), el('span', {}, value.name)),
    file ? el('button', { className: 'remove', title: 'Remove style', ariaLabel: `Remove ${value.name}`, onclick: () => removeEntry('style', file) }, '×') : null));

  const fontSelect = (role) => {
    const known = Object.keys(FONTS);
    const current = style.fonts[role];
    const families = known.includes(current) ? known : [current, ...known];
    return el('select', {
      onchange: (e) => setStyle((s) => {
        s.fonts[role] = e.target.value;
        s.fonts[`${role}Weight`] = nearestWeight(e.target.value, s.fonts[`${role}Weight`]);
      }),
    }, ...families.map((f) => el('option', { value: f, selected: f === current }, f)));
  };
  const weightSelect = (role) => el('select', {
    onchange: (e) => setStyle((s) => { s.fonts[`${role}Weight`] = Number(e.target.value); }),
  }, ...(FONTS[style.fonts[role]] ?? [400, 700, 900]).map((w) => el('option', {
    value: w, selected: w === style.fonts[`${role}Weight`],
  }, String(w))));

  return [
    el('h2', {}, 'Styles'),
    el('div', { className: 'styles' }, ...cards),
    el('div', { className: 'row' },
      el('button', { onclick: () => commands.saveStyle() }, 'Save this style'),
      el('button', { onclick: () => commands.importStyle() }, 'Import…')),
    doc.customStyle
      ? el('p', { className: 'note' }, 'Your style stays when you switch templates. ', el('button', {
        onclick: () => change((d) => {
          d.customStyle = false;
          const t = allTemplates().find((e) => e.value.name === d.template);
          if (t) d.style = clone(t.value.style);
        }),
      }, "Use each template's own"))
      : el('p', { className: 'note' }, "Using the template's own style."),
    el('h2', {}, 'Colours'),
    el('div', { className: 'colours' }, ...PALETTE_KEYS.map((key) => el('label', {}, COLOUR_LABELS[key], el('input', {
      type: 'color', value: style.palette[key],
      oninput: (e) => setStyle((s) => { s.palette[key] = e.target.value; }, { key: `colour-${key}`, panel: false }),
      onchange: () => { lastKey = null; },
    })))),
    el('h2', {}, 'Fonts'),
    field('Heading', fontSelect('heading')), field('Weight', weightSelect('heading')),
    field('Body', fontSelect('body')), field('Weight', weightSelect('body')),
    el('h2', {}, 'Photo look'),
    ...[['Brightness', 'brightness'], ['Contrast', 'contrast'], ['Colour', 'saturate']].map(([label, key]) => slider(
      label, style.photo[key], 0, 2, 0.01, `photo-${key}`, (d, v) => { d.style.photo[key] = v; d.customStyle = true; },
    )),
  ];
}

const swatches = (palette) => el('div', { className: 'swatches' }, ...PALETTE_KEYS.slice(0, 5).map((key) => {
  const i = el('i');
  i.style.background = palette[key];
  return i;
}));
const nearestWeight = (family, wanted) => (FONTS[family] ?? [wanted])
  .reduce((a, b) => (Math.abs(b - wanted) < Math.abs(a - wanted) ? b : a));

// ---- Layers -----------------------------------------------------------------

const selected = () => doc.layers.find((l) => l.id === selectedId);
const edit = (id, mutate, options) => change((d) => { mutate(d.layers.find((l) => l.id === id)); }, options);

function select(id, openLayers = false) {
  selectedId = id;
  lastKey = null;
  if (openLayers && id) tab = 'layers';
  drawSelection();
  renderPanel();
}

function layersPanel() {
  const rows = doc.layers.map((l, index) => el('div', { className: 'layer' },
    el('button', { className: `pick${l.hidden ? ' off' : ''}`, 'aria-pressed': l.id === selectedId, onclick: () => select(l.id) }, l.name),
    el('button', { title: 'Bring forward', ariaLabel: `Bring ${l.name} forward`, disabled: index === doc.layers.length - 1, onclick: () => reorder(l.id, 1) }, '↑'),
    el('button', { title: 'Send back', ariaLabel: `Send ${l.name} back`, disabled: index === 0, onclick: () => reorder(l.id, -1) }, '↓'),
    el('button', { title: l.hidden ? 'Show' : 'Hide', ariaLabel: `${l.hidden ? 'Show' : 'Hide'} ${l.name}`, onclick: () => edit(l.id, (x) => { x.hidden = !x.hidden; }) }, l.hidden ? '○' : '●'),
  )).reverse();
  const layer = selected();
  return [
    el('h2', {}, 'Layers, front to back'), ...rows,
    el('div', { className: 'row' },
      el('button', { onclick: () => addLayer({ type: 'text', name: 'Text', text: 'New text', x: 340, y: 300, w: 600, h: 120, size: 80, align: 'center' }) }, '+ Text'),
      el('button', { onclick: () => addLayer({ type: 'shape', name: 'Shape', fill: '@accent', x: 440, y: 260, w: 400, h: 200 }) }, '+ Shape'),
      el('button', { onclick: () => pickFile(addPicture) }, '+ Picture')),
    ...(layer ? layerControls(layer) : [el('p', { className: 'note' }, 'Select a layer to change it.')]),
  ];
}

function reorder(id, by) {
  change((d) => {
    const i = d.layers.findIndex((l) => l.id === id);
    const [layer] = d.layers.splice(i, 1);
    d.layers.splice(i + by, 0, layer);
  });
}

/** New layers go through the file reader too, so they get every default. */
function addLayer(props, assets = {}) {
  const [layer] = readDocument({ ...toTemplate(doc, 'x'), layers: [props], assets }, 'template').layers;
  selectedId = layer.id;
  change((d) => { Object.assign(d.assets, assets); d.layers.push(layer); });
}

async function addPicture(file) {
  try {
    const id = newId('a');
    const asset = await importImage(file);
    addLayer({ type: 'image', name: file.name, asset: id, fit: 'contain', x: 440, y: 160, w: 400, h: 400 }, { [id]: asset });
  } catch (error) { toast(error.message, true); }
}

function layerControls(layer) {
  const { id } = layer;
  const set = (key, value, options) => edit(id, (l) => { l[key] = value; }, options);
  const number = (label, key, min = -5000, max = 5000, step = 1) => field(label, el('input', {
    type: 'number', min, max, step, value: Math.round(layer[key] * 100) / 100, 'data-prop': key,
    oninput: (e) => {
      const value = e.target.valueAsNumber;
      if (Number.isFinite(value)) set(key, Math.min(max, Math.max(min, value)), { key: `${id}-${key}`, panel: false });
    },
  }));
  const choice = (label, key, options) => field(label, el('select', {
    onchange: (e) => set(key, e.target.value === '' ? null : e.target.value),
  }, ...options.map(([value, text]) => el('option', { value: value ?? '', selected: value === layer[key] }, text))));
  const check = (label, key) => field(label, el('input', { type: 'checkbox', checked: layer[key], onchange: (e) => set(key, e.target.checked) }));
  const toggle = (label, key, initial) => field(label, el('input', {
    type: 'checkbox', checked: Boolean(layer[key]), onchange: (e) => set(key, e.target.checked ? initial : null),
  }));
  const range = (label, key, min, max, step) => slider(label, layer[key], min, max, step, `${id}-${key}`,
    (d, v) => { d.layers.find((l) => l.id === id)[key] = v; });
  const nested = (label, key, prop, min, max, step = 1) => slider(label, layer[key][prop], min, max, step, `${id}-${key}-${prop}`,
    (d, v) => { d.layers.find((l) => l.id === id)[key][prop] = v; });
  const colour = (label, value, apply) => colourField(label, value, (v, options) => edit(id, (l) => apply(l, v), options), `${id}-${label}`);

  const corners = (value, apply) => field('Round', el('select', {
    onchange: (e) => edit(id, (l) => apply(l, e.target.value)),
  }, ...CORNERS.map((c) => el('option', { value: c, selected: c === value }, c === 'all' ? 'All corners' : `Only ${c.replace('-', ' ')}`))));

  const parts = [
    el('h2', {}, 'Selected layer'),
    field('Name', el('input', { value: layer.name, maxLength: 80, onchange: (e) => set('name', e.target.value || layer.type) })),
    number('Left', 'x'), number('Top', 'y'), number('Width', 'w', 4), number('Height', 'h', 4),
    number('Rotation', 'rotation', -360, 360), range('Opacity', 'opacity', 0, 1, 0.01), check('Lock position', 'locked'),
  ];
  if (layer.type === 'text') {
    parts.push(
      choice('Shows', 'field', [[null, 'Fixed text'], ...FIELDS.map((f) => [f, FIELD_LABELS[f]])]),
      ...(layer.field ? [] : [field('Text', el('textarea', {
        value: layer.text, oninput: (e) => set('text', e.target.value, { key: `${id}-text`, panel: false }),
      }), true)]),
      choice('Font', 'font', [['@heading', 'Heading font'], ['@body', 'Body font'], ...Object.keys(FONTS).map((f) => [f, f])]),
      number('Largest size', 'size', 8, 600), number('Smallest size', 'minSize', 8, 600),
      range('Line height', 'lineHeight', 0.7, 2, 0.01), range('Spacing', 'tracking', -0.1, 0.5, 0.005),
      choice('Align', 'align', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]),
      choice('Vertical', 'valign', [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']]),
      check('All capitals', 'upper'), check('Italic', 'italic'),
      colour('Colour', layer.color, (l, v) => { l.color = v; }),
      colour('*Accent* words', layer.accentColor, (l, v) => { l.accentColor = v; }),
      toggle('Outline', 'stroke', { color: '@background', width: 6 }),
      ...(layer.stroke ? [nested('Outline width', 'stroke', 'width', 1, 30), colour('Outline colour', layer.stroke.color, (l, v) => { l.stroke.color = v; })] : []),
      toggle('Label box', 'box', { color: '@accent', padX: 20, padY: 10, radius: 0, corners: 'all' }),
      ...(layer.box ? [colour('Box colour', layer.box.color, (l, v) => { l.box.color = v; }), nested('Box corners', 'box', 'radius', 0, 60), corners(layer.box.corners, (l, v) => { l.box.corners = v; })] : []),
    );
  } else if (layer.type === 'shape') {
    const solid = typeof layer.fill === 'string' ? layer.fill : layer.fill?.stops[0]?.color ?? '@primary';
    parts.push(
      choiceFill(layer, solid, (v) => set('fill', v)),
      ...(typeof layer.fill === 'string' ? [colour('Colour', layer.fill, (l, v) => { l.fill = v; })] : []),
      ...(layer.fill?.stops ?? []).map((stop, i) => colour(`Colour ${i + 1}`, stop.color, (l, v) => { l.fill.stops[i].color = v; })),
      ...(layer.fill?.type === 'linear' ? [nested('Angle', 'fill', 'angle', -180, 180)] : []),
      number('Slant', 'skew', -2000, 2000), number('Corners', 'radius', 0, 2500),
      corners(layer.corners, (l, v) => { l.corners = v; }),
      toggle('Border', 'stroke', { color: '@accent', width: 6 }),
      ...(layer.stroke ? [nested('Border width', 'stroke', 'width', 1, 40), colour('Border colour', layer.stroke.color, (l, v) => { l.stroke.color = v; })] : []),
    );
  } else {
    parts.push(
      choice('Shows', 'slot', [[null, 'This picture'], ...SLOTS.map((s) => [s, SLOT_LABELS[s]])]),
      choice('Fit', 'fit', [['cover', 'Fill the frame'], ['contain', 'Show it all']]),
      choice('Keep', 'anchor', [['top', 'Top'], ['center', 'Middle'], ['bottom', 'Bottom']]),
      choice('Frame', 'mask', [['none', 'Rectangle'], ['rounded', 'Rounded'], ['circle', 'Circle']]),
      ...(layer.mask === 'rounded' ? [number('Corners', 'radius', 0, 2500)] : []),
      number('Slant', 'skew', -2000, 2000),
      range('Blur', 'blur', 0, 40, 0.5), check('Black & white', 'grayscale'),
      toggle('Colour tint', 'tint', { color: '@primary', amount: 0.4 }),
      ...(layer.tint ? [nested('Tint strength', 'tint', 'amount', 0, 1, 0.01), colour('Tint colour', layer.tint.color, (l, v) => { l.tint.color = v; })] : []),
      toggle('Outline', 'outline', { color: '@text', width: 10 }),
      ...(layer.outline ? [nested('Outline width', 'outline', 'width', 1, 40), colour('Outline colour', layer.outline.color, (l, v) => { l.outline.color = v; })] : []),
      toggle('Fade edges', 'fade', { left: 0.2, right: 0, top: 0, bottom: 0.2 }),
      ...(layer.fade ? ['left', 'right', 'top', 'bottom'].map((side) => nested(`Fade ${side}`, 'fade', side, 0, 1, 0.01)) : []),
    );
  }
  parts.push(
    toggle('Shadow', 'shadow', { color: '#000000', alpha: 0.5, blur: 20, x: 0, y: 6 }),
    ...(layer.shadow ? [nested('Shadow blur', 'shadow', 'blur', 0, 100), nested('Strength', 'shadow', 'alpha', 0, 1, 0.01)] : []),
    el('div', { className: 'row' },
      el('button', {
        onclick: () => {
          const copy = { ...clone(layer), id: newId(), name: `${layer.name} copy`, x: layer.x + 24, y: layer.y + 24 };
          selectedId = copy.id;
          change((d) => { d.layers.push(copy); });
        },
      }, 'Duplicate'),
      el('button', { onclick: () => removeLayer(id) }, 'Delete')),
  );
  return parts;
}

const removeLayer = (id) => change((d) => { d.layers = d.layers.filter((l) => l.id !== id); return pruneAssets(d); });

function choiceFill(layer, solid, set) {
  const kind = layer.fill === null ? 'none' : typeof layer.fill === 'string' ? 'solid' : layer.fill.type;
  const stops = layer.fill?.stops ?? [{ at: 0, color: solid, alpha: 1 }, { at: 1, color: '@background', alpha: 1 }];
  const values = { none: null, solid, linear: { type: 'linear', angle: 0, stops }, radial: { type: 'radial', angle: 0, stops } };
  return field('Fill', el('select', { onchange: (e) => set(clone(values[e.target.value])) },
    ...[['solid', 'Solid'], ['linear', 'Gradient'], ['radial', 'Round gradient'], ['none', 'None']]
      .map(([v, t]) => el('option', { value: v, selected: v === kind }, t))));
}

/** Palette colours follow the style when it changes; a custom colour stays put. */
function colourField(label, value, apply, key) {
  const token = value.startsWith('@') ? value.slice(1) : null;
  const wrap = el('div', { className: 'row' }, el('select', {
    ariaLabel: label,
    onchange: (e) => apply(e.target.value ? `@${e.target.value}` : doc.style.palette[token] ?? '#ffffff'),
  }, ...PALETTE_KEYS.map((k) => el('option', { value: k, selected: k === token }, COLOUR_LABELS[k])),
  el('option', { value: '', selected: !token }, 'Custom')));
  if (!token) {
    wrap.append(el('input', {
      type: 'color', value: value.slice(0, 7), ariaLabel: `${label} value`,
      oninput: (e) => apply(e.target.value, { key, panel: false }), onchange: () => { lastKey = null; },
    }));
  }
  return field(label, wrap);
}

// ---- Selecting, moving and resizing on the canvas -----------------------------

function drawSelection() {
  const box = $('#selection');
  const layer = selected();
  box.hidden = !layer || layer.hidden;
  if (box.hidden) return;
  const k = $('#frame').clientWidth / WIDTH;
  Object.assign(box.style, {
    left: `${layer.x * k}px`, top: `${layer.y * k}px`, width: `${layer.w * k}px`, height: `${layer.h * k}px`,
    transform: `rotate(${layer.rotation}deg)`,
  });
  box.classList.toggle('locked', layer.locked);
}

function toCanvas(e) {
  const box = $('#frame').getBoundingClientRect();
  return { x: ((e.clientX - box.left) * WIDTH) / box.width, y: ((e.clientY - box.top) * HEIGHT) / box.height };
}

const rotate = (x, y, degrees) => {
  const a = (degrees * Math.PI) / 180;
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
};

function hit(point, layer) {
  if (layer.hidden || layer.locked) return false;
  const [cx, cy] = [layer.x + layer.w / 2, layer.y + layer.h / 2];
  const p = rotate(point.x - cx, point.y - cy, -layer.rotation);
  return Math.abs(p.x) <= layer.w / 2 && Math.abs(p.y) <= layer.h / 2;
}
// Full-canvas shades and empty picture frames would swallow every click, so pass over them.
const isBackdrop = (l) => (l.type === 'shape' && (l.fill === null || (l.w >= WIDTH && l.h >= HEIGHT)))
  || (l.type === 'image' && l.slot && l.slot !== 'profile' && !doc.slots[l.slot]);

function snap(layer) {
  const guides = [];
  const near = (value, targets, size) => {
    for (const t of targets) {
      for (const edge of [0, size / 2, size]) {
        if (Math.abs(value + edge - t) < 7) return [t - edge, t];
      }
    }
    return [value, null];
  };
  const others = doc.layers.filter((l) => l.id !== layer.id && !l.hidden && !l.rotation && !isBackdrop(l));
  const [x, gx] = near(layer.x, [WIDTH / 2, 0, WIDTH, ...others.flatMap((l) => [l.x, l.x + l.w])], layer.w);
  const [y, gy] = near(layer.y, [HEIGHT / 2, 0, HEIGHT, ...others.flatMap((l) => [l.y, l.y + l.h])], layer.h);
  if (gx !== null) guides.push({ left: `${(gx / WIDTH) * 100}%`, top: 0, width: '1px', height: '100%' });
  if (gy !== null) guides.push({ top: `${(gy / HEIGHT) * 100}%`, left: 0, height: '1px', width: '100%' });
  return { x, y, guides };
}
const showGuides = (guides) => $('#guides').replaceChildren(...guides.map((g) => {
  const line = el('div');
  Object.assign(line.style, g);
  return line;
}));

$('#frame').addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const start = toCanvas(e);
  const handle = e.target.dataset.handle;
  if (!handle) {
    const layer = [...doc.layers].reverse().find((l) => !isBackdrop(l) && hit(start, l));
    select(layer?.id ?? null, true);
    if (!layer) return;
  }
  const origin = clone(selected());
  if (origin.locked) return;
  document.activeElement?.blur();
  const key = `drag-${origin.id}-${e.timeStamp}`;
  $('#frame').setPointerCapture(e.pointerId);

  const move = (ev) => {
    const now = toCanvas(ev);
    const [dx, dy] = [now.x - start.x, now.y - start.y];
    if (lastKey !== key && Math.hypot(dx, dy) < 3) return; // a click, not a drag
    if (!handle) {
      const target = { ...origin, x: origin.x + dx, y: origin.y + dy };
      const s = ev.altKey || origin.rotation ? { ...target, guides: [] } : snap(target);
      showGuides(s.guides);
      edit(origin.id, (l) => { l.x = Math.round(s.x); l.y = Math.round(s.y); }, { key, panel: false });
      return;
    }
    // Resize in the layer's own axes, keeping the opposite corner where it is.
    const [sx, sy] = [handle[1] === 'e' ? 1 : -1, handle[0] === 's' ? 1 : -1];
    const local = rotate(dx, dy, -origin.rotation);
    let w = Math.max(8, origin.w + local.x * sx);
    let h = Math.max(8, origin.h + local.y * sy);
    if (ev.shiftKey) {
      const k = Math.max(w / origin.w, h / origin.h);
      [w, h] = [origin.w * k, origin.h * k];
    }
    const shift = rotate(((w - origin.w) * sx) / 2, ((h - origin.h) * sy) / 2, origin.rotation);
    edit(origin.id, (l) => {
      l.w = Math.round(w); l.h = Math.round(h);
      l.x = Math.round(origin.x + origin.w / 2 + shift.x - w / 2);
      l.y = Math.round(origin.y + origin.h / 2 + shift.y - h / 2);
    }, { key, panel: false });
  };
  const end = () => {
    $('#frame').removeEventListener('pointermove', move);
    $('#frame').removeEventListener('pointerup', end);
    $('#frame').removeEventListener('pointercancel', end);
    showGuides([]);
    lastKey = null;
    renderPanel();
  };
  $('#frame').addEventListener('pointermove', move);
  $('#frame').addEventListener('pointerup', end);
  $('#frame').addEventListener('pointercancel', end);
});

addEventListener('keydown', (e) => {
  if ($('#ask').open) return;
  const typing = e.target.matches('textarea, select, input:not([type=range], [type=checkbox])');
  if (typing) return;
  const command = (e.ctrlKey || e.metaKey) && e.key.toLowerCase();
  if (command === 'z' || command === 'y') {
    e.preventDefault();
    commands[command === 'y' || e.shiftKey ? 'redo' : 'undo']();
    return;
  }
  const layer = selected();
  if (!layer || e.target.matches('input')) return;
  const step = e.shiftKey ? 10 : 1;
  const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
  if (by && !layer.locked) {
    e.preventDefault();
    edit(layer.id, (l) => { l.x += by[0]; l.y += by[1]; }, { key: `nudge-${layer.id}` });
  } else if (e.key === 'Delete') removeLayer(layer.id);
  else if (e.key === 'Escape') select(null);
});

// ---- Commands (buttons and menu) --------------------------------------------

function startWith(next) {
  doc = next;
  savedDoc = next;
  undoStack = [];
  redoStack = [];
  lastKey = null;
  selectedId = null;
  tab = 'content';
  refresh(true);
}

async function openText(file) {
  let next;
  try {
    next = readDocument(JSON.parse(file.text), 'project');
  } catch (error) {
    throw error instanceof SyntaxError ? new Error('This project file is damaged and cannot be read.') : error;
  }
  next.name = file.name;
  await desktop.projectOpened(true);
  startWith(next);
}

/** True when it is safe to replace what is on screen. */
async function leaveCurrent() {
  if (doc === savedDoc) return true;
  const answer = await desktop.askToSave();
  return answer === 'discard' || (answer === 'save' && commands.save());
}

async function save(saveAs) {
  const saving = doc;
  const result = await desktop.saveProject(JSON.stringify(saving), saving.name, saveAs);
  if (!result) return false;
  if (doc === saving) {
    doc = { ...doc, name: result.name };
    savedDoc = doc;
  }
  refresh(false);
  toast('Project saved');
  return true;
}

async function importInto(kind) {
  const text = await desktop.importToLibrary(kind);
  if (!text) return;
  let value;
  try { value = readDocument(JSON.parse(text), kind); } catch (error) {
    throw error instanceof SyntaxError ? new Error('This file is damaged and cannot be read.') : error;
  }
  await keep(kind, value.name, value);
}

async function keep(kind, name, value) {
  const output = kind === 'style' ? toStyleFile(value, name) : { ...value, name };
  if (!(await desktop.saveToLibrary(kind, name, JSON.stringify(output)))) return false;
  await loadLibrary(kind);
  toast(`Saved the ${kind} "${name}"`);
  return true;
}

const commands = {
  async new() {
    if (!(await leaveCurrent())) return;
    await desktop.projectOpened(false);
    startWith(createProject(TEMPLATES[0]));
  },
  async open() {
    if (!(await leaveCurrent())) return;
    const file = await desktop.openProject();
    if (file) await openText(file);
  },
  save: () => save(false),
  saveAs: () => save(true),
  async saveAndClose() { if (await save(false)) await desktop.close(); },
  undo: () => travel(undoStack, redoStack),
  redo: () => travel(redoStack, undoStack),
  async saveTemplate() {
    const name = await askName('Template name', doc.template || doc.name,
      'Keeps the layout, style, background and logo. Leaves out the profile photo and your words.');
    if (!name) return;
    if (TEMPLATES.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
      throw new Error('That is a built-in template name. Please choose another.');
    }
    if (await keep('template', name, toTemplate(doc, name))) refresh(true);
  },
  async importTemplate() { await importInto('template'); refresh(true); },
  async saveStyle() {
    const name = await askName('Style name', STYLES.some((s) => s.name === doc.style.name) ? `My ${doc.style.name}` : doc.style.name,
      'Keeps the colours, fonts and photo look.');
    if (!name) return;
    if (await keep('style', name, doc.style)) change((d) => { d.style.name = name; d.customStyle = true; });
  },
  async importStyle() { await importInto('style'); refresh(true); },
  reveal: () => desktop.revealLibrary(),
  async export() {
    const type = $('#export-type').value;
    const blob = await exportBlob(doc, type);
    const path = await desktop.exportImage(new Uint8Array(await blob.arrayBuffer()), doc.name, type);
    if (path) toast(`Exported to ${path}`);
  },
};

let busy = false;
async function run(name) {
  if (busy) return;
  busy = true;
  try { await commands[name](); } catch (error) { toast(error.message, true); } finally { busy = false; }
}
for (const button of document.querySelectorAll('[data-command]')) button.onclick = () => run(button.dataset.command);
desktop.onCommand((name) => { if (!$('#ask').open) run(name); });
desktop.onOpenFile(async (file) => {
  try {
    if (!file) throw new Error('That project could not be opened.');
    if (await leaveCurrent()) await openText(file);
  } catch (error) { toast(error.message, true); }
});
$('#name').oninput = (e) => change((d) => { d.name = e.target.value || 'Untitled'; }, { key: 'name', panel: false });

// ---- Start --------------------------------------------------------------------

try {
  await Promise.all([loadLibrary('template'), loadLibrary('style')]);
  const file = await desktop.launchProject();
  if (file) await openText(file);
} catch (error) { toast(error.message, true); }
refresh(true);
document.body.dataset.ready = 'true';
