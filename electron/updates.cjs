const { fetchRemote } = require('./proxy.cjs');
// Save PS5 SMSM: updates come from the SMSM repository, never from upstream.
const UPDATE_REPO = 'L1112233DDD/save-ps5-smsm';
const RELEASE_API = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
const os = require('node:os');

// Function = Read Version
function parseVersion(value) {
  const match = String(value || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) throw new Error(`Invalid application version: ${value}`);
  return { parts: match.slice(1, 4).map(Number), pre: match[4] || '' };
}

// Function = Compare Versions
function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let index = 0; index < 3; index++) {
    if (a.parts[index] !== b.parts[index]) return a.parts[index] < b.parts[index] ? -1 : 1;
  }
  if (a.pre === b.pre) return 0;
  if (!a.pre) return 1;
  if (!b.pre) return -1;
  return a.pre < b.pre ? -1 : a.pre > b.pre ? 1 : 0;
}

// Function = Update URL
function updateLocation(value) {
  if (typeof value !== 'string' || value !== value.trim() || /[?#\x00-\x20\x7f\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port || url.username || url.password) return null;
    const prefix = `/${UPDATE_REPO}/releases/`;
    if (!url.pathname.startsWith(prefix)) return null;
    const match = url.pathname.slice(prefix.length - 1).match(/^\/(tag|download)\/([^/]+)(?:\/([^/]+))?$/);
    if (!match || (match[1] === 'tag' ? match[3] !== undefined : !match[3])) return null;
    const tag = decodeURIComponent(match[2]), asset = match[3] && decodeURIComponent(match[3]);
    if ([tag, asset].some(part => part && /[\/\\\x00-\x1f\x7f]/.test(part))) return null;
    parseVersion(tag);
    return { kind: match[1], tag, asset: asset || '' };
  } catch { return null; }
}

// Function = Check Update URL
function isUpdateUrl(value) { return Boolean(updateLocation(value)); }

// Function = System Architecture
function normalizeArch(value) {
  const arch = String(value || '').toLowerCase();
  if (['x64', 'amd64', 'x86_64'].includes(arch)) return 'x64';
  if (['arm64', 'aarch64'].includes(arch)) return 'arm64';
  if (['ia32', 'x86', 'i386', 'i686'].includes(arch)) return 'ia32';
  return arch;
}

// Function = Detect Architecture
function systemArch(platform) {
  return normalizeArch(platform === process.platform ? os.machine?.() || process.arch : process.arch);
}

// Function = Release Download
function releaseAsset(release, platform, arch, latestVersion) {
  const extensions = {
    // Save PS5 SMSM: the .msi works on Windows builds where the NSIS .exe crashes.
    win32: [/\.msi$/i, /\.exe$/i, /\.zip$/i],
    darwin: [/\.dmg$/i, /\.pkg$/i, /\.zip$/i],
    linux: [/\.AppImage$/i, /\.tar\.gz$/i, /\.zip$/i],
  }[platform];
  if (!extensions || !['x64', 'arm64', 'ia32'].includes(arch) || (platform === 'darwin' && arch === 'ia32')) return null;
  const token = (name, pattern) => new RegExp(`(?:^|[-_. ])(?:${pattern})(?=$|[-_. ])`, 'i').test(name);
  const candidates = [];
  for (const asset of Array.isArray(release.assets) ? release.assets : []) {
    if (!asset || typeof asset.name !== 'string' || !/^save[-._ ]?ps5[-._ ]?smsm(?:[-._ ]|$)/i.test(asset.name)) continue;
    const location = updateLocation(asset.browser_download_url);
    if (!location || location.kind !== 'download' || location.tag !== release.tag_name || location.asset !== asset.name) continue;
    const name = asset.name, format = extensions.findIndex(extension => extension.test(name));
    if (format < 0 || token(name, 'source|sources|src|symbols|debug|resources|patch|update|updates')) continue;
    const versions = [...name.matchAll(/(?:^|[-_. ])v?(\d+\.\d+\.\d+)(?=$|[-_. ])/g)];
    if (versions.some(version => version[1] !== latestVersion.split('-')[0])) continue;
    if (Object.entries({ win32: 'win|win32|windows', darwin: 'mac|macos|darwin', linux: 'linux' })
      .some(([system, pattern]) => system !== platform && token(name, pattern))) continue;
    // Archive filenames need an OS marker; installer formats already identify it.
    if (/\.(?:zip|tar\.gz)$/i.test(name) && !token(name, { win32: 'win|win32|windows', darwin: 'mac|macos|darwin', linux: 'linux' }[platform])) continue;
    const architectures = [
      ['x64', 'x64|amd64|x86_64'], ['arm64', 'arm64|aarch64'], ['ia32', 'ia32|x86(?!_64)|i386|i686'],
    ].filter(([, pattern]) => token(name, pattern)).map(([value]) => value);
    let rank = 0;
    if (token(name, 'universal')) {
      if (platform !== 'darwin') continue;
      rank = 1;
    } else if (architectures.length) {
      if (architectures.length !== 1 || architectures[0] !== arch) continue;
    } else {
      // Upstream's unlabelled Setup/AppImage builds are x64.
      const legacy = platform === 'win32' ? [`Save-PS5-SMSM-Setup-${latestVersion}.exe`, `Save-PS5-SMSM-Setup-${latestVersion}.msi`]
        : platform === 'linux' ? [`Save-PS5-SMSM-${latestVersion}.AppImage`] : [];
      if (arch !== 'x64' || !legacy.some(item => item.toLowerCase() === name.toLowerCase())) continue;
    }
    candidates.push({ asset, rank, format });
  }
  candidates.sort((a, b) => a.rank - b.rank || a.format - b.format || a.asset.name.localeCompare(b.asset.name));
  return candidates[0]?.asset || null;
}

// Function = Latest release from the web page (no API limit)
async function releaseFromPage(fetchImpl) {
  const options = { headers: { 'User-Agent': 'Save-PS5-SMSM-Update-Check' }, redirect: 'follow', signal: AbortSignal.timeout(15000) };
  const latest = await fetchImpl(`https://github.com/${UPDATE_REPO}/releases/latest`, options);
  const location = updateLocation(String(latest.url || ''));
  if (!latest.ok || !location || location.kind !== 'tag') throw new Error('GitHub release page unavailable');
  const tag = location.tag, base = `https://github.com/${UPDATE_REPO}/releases/download/${encodeURIComponent(tag)}/`;
  const page = await fetchImpl(`https://github.com/${UPDATE_REPO}/releases/expanded_assets/${encodeURIComponent(tag)}`, options);
  if (!page.ok) throw new Error(`GitHub returned HTTP ${page.status}`);
  const html = await page.text(), names = new Set(), prefix = `/${UPDATE_REPO}/releases/download/${tag}/`;
  for (const match of html.matchAll(/href="([^"]+)"/g)) {
    const href = match[1];
    if (href.startsWith(prefix)) names.add(decodeURIComponent(href.slice(prefix.length)));
  }
  return {
    tag_name: tag, html_url: `https://github.com/${UPDATE_REPO}/releases/tag/${encodeURIComponent(tag)}`, body: '', draft: false, prerelease: false,
    assets: [...names].filter(name => !/[\/]/.test(name)).map(name => ({ name, browser_download_url: base + encodeURIComponent(name) })),
  };
}

