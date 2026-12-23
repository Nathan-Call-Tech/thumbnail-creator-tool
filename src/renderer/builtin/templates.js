// Built-in templates. Coordinates are on a 1280 x 720 canvas; "@name" colours come
// from the active style. readDocument() fills in every property left out here.
import { FORMAT, VERSION, readDocument } from '../model.js';
import { STYLES } from './styles.js';

const full = { x: 0, y: 0, w: 1280, h: 720 };
const shape = (name, props) => ({ type: 'shape', name, ...props });
const photo = (props) => ({ type: 'image', name: 'Profile photo', slot: 'profile', anchor: 'top', ...props });
const backdrop = (props) => ({ type: 'image', name: 'Background', slot: 'background', ...full, ...props });
const logo = (props) => ({ type: 'image', name: 'Logo', slot: 'logo', fit: 'contain', ...props });
const text = (field, props) => ({ type: 'text', name: field[0].toUpperCase() + field.slice(1), field, ...props });
const linear = (angle, ...stops) => ({
  type: 'linear', angle, stops: stops.map(([at, color, alpha = 1]) => ({ at, color, alpha })),
});

const template = (name, styleName, layers) => readDocument({
  format: FORMAT, version: VERSION, kind: 'template', name,
  style: STYLES.find((s) => s.name === styleName), layers,
}, 'template');

// The house look for full-frame service stills: large outlined title, lower left.
const stillBackdrop = [
  // Only seen behind cut-out photos. It keeps the corners visible against the backdrop.
  shape('Glow', { ...full, fill: linear(70, [0, '@accent'], [1, '@primary']) }),
  backdrop({}),
];
const stillTitle = text('title', {
  x: 28, y: 340, w: 1236, h: 340, size: 132, lineHeight: 1.21, valign: 'bottom',
  stroke: { color: '@background', width: 7 }, shadow: { color: '@background', alpha: 0.9, blur: 14, y: 3 },
});
const speakerTag = (y, props) => text('speaker', {
  x: 600, y, w: 680, h: 90, size: 52, lineHeight: 1.04, font: '@body', align: 'right', valign: 'top',
  box: { color: '@background', padX: 22, padY: 18, ...props },
});

