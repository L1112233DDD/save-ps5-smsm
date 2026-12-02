const fs = require('node:fs');
const path = require('node:path');

const { app } = require('electron');
const { defaultDownloads } = require('./paths.cjs');
const { DEFAULT_JB_FIRMWARE, normalizeFirmwareLimit } = require('./console_info.js');
const { normalizeProxyUrl } = require('./proxy.cjs');
const i18n = require('./i18n.js');
require('./locales/zh-CN.js');
require('./locales/ar.js');
const configPath = app.isPackaged
  ? path.join(app.getPath('userData'), 'config.ini')
  : path.join(__dirname, '..', 'config.ini');
const fields = [
  'useRemoteOracle', 'serverUrl', 'proxyUrl', 'workerKey', 'workerKeyRevision', 'oracleHost', 'oraclePort',
  'interface', 'hardware', 'output', 'metadata', 'assets',
  'userId', 'titleId', 'entryId', 'userName', 'sourcePort', 'dataPort', 'discoveryPort', 'preferIpv6', 'rememberPairing',
  'uploadDisplayName', 'uiLayout', 'jbFirmwareLimit', 'uiLanguage', 'installationId', 'authorizedUser',
];
const defaults = {
  useRemoteOracle: true,
  serverUrl: 'https://garlicsaves.com',
  proxyUrl: '',
  workerKey: '',
  workerKeyRevision: 2,
  oracleHost: '192.168.0.125',
  oraclePort: 9022,
  interface: '',
  hardware: 0,
  output: defaultDownloads,
  metadata: '',
  assets: defaultDownloads,
  userId: '',
  titleId: '',
  entryId: 137,
  userName: 'user',
  sourcePort: 1004,
  dataPort: 1005,
  discoveryPort: 1006,
  preferIpv6: 'auto',
  rememberPairing: true,
  uploadDisplayName: 'Save PS5 SMSM',
  uiLayout: 'smsm',
  jbFirmwareLimit: DEFAULT_JB_FIRMWARE,
  uiLanguage: 'auto',
  installationId: '',
  authorizedUser: '',
};

function parse(text) {
  const result = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    if (index < 0) continue;
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim();
    if (fields.includes(key)) result[key] = value;
  }
  return result;
}

function loadSettings() {
  let stored = {};
  try {
    stored = parse(fs.readFileSync(configPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const storedWorkerKey = String(stored.workerKey || '').trim();
  const storedWorkerKeyRevision = Number(stored.workerKeyRevision || 0);
  const hasCurrentWorkerKey = storedWorkerKeyRevision === defaults.workerKeyRevision && storedWorkerKey;
  return {
    ...defaults,
    ...stored,
    useRemoteOracle: stored.useRemoteOracle
      ? stored.useRemoteOracle === 'true'
      : defaults.useRemoteOracle,
    workerKeyRevision: defaults.workerKeyRevision,
    workerKey: hasCurrentWorkerKey ? storedWorkerKey : defaults.workerKey,
    installationId: hasCurrentWorkerKey ? stored.installationId || '' : '',
    authorizedUser: hasCurrentWorkerKey ? stored.authorizedUser || '' : '',
    oraclePort: Number(stored.oraclePort || defaults.oraclePort),
    hardware: Number(stored.hardware || defaults.hardware),
    entryId: Number(stored.entryId || defaults.entryId),
    sourcePort: Number(stored.sourcePort || defaults.sourcePort),
    dataPort: Number(stored.dataPort || defaults.dataPort),
    discoveryPort: Number(stored.discoveryPort || defaults.discoveryPort),
    uiLayout: /^[a-z][a-z0-9-]{0,63}$/.test(stored.uiLayout || '') ? stored.uiLayout : 'smsm',
    uiLanguage: i18n.preference(stored.uiLanguage),
    preferIpv6: defaults.preferIpv6,
    rememberPairing: stored.rememberPairing !== 'false',
    jbFirmwareLimit: normalizeFirmwareLimit(stored.jbFirmwareLimit) || defaults.jbFirmwareLimit,
  };
}

function saveSettings(settings) {
  const previous = loadSettings();
  const limit = settings.jbFirmwareLimit === undefined ? previous.jbFirmwareLimit : normalizeFirmwareLimit(settings.jbFirmwareLimit);
  const rememberPairing = settings.rememberPairing === undefined ? previous.rememberPairing : Boolean(settings.rememberPairing);
  const proxyUrl = normalizeProxyUrl(settings.proxyUrl ?? previous.proxyUrl);
  if (!limit) throw new Error(`Enter the JB firmware limit as major.minor, for example ${DEFAULT_JB_FIRMWARE}.`);
  const lines = ['; GarlicTransfer settings'];
  for (const field of fields) {
    const value = field === 'uiLayout' ? (/^[a-z][a-z0-9-]{0,63}$/.test(settings[field] || '') ? settings[field] : 'smsm')
      : field === 'uiLanguage' ? i18n.preference(settings[field])
      : field === 'workerKeyRevision' ? defaults.workerKeyRevision
      : field === 'preferIpv6' ? defaults.preferIpv6
      : field === 'interface' ? (settings.interface ?? previous.interface)
      : field === 'rememberPairing' ? rememberPairing
      : field === 'proxyUrl' ? proxyUrl
      : field === 'useRemoteOracle' ? Boolean(settings[field]) : field === 'jbFirmwareLimit' ? limit : settings[field];
    lines.push(`${field}=${value ?? ''}`);
  }
  fs.writeFileSync(configPath, `${lines.join('\n')}\n`, { mode: 0o600 });
}

module.exports = { loadSettings, saveSettings };