// Function = Check Updates
async function checkForUpdates(currentVersion, { proxyUrl = '', fetchImpl = (url, options) => fetchRemote(url, options, proxyUrl), platform = process.platform, arch = systemArch(platform) } = {}) {
  let release;
  try {
    const response = await fetchImpl(RELEASE_API, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Save-PS5-SMSM-Update-Check' },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
    release = await response.json();
  } catch (error) {
    // Save PS5 SMSM: GitHub's API allows only 60 checks an hour per internet connection.
    // When it refuses, read the same release from the normal release page instead.
    release = await releaseFromPage(fetchImpl).catch(() => { throw error; });
  }
  if (!release || typeof release !== 'object' || Array.isArray(release)) throw new Error('GitHub returned an invalid release');
  if (release.draft || release.prerelease) throw new Error('The latest release is not stable');
  const location = updateLocation(release.html_url);
  if (typeof release.tag_name !== 'string' || !location || location.kind !== 'tag' || location.tag !== release.tag_name) {
    throw new Error('GitHub returned an invalid release');
  }
  const latestVersion = release.tag_name.replace(/^v/, '');
  const architecture = normalizeArch(arch), asset = releaseAsset(release, platform, architecture, latestVersion);
  const systemLabel = `${{ win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[platform] || platform} ${{ arm64: 'ARM64', ia32: 'x86' }[architecture] || architecture}`;
  return {
    currentVersion: String(currentVersion).replace(/^v/, ''),
    latestVersion,
    updateAvailable: compareVersions(currentVersion, latestVersion) < 0,
    downloadUrl: asset ? asset.browser_download_url : release.html_url,
    releaseUrl: release.html_url,
    releaseNotes: typeof release.body === 'string' ? release.body : '',
    assetName: asset?.name || '',
    systemLabel,
    downloadMatched: Boolean(asset),
  };
}

module.exports = { checkForUpdates, compareVersions, isUpdateUrl };
