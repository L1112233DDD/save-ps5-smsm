'use strict';
// Save PS5 SMSM — "Add a ready-made save" screen (uses globals from my_saves.js).
(() => {
  const card = document.getElementById('smsmReadyCard');
  const dialog = document.getElementById('smsmReadyDialog');
  if (!card || !dialog || !window.saveEditor?.readyPlan) return;
  const $ = id => document.getElementById(id);
  const drop = $('smsmReadyDrop');
  let plan = null;

  const clean = error => String(error?.message || error || '')
    .replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');

  const KIND = { decrypted: 'مفكوكة', encrypted: 'مشفّرة' };

  // ── progress bar ──
  const bar = $('smsmReadyProgress');
  function progress(percent, label, busy = false) {
    bar.hidden = false;
    drop.hidden = true;
    bar.classList.toggle('busy', busy);
    const value = Math.max(0, Math.min(100, Math.round(percent)));
    $('smsmReadyProgressFill').style.width = busy ? '' : `${value}%`;
    $('smsmReadyProgressPercent').textContent = busy ? '' : `${value}%`;
    if (label) $('smsmReadyProgressLabel').textContent = label;
    bar.setAttribute('aria-valuenow', String(value));
  }
  function progressDone() { bar.hidden = true; drop.hidden = false; bar.classList.remove('busy'); }
  window.saveEditor.onEvent?.(event => {
    if (event.type === 'smsm-progress' && !bar.hidden) progress(event.percent, event.label);
  });

  function show(summary) {
    plan = summary;
    $('smsmReadyGame').textContent = summary.gameName && summary.gameName !== summary.titleId
      ? `${summary.gameName} (${summary.titleId})` : summary.titleId;
    const list = $('smsmReadyList');
    list.replaceChildren(...summary.items.map(item => {
      const row = document.createElement('li');
      const name = document.createElement('bdi');
      name.textContent = item.name;
      const memory = item.name.toLowerCase() === 'sdimg_sce_sdmemory';
      row.append(name, document.createTextNode(` — ${memory ? 'ملف الحفظ الحالي، ' : ''}${KIND[item.kind]}، ${item.replaces ? 'تبدّل نسختك (ناخذ نسخة احتياطية أول)' : 'تنضاف جديدة'}`));
      return row;
    }));
    const warnings = $('smsmReadyWarnings');
    warnings.replaceChildren(...summary.warnings.map(text => {
      const p = document.createElement('p');
      p.textContent = `⚠ ${text}`;
      return p;
    }));
    warnings.hidden = !summary.warnings.length;
    const select = $('smsmReadyTarget');
    select.replaceChildren(...summary.targets.map(target => new Option(`المستخدم: ${target.owner}`, target.id)));
    $('smsmReadyTargetRow').hidden = summary.targets.length < 2;
    const accounts = window.SmsmAccounts?.get() || { accounts: [], chosenId: '' };
    const accountSelect = $('smsmReadyAccount');
    accountSelect.replaceChildren(new Option('حسابي (نفس حساب تخزينتي الأصلية)', ''),
      ...accounts.accounts.map(account => new Option(account.name || account.id, account.id)));
    accountSelect.value = accounts.chosenId || '';
    $('smsmReadyAccountRow').hidden = !accounts.accounts.length;
    $('smsmReadyResult').hidden = true;
    $('smsmReadyPlanBox').hidden = false;
    $('smsmReadyStart').hidden = false;
    $('smsmReadyGoUpload').hidden = true;
    $('smsmReadyClose').textContent = 'إلغاء';
    if (!dialog.open) dialog.showModal();
  }

  async function open(source) {
    if (!source) return;
    await runMyOperation(async () => {
      myStatus('أفحص التخزينة الجاهزة…');
      progress(0, 'أفحص التخزينة وأفرز ملفاتها…', true);
      try { const summary = await window.saveEditor.readyPlan(source); progressDone(); show(summary); myStatus('راجع الملخص واضغط «ابدأ».'); }
      catch (error) { progressDone(); myStatus(clean(error)); myLog(`Error: ${clean(error)}`); }
    });
  }

  async function start() {
    if (!plan) return;
    const current = plan;
    $('smsmReadyStart').hidden = true;
    dialog.close();
    const result = await runMyOperation(async () => {
      myStatus('أبدأ… لا تقفل البرنامج.');
      progress(0, 'أبدأ…');
      card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      try {
        return await window.saveEditor.readyApply({ planId: current.planId, entryId: $('smsmReadyTarget').value, accountId: $('smsmReadyAccount').value, ...saveJobOptions() });
      } catch (error) {
        myStatus(clean(error)); myLog(`Error: ${clean(error)}`);
        return null;
      }
    });
    plan = null;
    if (!result) { progressDone(); return; }
    progress(100, 'خلصت ✓');
    try { await window.SmsmAccounts?.learn(result); } catch {}
    const linkedName = window.SmsmAccounts?.nameOf(result.accountId) || result.accountId;
    setTimeout(progressDone, 4000);
    try { await refreshMySaves(); } catch {}
    myStatus(`خلصت! ${result.done.length} تخزينة جاهزة. روح «رفع» وارفعها للجهاز.`);
    for (const item of result.done) myLog(`${item.name}: ${item.replaced ? `replaced (backup: ${item.backup})` : 'added'}`);
    $('smsmReadyPlanBox').hidden = true;
    $('smsmReadyResult').textContent = `تمّت ${result.done.length} تخزينة وربطناها على «${linkedName}». نسخك القديمة محفوظة احتياط. الحين روح «رفع» واختر اللعبة وارفعها للبلايستيشن.`;
    $('smsmReadyResult').hidden = false;
    $('smsmReadyGoUpload').hidden = false;
    $('smsmReadyClose').textContent = 'تمام';
    dialog.showModal();
  }

  $('smsmReadyZipBtn').addEventListener('click', async () => open(await window.saveEditor.readyChoose('zip')));
  $('smsmReadyFolderBtn').addEventListener('click', async () => open(await window.saveEditor.readyChoose('folder')));
  $('smsmReadyStart').addEventListener('click', start);
  $('smsmReadyClose').addEventListener('click', () => {
    if (plan) window.saveEditor.readyCancel(plan.planId).catch(() => {});
    plan = null;
    dialog.close();
  });
  $('smsmReadyGoUpload').addEventListener('click', () => {
    dialog.close();
    document.querySelector('.nav-item[data-page="upload"]')?.click();
  });

  const isFiles = event => Array.from(event.dataTransfer?.types || []).includes('Files');
  for (const type of ['dragenter', 'dragover']) {
    drop.addEventListener(type, event => {
      if (!isFiles(event)) return;
      event.preventDefault(); event.stopPropagation();
      drop.classList.add('drag-active');
      event.dataTransfer.dropEffect = 'copy';
    });
  }
  drop.addEventListener('dragleave', event => { if (!drop.contains(event.relatedTarget)) drop.classList.remove('drag-active'); });
  drop.addEventListener('drop', event => {
    if (!isFiles(event)) return;
    event.preventDefault(); event.stopPropagation();
    drop.classList.remove('drag-active');
    const files = Array.from(event.dataTransfer.files || []);
    if (files.length !== 1 || !files[0].path) { myStatus('اسحب ملف واحد أو مجلد واحد بس.'); return; }
    void open(files[0].path);
  });
})();
