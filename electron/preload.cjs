const { contextBridge, ipcRenderer } = require('electron');

// Function Account Bridge
contextBridge.exposeInMainWorld('saveAccounts', {
  getState: () => ipcRenderer.invoke('accounts:get'),
  add: (id, name = '') => ipcRenderer.invoke('accounts:add', id, name),
  rename: (id, name) => ipcRenderer.invoke('accounts:rename', id, name),
  remove: id => ipcRenderer.invoke('accounts:remove', id),
  select: id => ipcRenderer.invoke('accounts:select', id),
  setDisplayMode: mode => ipcRenderer.invoke('accounts:display-mode', mode),
  setUseCurrent: value => ipcRenderer.invoke('accounts:use-current', value),
  onBeforeClose: (flush, resume) => {
    if (typeof flush !== 'function' || typeof resume !== 'function') throw new TypeError('Account close callbacks are required.');
    const listener = async (_event, token) => {
      if (typeof token !== 'string' || token.length > 128) return;
      try {
        await flush();
        ipcRenderer.send('accounts:flushed', token, { ok: true });
      } catch (error) {
        ipcRenderer.send('accounts:flushed', token, { ok: false, error: String(error?.message || 'Could not save account names.').slice(0, 2048) });
      }
    };
    const canceled = () => resume();
    ipcRenderer.on('accounts:flush', listener);
    ipcRenderer.on('accounts:close-cancelled', canceled);
    ipcRenderer.send('accounts:ready');
    return () => {
      ipcRenderer.removeListener('accounts:flush', listener);
      ipcRenderer.removeListener('accounts:close-cancelled', canceled);
    };
  },
});

contextBridge.exposeInMainWorld('saveTransfer', {
  appearanceReady: () => ipcRenderer.send('app:appearance-ready'),
  confirm: (message) => ipcRenderer.invoke('app:confirm', message),
  getSkins: () => ipcRenderer.invoke('skins:list'),
  getSkinMascot: (id) => ipcRenderer.invoke('skins:mascot', id),
  getSkinTheme: (id) => ipcRenderer.invoke('skins:theme', id),
  openSkinsFolder: () => ipcRenderer.invoke('skins:open'),
  pairingAvailable: true,
  firewallAvailable: process.platform === 'win32',
  runFirewallHelper: () => ipcRenderer.invoke('windows:firewall-helper'),
  getNetworkStatus: host => ipcRenderer.invoke('windows:network-status', host),
  openAdapterProperties: (host, interfaceIndex) => ipcRenderer.invoke('windows:adapter-properties', host, interfaceIndex),
  setNetworkProfile: (host, interfaceIndex, profile) => ipcRenderer.invoke('windows:set-network-profile', host, interfaceIndex, profile),
  chooseOutput: () => ipcRenderer.invoke('dialog:output'),
  chooseMetadata: () => ipcRenderer.invoke('dialog:metadata'),
  chooseAssets: () => ipcRenderer.invoke('dialog:assets'),
  chooseExternalFolder: () => ipcRenderer.invoke('dialog:external-folder'),
  chooseExternalSave: () => ipcRenderer.invoke('dialog:external-save'),
  chooseExternalZip: (output) => ipcRenderer.invoke('dialog:external-zip', { output }),
  exportEntryZip: (output, entryId, suggestedName) => ipcRenderer.invoke('dialog:export-zip', { output, entryId, suggestedName }),
  pair: (options) => ipcRenderer.invoke('transfer:pair', options),
  pairingStatus: (identity) => ipcRenderer.invoke('transfer:pair-status', identity),
  pairingInfo: (identity) => ipcRenderer.invoke('transfer:pair-info', identity),
  pairingInfos: (identities) => ipcRenderer.invoke('transfer:pair-infos', identities),
  download: (options) => ipcRenderer.invoke('transfer:download', options),
  openDownloadFolder: (selected) => ipcRenderer.invoke('transfer:open-download-folder', selected),
  select: (entryIds) => ipcRenderer.invoke('transfer:select', entryIds),
  finish: () => ipcRenderer.invoke('transfer:finish'),
  upload: (options) => ipcRenderer.invoke('transfer:upload', options),
  users: (metadataPath) => ipcRenderer.invoke('transfer:users', metadataPath),
  inventory: (metadataPath) => ipcRenderer.invoke('transfer:inventory', metadataPath),
  localSaves: (assets) => ipcRenderer.invoke('local:inventory', assets),
  localProfiles: (assets) => ipcRenderer.invoke('local:profiles', assets),
  localPcState: () => ipcRenderer.invoke('local-pc:state'),
  localPcInventory: () => ipcRenderer.invoke('local-pc:inventory'),
  chooseLocalPcFolder: (...args) => ipcRenderer.invoke('local-pc:choose-folder', ...args),
  setLocalPcActive: (selected) => ipcRenderer.invoke('local-pc:active', selected),
  prepareLocalPcUpload: (options) => ipcRenderer.invoke('local-pc:prepare-upload', options),
  releaseLocalPcUpload: (id) => ipcRenderer.invoke('local-pc:release-upload', id),
  exportLocalSave: (options) => ipcRenderer.invoke('local:export', options),
  importLocalSave: (options) => ipcRenderer.invoke('local:import', options),
  discover: (options) => ipcRenderer.invoke('transfer:discover', options),
  power: () => ipcRenderer.invoke('transfer:power'),
  cancel: () => ipcRenderer.invoke('transfer:cancel'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:set', settings),
  testProxy: (options) => ipcRenderer.invoke('settings:test-proxy', options),
  authorizeDevice: (options) => ipcRenderer.invoke('device:authorize', options),
  onDeviceEvent: (callback) => {
    const listener = (_event, detail) => callback(detail);
    ipcRenderer.on('device:event', listener);
    return () => ipcRenderer.removeListener('device:event', listener);
  },
  reloadLanguage: () => ipcRenderer.invoke('settings:reload-language'),
  version: () => ipcRenderer.invoke('app:version'),
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  openUpdate: (downloadUrl) => ipcRenderer.invoke('updates:open', downloadUrl),
  prepareQuietUpdate: (downloadUrl) => ipcRenderer.invoke('updates:prepare-quiet', downloadUrl),
  applyUpdateNow: () => ipcRenderer.invoke('updates:apply-now'),
  onUpdateProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('updates:progress', listener);
    return () => ipcRenderer.removeListener('updates:progress', listener);
  },
  onEvent: (callback) => {
    const listener = (_event, detail) => callback(detail);
    ipcRenderer.on('transfer:event', listener);
    return () => ipcRenderer.removeListener('transfer:event', listener);
  },
});

