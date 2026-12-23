// Drives the real desktop app. Native dialogs are stubbed in the main process,
// because no test can click them.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { _electron } from 'playwright';

let app; let page; let dir;
// TEST_APP points at a packaged exe; otherwise the source runs directly.
const packaged = process.env.TEST_APP;
const start = async (...extra) => {
  const sandbox = process.platform === 'linux' ? ['--no-sandbox'] : [];
  app = await _electron.launch({
    executablePath: packaged, args: [...sandbox, ...(packaged ? [] : ['.']), ...extra],
    env: { ...process.env, THUMBNAIL_CREATOR_DATA: dir },
  });
  page = await app.firstWindow();
  await page.waitForSelector('body[data-ready=true]');
};
const saveTo = (path) => app.evaluate(({ dialog }, filePath) => {
  dialog.showSaveDialog = async () => ({ canceled: false, filePath });
}, path);
const answer = (response) => app.evaluate(({ dialog }, r) => {
  dialog.showMessageBox = async () => ({ response: r });
}, response);
const toast = (text) => page.waitForFunction((t) => document.querySelector('#toast').textContent.includes(t), text);
const chooseImage = async (selector, buffer) => {
  const waiting = page.waitForEvent('filechooser');
  await page.click(selector);
  await (await waiting).setFiles({ name: 'photo.png', mimeType: 'image/png', buffer });
  await page.waitForSelector('img.thumb');
};
const samplePhoto = () => page.evaluate(async () => {
  const c = new OffscreenCanvas(600, 800);
  const g = c.getContext('2d');
  g.fillStyle = '#00ff00';
  g.fillRect(0, 0, 600, 800);
  const bytes = new Uint8Array(await (await c.convertToBlob()).arrayBuffer());
  return btoa(String.fromCharCode(...bytes));
}).then((b64) => Buffer.from(b64, 'base64'));

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'thumb-'));
  await start();
});
after(() => app.close());

test('starts without errors and shows the built-in templates', async () => {
  await page.waitForSelector('#templates .card:nth-child(8) span');
});

test('page is isolated from Node', async () => {
  assert.equal(await page.evaluate(() => typeof window.require + typeof window.process), 'undefinedundefined');
});

test('photo and words appear in the exported file at 1280 x 720', async () => {
  await chooseImage('[data-slot=profile]', await samplePhoto());
  await page.fill('[data-field=title]', 'Walk by *faith*');
  const out = join(dir, 'out.png');
  await saveTo(out);
  await page.selectOption('#export-type', 'image/png');
  await page.click('[data-command=export]');
  await toast('Exported');
  const png = await readFile(out);
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1280, 720]);
  const green = await page.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const bmp = await createImageBitmap(blob);
    const g = new OffscreenCanvas(1280, 720).getContext('2d');
    g.drawImage(bmp, 0, 0);
    const { data } = g.getImageData(0, 0, 1280, 720);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 1] > 150 && data[i] < 90 && data[i + 2] < 90) n++;
    return n;
  }, png.toString('base64'));
  assert.ok(green > 50_000, `profile photo missing from export (${green} pixels)`);
});

test('JPEG export stays under 2 MB', async () => {
  const out = join(dir, 'out.jpg');
  await saveTo(out);
  await page.selectOption('#export-type', 'image/jpeg');
  await page.click('[data-command=export]');
  await toast('out.jpg');
  const jpg = await readFile(out);
  assert.equal(jpg.readUInt16BE(0), 0xffd8);
  assert.ok(jpg.length < 2_000_000);
});

test('switching template keeps words and photo; undo returns', async () => {
  await page.click('#templates .card:nth-child(3) button');
  assert.equal(await page.inputValue('[data-field=title]'), 'Walk by *faith*');
  assert.equal(await page.locator('img.thumb').count(), 1);
  await page.click('[data-command=undo]');
  await page.waitForSelector('#templates .card:nth-child(1) .current');
});

test('project saves, then reopens the same', async () => {
  const path = join(dir, 'Sunday.thumbproj');
  await saveTo(path);
  await page.click('[data-command=save]');
  await toast('Project saved');
  const saved = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(saved.kind, 'project');
  assert.equal(saved.fields.title, 'Walk by *faith*');
  assert.ok(saved.assets[saved.slots.profile].data.startsWith('data:image/'));
  await page.click('[data-command=new]');
  await page.waitForFunction(() => document.querySelector('[data-field=title]').value === '');
  await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path);
  await page.click('[data-command=open]');
  await page.waitForFunction(() => document.querySelector('[data-field=title]').value !== '');
  assert.equal(await page.inputValue('#name'), 'Sunday');
  assert.equal(await page.locator('img.thumb').count(), 1);
});

test('template saves to the library without the photo or words', async () => {
  await page.click('[data-command=saveTemplate]');
  await page.fill('#ask-input', 'My: layout');
  await page.click('#ask button[value=ok]');
  await page.waitForSelector('.card .remove');
  const folder = join(dir, 'Thumbnail Creator Tool', 'Templates');
  assert.deepEqual(await readdir(folder), ['My- layout.thumbtpl']);
  const tpl = JSON.parse(await readFile(join(folder, 'My- layout.thumbtpl'), 'utf8'));
  assert.equal(tpl.slots.profile, null);
  assert.equal(tpl.fields.title, '');
  assert.deepEqual(tpl.assets, {});
});

test('style can be saved and survives a template switch', async () => {
  await page.click('[data-tab=style]');
  await page.click('.styles .card:nth-child(3) button');
  await page.click('text=Save this style');
  await page.fill('#ask-input', 'House style');
  await page.click('#ask button[value=ok]');
  await page.waitForSelector('.styles .remove');
  await page.click('#templates .card:nth-child(4) button');
  await page.click('[data-tab=style]');
  assert.equal(await page.locator('.styles .current span').textContent(), 'House style');
});

test('layer can be dragged and undone', async () => {
  await page.click('#templates .card:nth-child(3) button');
  const box = await page.locator('#frame').boundingBox();
  const at = (x, y) => [box.x + (x / 1280) * box.width, box.y + (y / 720) * box.height];
  await page.mouse.move(...at(200, 300));
  await page.mouse.down();
  await page.mouse.move(...at(260, 340), { steps: 4 });
  await page.mouse.move(...at(293, 371), { steps: 4 });
  await page.mouse.up();
  const left = Number(await page.inputValue('[data-prop=x]'));
  assert.ok(Math.abs(left - 157) <= 8, `x was ${left}`);
  await page.keyboard.press('Control+z');
  assert.equal(Number(await page.inputValue('[data-prop=x]')), 64);
});

test('damaged and foreign files are refused with a message', async () => {
  await answer(1); // "Don't save"
  for (const [name, text, message] of [
    ['bad.thumbproj', '{oops', 'damaged'], ['other.thumbproj', '{"a":1}', 'not made by'],
  ]) {
    const path = join(dir, name);
    await writeFile(path, text);
    await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path);
    await page.click('[data-command=open]');
    await toast(message);
  }
});

test('opens a project passed on the command line', async () => {
  await answer(1);
  await app.evaluate(({ app: a }) => a.exit());
  await start(join(dir, 'Sunday.thumbproj'));
  assert.equal(await page.inputValue('[data-field=title]'), 'Walk by *faith*');
});
