import { app, BrowserWindow, Menu, dialog, ipcMain, net, protocol, session, shell } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RENDERER = join(dirname(fileURLToPath(import.meta.url)), '..', 'renderer');
const PRELOAD = join(dirname(fileURLToPath(import.meta.url)), 'preload.cjs');
const KINDS = {
  template: { ext: 'thumbtpl', folder: 'Templates' },
  style: { ext: 'thumbstyle', folder: 'Styles' },
};

// Tests point this at a temporary folder.
if (process.env.THUMBNAIL_CREATOR_DATA) app.setPath('userData', process.env.THUMBNAIL_CREATOR_DATA);

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let win = null;
let currentPath = null; // the open project, so Save knows where to write
let pendingPath = null; // read from disk, not yet confirmed as valid by the page
let dirty = false;
let closing = false;

const libraryDir = (kind) => join(
  process.env.THUMBNAIL_CREATOR_DATA ?? app.getPath('documents'), 'Thumbnail Creator Tool', KINDS[kind].folder,
);
const projectArg = (argv) => argv.slice(1).find((a) => a.toLowerCase().endsWith('.thumbproj') && existsSync(a));
const safeName = (name) => {
  const cleaned = String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/, '').trim().slice(0, 80);
  return /^(con|prn|aux|nul|com\d|lpt\d)?$/i.test(cleaned) ? `Untitled ${cleaned}`.trim() : cleaned;
};

// Write beside the target and swap in, so a crash never leaves half a file.
async function writeSafely(path, data) {
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, data);
  await rename(temp, path);
}

function setCurrent(path) {
  currentPath = path;
  if (path) app.addRecentDocument(path);
}

async function readProject(path) {
  const text = await readFile(path, 'utf8');
  pendingPath = path;
  return { name: basename(path, extname(path)), text };
}

/** Every IPC handler goes through here: only our own page may call, and errors come back readable. */
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!event.senderFrame?.url.startsWith('app://main/')) throw new Error('Blocked');
    try {
      return { ok: true, value: await fn(...args) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
}

handle('project:open', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Open project', properties: ['openFile'],
    filters: [{ name: 'Thumbnail project', extensions: ['thumbproj'] }],
  });
  return canceled ? null : readProject(filePaths[0]);
});
handle('project:launch', async () => {
  const path = projectArg(process.argv);
  return path ? readProject(path) : null;
});
// The page answers true once the file has parsed, or false when it starts a new project.
// It never names a path itself, so it can only save where the user has chosen.
handle('project:opened', async (accepted) => { setCurrent(accepted ? pendingPath : null); });
handle('project:save', async (text, name, saveAs) => {
  let path = currentPath;
  if (!path || saveAs) {
    const result = await dialog.showSaveDialog(win, {
      title: 'Save project', defaultPath: path ?? join(app.getPath('documents'), `${safeName(name)}.thumbproj`),
      filters: [{ name: 'Thumbnail project', extensions: ['thumbproj'] }],
    });
    if (result.canceled) return null;
    path = result.filePath;
  }
  await writeSafely(path, String(text));
  setCurrent(path);
  return { name: basename(path, extname(path)) };
});

handle('image:export', async (bytes, name, type) => {
  const ext = type === 'image/png' ? 'png' : 'jpg';
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Export thumbnail', defaultPath: join(app.getPath('pictures'), `${safeName(name)}.${ext}`),
    filters: [{ name: ext === 'png' ? 'PNG image' : 'JPEG image', extensions: [ext] }],
  });
  if (canceled) return null;
  await writeSafely(filePath, Buffer.from(bytes));
  return filePath;
});