contextBridge.exposeInMainWorld('smsmEasy', {
  pickGames: () => ipcRenderer.invoke('smsm:easy-pick-games'),
  stageOriginal: options => ipcRenderer.invoke('smsm:easy-stage-original', options),
  restorePcRoot: root => ipcRenderer.invoke('smsm:easy-restore-pc-root', root),
  consoleUsers: root => ipcRenderer.invoke('smsm:easy-console-users', root),
  keepOnly: options => ipcRenderer.invoke('smsm:easy-keep-only', options),
  openLink: url => ipcRenderer.invoke('smsm:easy-open-link', url),
});

contextBridge.exposeInMainWorld('saveEditor', {
  cancel: () => ipcRenderer.invoke('save-editor:cancel'),
  chooseInput: () => ipcRenderer.invoke('save-editor:choose-input'),
  chooseSaveZip: () => ipcRenderer.invoke('save-editor:choose-zip'),
  chooseKeystone: () => ipcRenderer.invoke('save-editor:choose-keystone'),
  readKeystone: path => ipcRenderer.invoke('save-editor:read-keystone', path),
  prepareExternalEncrypt: path => ipcRenderer.invoke('save-editor:prepare-external-encrypt', path),
  encryptExternal: options => ipcRenderer.invoke('save-editor:encrypt-external', options),
  readyChoose: kind => ipcRenderer.invoke('smsm:ready-choose', kind),
  readyPlan: path => ipcRenderer.invoke('smsm:ready-plan', path),
  readyApply: options => ipcRenderer.invoke('smsm:ready-apply', options),
  readyPs4: options => ipcRenderer.invoke('smsm:ready-ps4', options),
  readyCancel: id => ipcRenderer.invoke('smsm:ready-cancel', id),
  readyCatalog: () => ipcRenderer.invoke('smsm:ready-catalog'),
  readyDownload: (id, proxyUrl) => ipcRenderer.invoke('smsm:ready-download', id, proxyUrl),
  dl2Weapons: () => ipcRenderer.invoke('smsm:dl2-weapons'),
  dl2Open: options => ipcRenderer.invoke('smsm:dl2-open', options),
  dl2Apply: options => ipcRenderer.invoke('smsm:dl2-apply', options),
  dl2Cancel: id => ipcRenderer.invoke('smsm:dl2-cancel', id),
  gta5Vehicles: () => ipcRenderer.invoke('smsm:gta5-vehicles'),
  gta5Colours: () => ipcRenderer.invoke('smsm:gta5-colours'),
  gta5Wheels: () => ipcRenderer.invoke('smsm:gta5-wheels'),
  chooseWorkspace: () => ipcRenderer.invoke('save-editor:choose-workspace'),
  chooseOutput: (defaultPath) => ipcRenderer.invoke('save-editor:choose-output', defaultPath),
  localFile: (options) => ipcRenderer.invoke('save-editor:local-file', options),
  backupLocal: (options) => ipcRenderer.invoke('save-editor:backup-local', options),
  encryptLocal: (options) => ipcRenderer.invoke('save-editor:encrypt-local', options),
  info: (root) => ipcRenderer.invoke('save-editor:info', root),
  read: (options) => ipcRenderer.invoke('save-editor:read', options),
  write: (options) => ipcRenderer.invoke('save-editor:write', options),
  readPage: (options) => ipcRenderer.invoke('save-editor:read-page', options),
  writePages: (options) => ipcRenderer.invoke('save-editor:write-pages', options),
  add: (root) => ipcRenderer.invoke('save-editor:add', { root }),
  replace: (options) => ipcRenderer.invoke('save-editor:replace', options),
  delete: (options) => ipcRenderer.invoke('save-editor:delete', options),
  downloadFile: (options) => ipcRenderer.invoke('save-editor:download-file', options),
  downloadArchive: (archivePath) => ipcRenderer.invoke('save-editor:download-archive', { archivePath }),
  show: (path) => ipcRenderer.invoke('save-editor:show', path),
  run: (options) => ipcRenderer.invoke('save-editor:job', options),
  releaseTemporary: (id) => ipcRenderer.invoke('save-editor:release-temporary', id),
  onEvent: (callback) => {
    const listener = (_event, detail) => callback(detail);
    ipcRenderer.on('save-editor:event', listener);
    return () => ipcRenderer.removeListener('save-editor:event', listener);
  },
});