export const TEMPLATES = [
  template('Corner Tabs', 'Navy & White', [
    ...stillBackdrop,
    photo({ ...full, locked: true }),
    shape('Logo tab', { x: 0, y: 0, w: 244, h: 184, radius: 60, corners: 'bottom-right', fill: '@background' }),
    logo({ x: 30, y: 26, w: 180, h: 132 }),
    speakerTag(0, { radius: 22, corners: 'bottom-left' }),
    stillTitle,
  ]),
  template('Diagonal Corners', 'Navy & White', [
    ...stillBackdrop,
    photo({ ...full, locked: true }),
    shape('Top corner', { x: -340, y: -223, w: 1000, h: 400, rotation: -30, fill: '@background' }),
    shape('Bottom corner', { x: 705, y: 593, w: 1000, h: 400, rotation: -30, fill: '@background' }),
    logo({ x: 28, y: 26, w: 180, h: 136 }),
    speakerTag(38, {}),
    stillTitle,
  ]),
  template('Speaker Right', 'Midnight Gold', [
    backdrop({ opacity: 0.35, blur: 3 }),
    shape('Shade', { ...full, fill: linear(0, [0, '@background', 0.95], [0.55, '@background', 0.55], [1, '@primary', 0.55]) }),
    photo({ x: 640, y: 20, w: 640, h: 700, fade: { left: 0.18, right: 0, top: 0, bottom: 0 } }),
    shape('Accent bar', { x: 64, y: 140, w: 96, h: 12, fill: '@accent' }),
    text('title', { x: 64, y: 170, w: 640, h: 330, size: 124, upper: true, valign: 'top', lineHeight: 1.02, shadow: { alpha: 0.45, blur: 18 } }),
    text('subtitle', { x: 64, y: 512, w: 600, h: 60, size: 40, font: '@body', color: '@accent' }),
    text('speaker', { x: 64, y: 598, w: 600, h: 62, size: 34, font: '@body', color: '@onAccent', box: { color: '@accent', padX: 22, padY: 8 } }),
    logo({ x: 64, y: 40, w: 220, h: 76 }),
  ]),
  template('Angled Split', 'Bold Red', [
    photo({ x: -10, y: 0, w: 640, h: 720 }),
    shape('Panel edge', { x: 470, y: 0, w: 980, h: 720, skew: 130, fill: '@accent' }),
    shape('Panel', { x: 494, y: 0, w: 980, h: 720, skew: 130, fill: linear(60, [0, '@background'], [1, '@surface']) }),
    text('subtitle', { x: 640, y: 96, w: 576, h: 56, size: 38, font: '@body', color: '@accent', upper: true, tracking: 0.06 }),
    text('title', { x: 620, y: 160, w: 610, h: 380, size: 150, upper: true, lineHeight: 1.08 }),
    text('speaker', { x: 580, y: 566, w: 640, h: 52, size: 36, font: '@body' }),
    text('date', { x: 580, y: 620, w: 640, h: 42, size: 26, font: '@body', opacity: 0.75 }),
    logo({ x: 1040, y: 36, w: 190, h: 60 }),
  ]),
  template('Portrait Circle', 'Clean Light', [
    backdrop({ opacity: 0.16 }),
    shape('Colour block', { x: 0, y: 0, w: 420, h: 720, fill: '@primary' }),
    // The disc sits behind the photo, so cut-outs with a transparent background work too.
    shape('Photo disc', { x: 116, y: 76, w: 568, h: 568, radius: 284, fill: '@surface', shadow: { alpha: 0.35, blur: 30, y: 10 } }),
    shape('Photo disc fill', { x: 130, y: 90, w: 540, h: 540, radius: 270, fill: linear(90, [0, '@primary', 0.35], [1, '@primary', 0.75]) }),
    photo({ x: 130, y: 90, w: 540, h: 540, mask: 'circle' }),
    text('subtitle', { x: 730, y: 110, w: 490, h: 54, size: 34, font: '@body', color: '@primary', upper: true, tracking: 0.08 }),
    text('title', { x: 730, y: 176, w: 490, h: 330, size: 108, valign: 'top', lineHeight: 1.0 }),
    shape('Rule', { x: 730, y: 530, w: 120, h: 8, fill: '@accent' }),
    text('speaker', { x: 730, y: 556, w: 490, h: 50, size: 34, font: '@body' }),
    text('date', { x: 730, y: 606, w: 490, h: 40, size: 26, font: '@body', opacity: 0.7 }),
    logo({ x: 1050, y: 36, w: 180, h: 60 }),
  ]),
  template('Lower Third', 'Sunrise', [
    shape('Glow', { ...full, fill: linear(60, [0, '@surface'], [1, '@primary']) }),
    photo({ ...full, locked: true }),
    shape('Shade', { ...full, fill: linear(90, [0, '@background', 0], [0.4, '@background', 0.1], [1, '@background', 0.96]) }),
    text('subtitle', { x: 64, y: 368, w: 900, h: 60, size: 32, font: '@body', color: '@onAccent', upper: true, tracking: 0.05, box: { color: '@accent', padX: 20, padY: 8, radius: 8 } }),
    text('title', { x: 64, y: 440, w: 1152, h: 176, size: 116, lineHeight: 1.0, shadow: { alpha: 0.5, blur: 20 } }),
    text('speaker', { x: 64, y: 626, w: 760, h: 48, size: 34, font: '@body' }),
    logo({ x: 1016, y: 604, w: 200, h: 70 }),
  ]),
  template('Framed Quote', 'Evergreen', [
    backdrop({ opacity: 0.22, blur: 4 }),
    shape('Frame', { x: 36, y: 36, w: 1208, h: 648, fill: null, stroke: { color: '@accent', width: 4 } }),
    shape('Photo arch', { x: 820, y: 96, w: 360, h: 528, radius: 180, fill: '@primary' }),
    photo({ x: 820, y: 96, w: 360, h: 528, mask: 'rounded', radius: 180 }),
    text('title', { x: 96, y: 120, w: 670, h: 380, size: 96, lineHeight: 1.12 }),
    shape('Rule', { x: 96, y: 520, w: 90, h: 5, fill: '@accent' }),
    text('speaker', { x: 96, y: 542, w: 670, h: 50, size: 34, font: '@body', color: '@accent' }),
    text('subtitle', { x: 96, y: 592, w: 670, h: 42, size: 26, font: '@body', opacity: 0.8 }),
    logo({ x: 580, y: 548, w: 190, h: 76 }),
  ]),
  template('Big Type', 'Monochrome', [
    photo({ x: 290, y: 0, w: 700, h: 720, fade: { left: 0.2, right: 0.2, top: 0, bottom: 0.15 } }),
    shape('Shade', { ...full, fill: linear(90, [0, '@background', 0.05], [0.45, '@background', 0.2], [1, '@background', 0.92]) }),
    text('title', { x: 50, y: 330, w: 1180, h: 270, size: 250, align: 'center', upper: true, lineHeight: 0.95, shadow: { alpha: 0.6, blur: 30 } }),
    text('subtitle', { x: 140, y: 606, w: 1000, h: 50, size: 32, font: '@body', align: 'center', upper: true, tracking: 0.12 }),
    text('speaker', { x: 50, y: 40, w: 520, h: 50, size: 30, font: '@body' }),
    logo({ x: 1040, y: 36, w: 190, h: 64 }),
  ]),
];
