const { createHash } = require('node:crypto');

function normalizeProxyUrl(value) {
  const input = String(value ?? '').trim();
  if (!input) return '';
  const invalid = () => new Error('Enter a proxy address such as http://127.0.0.1:7890 or socks5://127.0.0.1:1080.');
  if (/[\s\\;,|=]/.test(input)) throw invalid();
  let url;
  try { url = new URL(input.includes('://') ? input : `http://${input}`); }
  catch { throw invalid(); }
  if (!['http:', 'https:', 'socks5:'].includes(url.protocol) || !url.hostname ||
      !['', '/'].includes(url.pathname) || url.search || url.hash || url.port === '0') throw invalid();
  if (url.username || url.password) throw new Error('Use a proxy address without a username or password.');
  const port = url.port || ({ 'http:': '80', 'https:': '443', 'socks5:': '1080' })[url.protocol];
  return `${url.protocol}//${url.hostname}:${port}`;
}

// Immutable private sessions keep a proxy test from rerouting an active job.
function createProxyNetwork({
  fromPartition = (...args) => require('electron').session.fromPartition(...args),
  requestImpl = options => require('electron').net.request(options),
  fetchImpl = (...args) => fetch(...args),
} = {}) {
  const sessions = new Map();
  async function proxySession(proxyUrl) {
    const proxy = normalizeProxyUrl(proxyUrl);
    if (!proxy) return null;
    if (!sessions.has(proxy)) {
      const ready = (async () => {
        const id = createHash('sha256').update(proxy).digest('hex');
        const session = fromPartition(`garlic-proxy-${id}`, { cache: false });
        await session.setProxy({ mode: 'fixed_servers', proxyRules: proxy, proxyBypassRules: '<-loopback>' });
        return session;
      })();
      sessions.set(proxy, ready);
      ready.catch(() => sessions.delete(proxy));
    }
    return sessions.get(proxy);
  }

  async function fetchRemote(url, options = {}, proxyUrl = '') {
    const session = await proxySession(proxyUrl);
    return session ? session.fetch(url, options) : fetchImpl(url, options);
  }

  async function requestRemote(url, options = {}, proxyUrl = '') {
    const session = await proxySession(proxyUrl);
    if (!session) return require(url.protocol === 'https:' ? 'node:https' : 'node:http').request(url, options);
    const { signal, headers, ...rest } = options;
    signal?.throwIfAborted();
    // Keep multipart uploads streaming with backpressure through Chromium.
    const requestHeaders = { ...headers };
    delete requestHeaders['Content-Length'];
    const request = requestImpl({ ...rest, url: url.href, headers: requestHeaders, session });
    request.chunkedEncoding = true;
    const cleanup = () => signal?.removeEventListener('abort', abort);
    const abort = () => {
      request.abort();
      request.emit('error', signal.reason || new Error('Request canceled.'));
    };
    signal?.addEventListener('abort', abort, { once: true });
    // Chromium's writable emits close after the upload, before the response.
    // Keep cancellation attached until the response has also finished.
    request.once('error', cleanup);
    request.once('response', response => {
      response.once('end', cleanup);
      response.once('error', cleanup);
    });
    if (signal?.aborted) abort();
    return request;
  }

  async function testProxy({ proxyUrl, serverUrl }, { timeoutMs = 10000 } = {}) {
    const proxy = normalizeProxyUrl(proxyUrl);
    if (!proxy) throw new Error('Enter a proxy address before testing.');
    let target;
    try { target = new URL(serverUrl); } catch {}
    if (!target || !['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
      throw new Error('Enter a valid server URL before testing the proxy.');
    }
    const session = await proxySession(proxy);
    const route = await session.resolveProxy(target.href);
    if (!route || /\bDIRECT\b/.test(route)) throw new Error('The request did not use the configured proxy.');
    const started = Date.now();
    const response = await session.fetch(target.href, {
      method: 'GET', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(timeoutMs),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return { proxyUrl: proxy, target: target.origin, status: response.status, elapsedMs: Date.now() - started };
  }

  return { fetchRemote, requestRemote, testProxy };
}

module.exports = { normalizeProxyUrl, createProxyNetwork, ...createProxyNetwork() };