// ---- Template and style library: plain files in Documents, easy to back up and share.
const libraryPath = (kind, file) => {
  if (basename(file) !== file || extname(file) !== `.${KINDS[kind].ext}`) throw new Error('Bad file name');
  return join(libraryDir(kind), file);
};
handle('library:list', async (kind) => {
  const dir = libraryDir(kind);
  if (!existsSync(dir)) return [];
  const files = (await readdir(dir)).filter((f) => extname(f) === `.${KINDS[kind].ext}`).sort();
  return Promise.all(files.map(async (file) => ({ file, text: await readFile(join(dir, file), 'utf8') })));
});
handle('library:save', async (kind, name, text) => {
  const file = `${safeName(name)}.${KINDS[kind].ext}`;
  const path = libraryPath(kind, file);
  if (existsSync(path)) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', buttons: ['Replace', 'Cancel'], defaultId: 1, cancelId: 1,
      message: `A ${kind} called "${safeName(name)}" already exists.`, detail: 'Replace it?',
    });
    if (response !== 0) return null;
  }
  await mkdir(libraryDir(kind), { recursive: true });
  await writeSafely(path, String(text));
  return file;
});
handle('library:import', async (kind) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: `Import ${kind}`, properties: ['openFile'],
    filters: [{ name: `Thumbnail ${kind}`, extensions: [KINDS[kind].ext] }],
  });
  return canceled ? null : readFile(filePaths[0], 'utf8');
});
handle('library:remove', async (kind, file) => {
  const path = libraryPath(kind, file);
  const { response } = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Move to Recycle Bin', 'Cancel'], defaultId: 1, cancelId: 1,
    message: `Remove the ${kind} "${basename(file, extname(file))}"?`,
    detail: 'Projects that already use it are not affected.',
  });
  if (response !== 0) return false;
  await shell.trashItem(path);
  return true;
});
handle('library:reveal', async () => {
  const dir = dirname(libraryDir('template'));
  await mkdir(dir, { recursive: true });
  const problem = await shell.openPath(dir);
  if (problem) throw new Error(problem);
});

handle('window:state', async (state) => {
  dirty = state.dirty === true;
  win?.setTitle(`${dirty ? '● ' : ''}${String(state.name).slice(0, 120)} – Thumbnail Creator Tool`);
});
/** Returns 'save', 'discard' or 'cancel'. */
async function askToSave() {
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning', buttons: ['Save', "Don't save", 'Cancel'], defaultId: 0, cancelId: 2,
    message: 'Save your changes to this project first?',
  });
  return ['save', 'discard', 'cancel'][response];
}
handle('window:ask-save', askToSave);
handle('window:close', async () => { closing = true; win.close(); });

function buildMenu() {
  const send = (label, command, accelerator) => ({
    label, accelerator, click: () => win?.webContents.send('command', command),
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '&File', submenu: [
      send('New', 'new', 'CmdOrCtrl+N'), send('Open…', 'open', 'CmdOrCtrl+O'), { type: 'separator' },
      send('Save', 'save', 'CmdOrCtrl+S'), send('Save As…', 'saveAs', 'CmdOrCtrl+Shift+S'),
      send('Save as Template…', 'saveTemplate'), { type: 'separator' },
      send('Export Thumbnail…', 'export', 'CmdOrCtrl+E'), { type: 'separator' },
      send('Import Template…', 'importTemplate'), send('Import Style…', 'importStyle'),
      send('Open Templates Folder', 'reveal'), { type: 'separator' }, { role: 'quit' },
    ] },
    { label: '&Edit', submenu: [
      // Registered in the page instead, so typing in a text box keeps its own undo.
      { ...send('Undo', 'undo', 'CmdOrCtrl+Z'), registerAccelerator: false },
      { ...send('Redo', 'redo', 'CmdOrCtrl+Y'), registerAccelerator: false },
      { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
    ] },
    { label: '&View', submenu: [
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' },
    ] },
    { label: '&Help', submenu: [
      { label: 'Project page', click: () => shell.openExternal('https://github.com/Nathan-Call-Tech/thumbnail-creator-tool') },
      { label: 'About', click: () => dialog.showMessageBox(win, {
        message: `Thumbnail Creator Tool ${app.getVersion()}`,
        detail: 'Works entirely on this computer: photos are never uploaded.\n\nMIT licence. Bundled fonts use the SIL Open Font License.',
      }) },
    ] },
  ]));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1080, minHeight: 680, show: false, backgroundColor: '#15181e',
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.on('close', async (event) => {
    if (closing || !dirty) return;
    event.preventDefault();
    const answer = await askToSave();
    if (answer === 'discard') { closing = true; win.close(); }
    if (answer === 'save') win.webContents.send('command', 'saveAndClose');
  });
  win.on('closed', () => { win = null; });
  win.loadURL('app://main/index.html');
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  // Double-clicking a project while the app is open hands it to the running window.
  app.on('second-instance', async (_event, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const path = projectArg(argv);
    if (path) win.webContents.send('open-file', await readProject(path).catch(() => null));
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    protocol.handle('app', (request) => {
      const file = normalize(join(RENDERER, decodeURIComponent(new URL(request.url).pathname)));
      if (!file.startsWith(RENDERER + sep)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
    // The app needs no web permissions and no network.
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false));
    buildMenu();
    createWindow();
  });
}
