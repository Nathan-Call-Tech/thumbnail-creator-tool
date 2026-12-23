const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => async (...args) => {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

contextBridge.exposeInMainWorld('desktop', {
  openProject: call('project:open'),
  launchProject: call('project:launch'),
  projectOpened: call('project:opened'),
  saveProject: call('project:save'),
  exportImage: call('image:export'),
  listLibrary: call('library:list'),
  saveToLibrary: call('library:save'),
  importToLibrary: call('library:import'),
  removeFromLibrary: call('library:remove'),
  revealLibrary: call('library:reveal'),
  setState: call('window:state'),
  askToSave: call('window:ask-save'),
  close: call('window:close'),
  onCommand: (fn) => ipcRenderer.on('command', (_event, name) => fn(name)),
  onOpenFile: (fn) => ipcRenderer.on('open-file', (_event, file) => fn(file)),
});
