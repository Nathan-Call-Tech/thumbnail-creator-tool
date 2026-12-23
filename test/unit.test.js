import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TEMPLATES } from '../src/renderer/builtin/templates.js';
import { STYLES } from '../src/renderer/builtin/styles.js';
import { FONTS } from '../src/renderer/fonts/fonts.js';
import {
  FIELDS, applyTemplate, createProject, fitText, lineString, parseRuns, readDocument, toTemplate, wrapText,
} from '../src/renderer/model.js';

const measure = (s) => s.length * 10;
const PNG = 'data:image/png;base64,AAAA';
const file = (props) => ({ format: 'thumbnail-creator-tool', version: 1, kind: 'project', ...props });

test('starred words become accent runs, punctuation stays attached', () => {
  assert.deepEqual(parseRuns('a *b* c'), [
    { text: 'a ', accent: false }, { text: 'b', accent: true }, { text: ' c', accent: false },
  ]);
  const [line] = wrapText('by *grace*, always', 1000, measure);
  assert.equal(lineString(line), 'by grace, always');
  assert.deepEqual(line[1], [{ text: 'grace', accent: true }, { text: ',', accent: false }]);
});

test('text wraps at the width and honours line breaks', () => {
  assert.deepEqual(wrapText('one two three', 75, measure).map(lineString), ['one two', 'three']);
  assert.deepEqual(wrapText('one\ntwo', 999, measure).map(lineString), ['one', 'two']);
});

test('text shrinks to fit but never grows past its maximum', () => {
  const measureAt = (size) => (s) => s.length * size * 0.5;
  const base = { h: 100, min: 10, lineHeight: 1, measureAt };
  assert.equal(fitText({ ...base, text: 'Hi', w: 500, max: 80 }).size, 80);
  const long = fitText({ ...base, text: 'A much longer title than that', w: 200, max: 80 });
  assert.ok(long.fits && long.size < 80);
});

test('built-in templates fit the canvas, use bundled fonts, and show title and photo', () => {
  const names = new Set(TEMPLATES.map((t) => t.name));
  assert.equal(names.size, TEMPLATES.length);
  for (const t of TEMPLATES) {
    assert.ok(t.layers.some((l) => l.field === 'title'), t.name);
    assert.ok(t.layers.some((l) => l.slot === 'profile'), t.name);
    assert.deepEqual(t.assets, {}, `${t.name} must not embed pictures`);
    for (const l of t.layers.filter((x) => x.type === 'text')) {
      assert.ok(l.x >= 0 && l.y >= 0 && l.x + l.w <= 1280 && l.y + l.h <= 720, `${t.name}: ${l.name}`);
    }
  }
  for (const s of STYLES) {
    assert.ok(FONTS[s.fonts.heading].includes(s.fonts.headingWeight), s.name);
    assert.ok(FONTS[s.fonts.body].includes(s.fonts.bodyWeight), s.name);
  }
});

test('switching template keeps words, pictures and a chosen style', () => {
  const doc = createProject(TEMPLATES[0]);
  doc.fields.title = 'Hope';
  doc.assets.a1 = { name: 'me', data: PNG };
  doc.slots.profile = 'a1';
  let next = applyTemplate(doc, TEMPLATES[1]);
  assert.equal(next.fields.title, 'Hope');
  assert.equal(next.assets[next.slots.profile].data, PNG);
  assert.equal(next.style.name, TEMPLATES[1].style.name);
  next.customStyle = true;
  next = applyTemplate(next, TEMPLATES[2]);
  assert.equal(next.style.name, TEMPLATES[1].style.name);
});

test('templates drop private content but keep the logo, and bring it to new projects', () => {
  const doc = createProject(TEMPLATES[0]);
  doc.fields.title = 'Private';
  doc.assets = { p: { name: 'me', data: PNG }, l: { name: 'logo', data: PNG } };
  doc.slots = { profile: 'p', background: null, logo: 'l' };
  const tpl = toTemplate(doc, 'Ours');
  assert.deepEqual(Object.keys(tpl.assets), ['l']);
  for (const f of FIELDS) assert.equal(tpl.fields[f], '');
  const fresh = createProject(tpl);
  assert.equal(fresh.assets[fresh.slots.logo].name, 'logo');
  assert.equal(doc.fields.title, 'Private');
});

test('project survives a round trip through JSON', () => {
  const doc = createProject(TEMPLATES[1], 'Sunday');
  doc.fields.title = 'Grace & "truth"';
  const back = readDocument(JSON.parse(JSON.stringify(doc)), 'project');
  const strip = (d) => ({ ...d, layers: d.layers.map(({ id, ...l }) => l) });
  assert.deepEqual(strip(back), strip(doc));
});

test('reader refuses foreign, newer and wrong-kind files', () => {
  assert.throws(() => readDocument({}), /not made by/);
  assert.throws(() => readDocument(null), /not made by/);
  assert.throws(() => readDocument(file({ version: 99 })), /newer version/);
  assert.throws(() => readDocument(file({ kind: 'style' }), 'template'), /not a template/);
});

test('reader cleans hostile values', () => {
  const doc = readDocument(file({
    style: { palette: { accent: 'url(http://x)' } },
    assets: { bad: { data: 'http://example.com/x.png' }, svg: { data: 'data:image/svg+xml;base64,AA' } },
    slots: { profile: 'bad' },
    layers: [{ type: 'script' }, null, { type: 'shape', x: 'NaN', w: 1e99, fill: 'javascript:1' }],
  }));
  assert.match(doc.style.palette.accent, /^#/);
  assert.deepEqual(doc.assets, {});
  assert.equal(doc.slots.profile, null);
  assert.equal(doc.layers.length, 1);
  assert.equal(doc.layers[0].w, 5000);
  assert.equal(doc.layers[0].fill, '@primary');
});
