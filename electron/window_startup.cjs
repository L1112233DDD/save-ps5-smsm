// Function = Startup Display
function createStartup(window, {
  ipcMain, pageUrl, timeoutMs = 10000, onWarning = () => {},
  setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  const contents = window.webContents;
  let painted = false, appearance = false, finished = false, timer;

  // Function = Startup Cleanup
  function dispose() {
    finished = true;
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    ipcMain.removeListener('app:appearance-ready', ready);
    window.removeListener('ready-to-show', paint);
    window.removeListener('closed', closed);
    contents.removeListener('did-fail-load', loadFailed);
    contents.removeListener('render-process-gone', rendererFailed);
  }

  // Function = Show Window
  function reveal(reason) {
    if (finished) return false;
    dispose();
    if (window.isDestroyed()) return false;
    try { if (reason) onWarning(reason); } catch {}
    if (!window.isVisible()) window.show();
    if (!contents.isDestroyed?.()) contents.setBackgroundThrottling?.(true);
    return true;
  }

  // Function = Paint Ready
  function paint() {
    painted = true;
    if (appearance) reveal();
  }

  // Function = Skin Ready
  function ready(event) {
    const frame = event.senderFrame;
    if (finished || window.isDestroyed() || event.sender !== contents || !frame
      || frame !== contents.mainFrame || typeof frame.url !== 'string'
      || frame.url.split(/[?#]/, 1)[0] !== pageUrl) return;
    appearance = true;
    if (painted) reveal();
  }

  // Function = Load Failure
  function loadFailed(_event, code, description, _url, isMainFrame) {
    if (isMainFrame !== false && code !== -3) reveal(`The interface could not load: ${description || code}`);
  }

  // Function = Renderer Failure
  function rendererFailed() {
    reveal('The interface stopped before its saved appearance was ready.');
  }

  // Function = Startup Close
  function closed() {
    dispose();
  }

  ipcMain.on('app:appearance-ready', ready);
  window.once('ready-to-show', paint);
  window.once('closed', closed);
  contents.on('did-fail-load', loadFailed);
  contents.once('render-process-gone', rendererFailed);
  timer = setTimer(() => reveal('The saved appearance took too long to load; showing the interface.'), timeoutMs);
  timer?.unref?.();
  return { fail: reveal, dispose };
}

module.exports = { createStartup };
