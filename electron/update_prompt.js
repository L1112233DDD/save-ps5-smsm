(function expose(root, build) {
  const api = build();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.UpdatePrompt = api;
})(typeof window === 'object' ? window : globalThis, function build() {
  // Function = Update Prompt
  function create(document, { canPresent = () => true, beforePresent, onDownload, storage, text = value => value, autoStart = false } = {}) {
    const view = document.defaultView;
    const dialog = document.getElementById('updateRequiredDialog');
    const versions = document.getElementById('updateRequiredVersions');
    const packageInfo = document.getElementById('updateRequiredPackage');
    const notes = document.getElementById('updateRequiredNotes');
    const message = document.getElementById('updateRequiredStatus');
    const download = document.getElementById('updateRequiredDownload');
    const later = document.getElementById('updateRequiredLater');
    const quietKey = 'garlic-transfer.update-later';
    let pending = null, timer = null, downloading = false, disposed = false, preparing = false, quiet = false;
    try {
      storage ??= view.sessionStorage;
      quiet = storage.getItem(quietKey) === '1';
    } catch {}

    // Function = Update Display
    function display() {
      versions.textContent = `${text('Installed')}: ${pending.currentVersion} · ${text('Available')}: ${pending.latestVersion}`;
      if (packageInfo) {
        packageInfo.textContent = pending.downloadMatched
          ? `${text('Download for')} ${pending.systemLabel}: ${pending.assetName}`
          : `${pending.systemLabel ? pending.systemLabel + '. ' : ''}${text('Choose the package for your system on the official releases page.')}`;
      }
      if (notes) notes.textContent = pending.releaseNotes || text('No release notes were provided for this version.');
    }
    // Function = Update Ready
    function ready() {
      try { return Boolean(canPresent()); } catch { return false; }
    }
    // Function = Update Timer
    function schedule() {
      if (!disposed && pending && !dialog.open && timer === null) {
        timer = view.setTimeout(() => { timer = null; present(); }, 1000);
      }
    }
    // Function = Show Update
    function show() {
      if (disposed || !pending || dialog.open) return;
      if (!ready()) { schedule(); return; }
      if (timer !== null) { view.clearTimeout(timer); timer = null; }
      display(); dialog.showModal();
      if (autoStart) openDownload();
    }
    // Function = Prepare Update
    function present() {
      if (disposed || !pending || dialog.open || preparing) return;
      if (!ready()) { schedule(); return; }
      if (!beforePresent) { show(); return; }
      preparing = true;
      let prepared = false;
      Promise.resolve().then(() => {
        if (disposed || !pending) return;
        prepared = true;
        return beforePresent();
      }).then(() => { if (prepared) show(); }, schedule).catch(schedule).finally(() => {
        preparing = false;
        if (!prepared) present();
      });
    }

    // Function = Update Download
    async function openDownload() {
      if (!pending || downloading || disposed) return;
      const offered = pending;
      downloading = true; download.disabled = true;
      message.textContent = text('Opening the official download link…');
      try {
        const outcome = await onDownload(offered.downloadUrl);
        if (!disposed && pending === offered) {
          message.textContent = outcome === 'installing'
            ? text('Installing the update. The app will close and open again by itself…')
            : text('The download link is open. Install the update and restart when ready.');
        }
      } catch (error) {
        if (!disposed && pending === offered) message.textContent = `${text('Could not open the download link')}: ${error.message}`;
      } finally {
        downloading = false;
        if (!disposed) download.disabled = false;
      }
    }

    // Function = Download Later
    function deferUpdate() {
      if (disposed) return;
      quiet = true;
      try { storage?.setItem(quietKey, '1'); } catch {}
      pending = null;
      if (timer !== null) { view.clearTimeout(timer); timer = null; }
      message.textContent = '';
      if (dialog.open) dialog.close();
    }

    // Function = Update Cleanup
    function dispose() {
      disposed = true;
      pending = null;
      if (timer !== null) { view.clearTimeout(timer); timer = null; }
      document.removeEventListener('garlic-ui-busy', present);
      document.removeEventListener('transfer-state-changed', present);
      document.removeEventListener('close', present, true);
      download.removeEventListener('click', openDownload);
      later.removeEventListener('click', deferUpdate);
      dialog.removeEventListener('cancel', preventCancel);
      view.removeEventListener('beforeunload', dispose);
    }
    // Function = Keep Update Open
    function preventCancel(event) { event.preventDefault(); }
    document.addEventListener('garlic-ui-busy', present);
    document.addEventListener('transfer-state-changed', present);
    document.addEventListener('close', present, true);
    download.addEventListener('click', openDownload);
    later.addEventListener('click', deferUpdate);
    dialog.addEventListener('cancel', preventCancel);
    view.addEventListener('beforeunload', dispose);
    return {
      offer(result, { force = false } = {}) {
        if (disposed || (quiet && !force) || result?.updateAvailable !== true || !result.latestVersion || !result.currentVersion || !result.downloadUrl) return false;
        pending = {
          currentVersion: String(result.currentVersion), latestVersion: String(result.latestVersion), downloadUrl: String(result.downloadUrl),
          systemLabel: String(result.systemLabel || ''), assetName: String(result.assetName || ''),
          releaseNotes: typeof result.releaseNotes === 'string' ? result.releaseNotes.trim() : '',
          downloadMatched: result.downloadMatched === true && Boolean(result.assetName),
        };
        message.textContent = '';
        if (dialog.open) display(); else present();
        return true;
      },
      present, dispose,
    };
  }
  return { create };
});
