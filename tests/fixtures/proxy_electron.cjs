// Run with Electron: electron tests/fixtures/proxy_electron.cjs
// All servers and proxies are local; no console or public service is contacted.
const { app, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { createHash } = require('node:crypto');
const tls = require('./proxy_tls.cjs');
const net = require('node:net');
const { testProxy, fetchRemote } = require('../../electron/proxy.cjs');
const { createRemoteJob, downloadRemoteResult } = require('../../electron/save_editor.cjs');
const { authorizeDevice } = require('../../electron/device_auth.cjs');
const { checkForUpdates } = require('../../electron/updates.cjs');
const { startRemoteOracle, stopRemoteOracle } = require('../../electron/remote_oracle.cjs');

const servers = [], sockets = new Set(), requests = [];
let root, relay;
async function listen(server) {
  servers.push(server);
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return server.address().port;
}
function respond(request, response) {
  const url = new URL(request.url, `http://${request.headers.host || 'local.test'}`);
  const chunks = [];
  request.on('data', data => chunks.push(data));
  request.on('end', () => {
    requests.push({ url: url.href, headers: request.headers, body: Buffer.concat(chunks) });
    if (url.pathname.startsWith('/stall')) return;
    response.setHeader('Content-Type', 'application/json');
    if (url.pathname.endsWith('/device/code')) response.end(JSON.stringify({ device_code: 'secret', user_code: 'TEST', verification_uri: 'https://garlic.test/device' }));
    else if (url.pathname.endsWith('/device/token')) response.end(JSON.stringify({ status: 'authorized', worker_key: 'key', installation_id: 'id' }));
    else if (url.hostname === 'api.github.com') response.end(JSON.stringify({ tag_name: 'v99.0.0', html_url: 'https://github.com/earthonion/GarlicTransfer/releases/tag/v99.0.0' }));
    else if (url.pathname.endsWith('/chunk/0') || url.pathname.endsWith('/complete')) response.end('{}');
    else if (url.pathname.endsWith('/upload/init')) response.end('{"upload_id":"large"}');
    else if (url.pathname.endsWith('/result')) response.end(JSON.stringify({ key1: '11'.repeat(16), key2: '22'.repeat(16), nonce1: '33'.repeat(4), nonce2: '44'.repeat(4) }));
    else if (request.method === 'POST') response.end('{"job_id":"job","job_token":"token"}');
    else if (url.pathname.endsWith('/job')) response.end('{"status":"done","logs":[]}');
    else response.end('{"ok":true}');
  });
}

app.whenReady().then(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'garlic-proxy-live-'));
  const tlsPort = await listen(https.createServer(tls, respond));
  const proxy = http.createServer(respond);
  let connects = 0;
  proxy.on('connect', (request, socket, head) => {
    connects++;
    const upstream = net.createConnection({ host: '127.0.0.1', port: tlsPort }, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
  });
  const proxyPort = await listen(proxy);
  const proxyUrl = `http://127.0.0.1:${proxyPort}`, serverUrl = 'http://garlic-proxy.test';
  const proxySession = session.fromPartition(`garlic-proxy-${createHash('sha256').update(proxyUrl).digest('hex')}`, { cache: false });
  proxySession.setCertificateVerifyProc((request, done) => done(request.certificate.data.trim() === tls.cert.trim() ? 0 : -3));
  assert.equal((await testProxy({ proxyUrl, serverUrl })).status, 200);
  assert.equal((await authorizeDevice({ proxyUrl, serverUrl, sleep: async () => {} })).installationId, 'id');
  assert.equal((await checkForUpdates('0.4.15', { proxyUrl })).latestVersion, '99.0.0');
  assert.ok(connects > 0, 'HTTPS update check used the proxy CONNECT tunnel');

  const file = path.join(root, 'save.dat');
  const bytes = Buffer.from('proxy-streamed-save\0\xff');
  await fs.writeFile(file, bytes);
  const jobOptions = { proxyUrl, serverUrl, workerKey: 'key', operation: 'decrypt', inputs: [file] };
  assert.equal((await createRemoteJob(jobOptions)).job_id, 'job');
  assert.ok(requests.find(request => request.body.includes(bytes)), 'multipart bytes reached proxy');
  assert.equal((await createRemoteJob({ ...jobOptions, uploadBodyLimit: 1, uploadChunkSize: 100 })).job_id, 'job');
  assert.ok(requests.some(request => request.url.endsWith('/chunk/0') && request.body.equals(bytes)));
  const output = path.join(root, 'result.json');
  await downloadRemoteResult({ proxyUrl, serverUrl, workerKey: 'key', jobId: 'job', output });
  assert.equal(JSON.parse(await fs.readFile(output, 'utf8')).key1, '11'.repeat(16));

  relay = await startRemoteOracle({ proxyUrl, serverUrl, workerKey: 'key', onLog: () => {} });
  const socket = net.createConnection({ host: '127.0.0.1', port: relay.port });
  const result = [];
  socket.on('data', data => result.push(data));
  socket.write(Buffer.alloc(32));
  await new Promise((resolve, reject) => { socket.once('end', resolve); socket.once('error', reject); });
  assert.equal(Buffer.concat(result).length, 40);

  const controller = new AbortController();
  const pending = createRemoteJob({ ...jobOptions, serverUrl: `${serverUrl}/stall`, signal: controller.signal });
  setTimeout(() => controller.abort(), 100);
  await assert.rejects(pending, /abort/i);
  await assert.rejects(testProxy({ proxyUrl, serverUrl: `${serverUrl}/stall` }, { timeoutMs: 150 }), /abort|timeout/i);

  // SOCKS5 tunnel to a loopback target verifies that the configured route is
  // used even when Chromium would normally bypass local proxy destinations.
  const targetPort = await listen(http.createServer(respond));
  let tunnels = 0;
  const socksPort = await listen(net.createServer(socket => {
    let stage = 0, input = Buffer.alloc(0);
    socket.on('error', () => {});
    const receive = data => {
      input = Buffer.concat([input, data]);
      if (stage === 0) {
        if (input.length < 2 || input.length < input[1] + 2) return;
        input = input.subarray(input[1] + 2); stage = 1;
        socket.write(Buffer.from([5, 0]));
      }
      if (stage === 1) {
        if (input.length < 5) return;
        const length = input[3] === 1 ? 10 : input[3] === 3 ? input[4] + 7 : 22;
        if (input.length < length) return;
        stage = 2; tunnels++;
        const upstream = net.createConnection({ host: '127.0.0.1', port: targetPort }, () => {
          socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
          socket.removeListener('data', receive);
          if (input.length > length) upstream.write(input.subarray(length));
          socket.pipe(upstream).pipe(socket);
        });
        upstream.on('error', () => socket.destroy());
        socket.on('close', () => upstream.destroy());
      }
    };
    socket.on('data', receive);
  }));
  const socksProxy = `socks5://127.0.0.1:${socksPort}`;
  assert.equal((await testProxy({ proxyUrl: socksProxy, serverUrl: `http://127.0.0.1:${targetPort}` })).status, 200);
  assert.ok(tunnels > 0);
  const before = requests.length;
  await (await fetchRemote(`http://127.0.0.1:${targetPort}`)).text();
  assert.equal(requests.length, before + 1);
  const unused = net.createServer();
  await new Promise(resolve => unused.listen(0, '127.0.0.1', resolve));
  const deadPort = unused.address().port;
  await new Promise(resolve => unused.close(resolve));
  await assert.rejects(fetchRemote(`http://127.0.0.1:${targetPort}`, { signal: AbortSignal.timeout(1000) }, `http://127.0.0.1:${deadPort}`));
  assert.equal(requests.length, before + 1, 'dead proxy must not fall back to a direct request');
  console.log('PASS: HTTP, HTTPS CONNECT and SOCKS5 proxy tests, authorization, updates, oracle, streaming/chunked uploads, results, timeout, cancellation, direct mode and no fallback.');
}).catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  stopRemoteOracle(relay);
  for (const socket of sockets) socket.destroy();
  for (const server of servers) server.close();
  if (root) await fs.rm(root, { recursive: true, force: true });
  app.exit(process.exitCode || 0);
});
