'use strict';
// Save PS5 SMSM — a short plain-Arabic explanation (ⓘ) next to every option,
// and a "simple mode" that hides the options most people never need.
(() => {
  // [element id, explanation, where to put the ⓘ: 'after' the element or 'label' end]
  const HELP = [
    // Accounts
    ['#smsmAccountSelect', 'تختار الحساب اللي تنربط عليه أي تخزينة جاهزة تضيفها. «تلقائي» يعني نفس حساب تخزينتك الأصلية.', 'label'],
    ['#smsmUserQuick', 'تختار مستخدم البلايستيشن وتطلع لك تخزيناته على طول بدون بحث.', 'label'],
    // Nav
    ['[data-page="console"]', 'هنا تدوّر على البلايستيشن حقك في البيت وتربطه بالبرنامج. أول خطوة دايم.'],
    ['[data-page="download"]', 'تنزّل تخزينات الألعاب من البلايستيشن للكمبيوتر.'],
    ['[data-page="upload"]', 'ترجّع التخزينات من الكمبيوتر للبلايستيشن.'],
    ['[data-page="library"]', 'تخزيناتك اللي في الكمبيوتر. منها تضيف تخزينة جاهزة أو تعدّل تخزينة.'],
    ['[data-page="settings"]', 'الإعدادات: اللغة، وتفعيل البرنامج، والخيارات المتقدمة.'],
    // Console page
    ['#discoverBtn', 'يدوّر على أجهزة البلايستيشن اللي على نفس شبكة الواي فاي. لازم يكون الجهاز شغّال.'],
    ['#transferConsoleHost', 'هذا الجهاز اللي بتنقل منه أو له. اختره من الجدول فوق.', 'label'],
    ['#networkRefresh', 'يتأكد إن الكمبيوتر والبلايستيشن يشوفون بعض على الشبكة.'],
    ['#firewallHelperBtn', 'لو البرنامج ما لقى الجهاز أو النقل وقف، اضغط هنا عشان ويندوز يسمح للبرنامج بالشبكة.'],
    ['#manualHost', 'لو البحث ما لقى جهازك، اكتب رقم الجهاز (IP) بنفسك. تلقاه في البلايستيشن: الإعدادات ← الشبكة ← حالة الاتصال.', 'label'],
    ['#manualConnectBtn', 'يتصل بالرقم اللي كتبته.'],
    ['#pairBtn', 'يربط البرنامج بالبلايستيشن مرة وحدة. بيطلع لك رقم في الجهاز تكتبه هنا.'],
    ['#rememberPairingLabel', 'لو شغّلته، البرنامج يتذكر الربط وما يطلب منك تربط كل مرة.'],
    // Download
    ['#downloadBtn', 'يفتح «نقل البيانات» في البلايستيشن ويعرض لك تخزيناتك. اتبع التعليمات اللي تطلع في الجهاز.'],
    ['#saveSearch', 'اكتب اسم اللعبة عشان تلقاها بسرعة.', 'label'],
    ['#downloadSelectedBtn', 'ينزّل التخزينات اللي حددتها للكمبيوتر.'],
    // Upload
    ['#uploadBtn', 'يجهز الرفع: تختار التخزينات اللي تبي ترجعها للبلايستيشن.'],
    ['#userSelect', 'اختر حسابك في البلايستيشن اللي تبي التخزينة تروح له.', 'label'],
    ['#confirmUploadBtn', 'يبدأ يرسل التخزينات للبلايستيشن. لا تطفي الجهاز لين يخلص.'],
    // Library
    ['#smsmReadyZipBtn', 'اختر ملف التخزينة المضغوط اللي وصلك (ZIP). البرنامج يفرز اللي يحتاجه لحاله.'],
    ['#smsmReadyFolderBtn', 'لو التخزينة عندك مجلد مو ملف مضغوط، اختر المجلد هنا.'],
    ['#localUserSelect', 'تختار تخزينات أي حساب تبي تشوف.', 'label'],
    ['#refreshMySavesBtn', 'يحدّث القائمة لو أضفت تخزينات جديدة.'],
    ['#decryptExternalBtn', 'يفك تشفير تخزينة عشان تشوف ملفاتها أو تعدلها.'],
    ['#encryptExternalBtn', 'عندك تخزينة مفكوكة وتبي تشفرها على حسابك؟ اختارها هنا.'],
    ['#mySaveDecryptBtn', 'يفك تشفير التخزينة عشان تعدّل ملفاتها.'],
    ['#uploadSaveBtn', 'يرسل هذي التخزينة للبلايستيشن.'],
    ['#saveMoreBtn', 'خيارات زيادة: تصدير، تبديل، تغيير الحساب أو المنطقة.'],
    ['#encryptSaveBtn', 'بعد ما تعدّل، اضغط هنا عشان يرجع يشفّرها ويحفظها.'],
    ['#uploadEncryptedBtn', 'يرسل التخزينة المشفّرة للبلايستيشن.'],
    ['#useCurrentAccountId', 'خلّه مفعّل عشان التخزينة تبقى على نفس الحساب. شيله لو تبي تحطها على حساب ثاني.', 'label'],
    // Settings
    ['#uiLanguage', 'لغة البرنامج.', 'label'],
    ['#authorizeDeviceBtn', 'لازم تفعّل البرنامج مرة وحدة عشان يقدر يفك ويشفّر التخزينات. يفتح لك موقع تسجل فيه دخول.'],
    ['#useRemoteOracle', 'خلّه مفعّل. معناه التشفير يصير عن طريق الإنترنت وما تحتاج جهاز مهكّر.', 'label'],
    ['#proxyUrl', 'اتركه فاضي. بس لو النت عندك يحجب الموقع تحط هنا عنوان بروكسي.', 'label'],
    ['#settingsSave', 'يحفظ الإعدادات.'],
    ['#updateCheckBtn', 'يشوف لو فيه نسخة أجدد من البرنامج.'],
    ['#smsmAdvancedToggle', 'لو شغّلته تطلع لك كل الخيارات (للمحترفين). خلّه مطفي عشان البرنامج يكون بسيط.', 'label'],
  ];

  // Shown only in advanced mode.
  const ADVANCED = [
    '#decryptExternalDropZone', '#encryptExternalDropZone', '#networkProperties', '#otherBlock',
    '#mySaveResignBtn', '#resignReRegionBtn', '#decryptExportBtn', '#reRegionBtn', '#addFilesBtn', '#exportDecryptedBtn',
    '#externalUploadControls', '#accountListDetails', 'label:has(> #cmpOracleHost)', '.cmp-worker', '#powerBtn', '#cmpCryptoNav', '#themeCryptoNav',
    'label:has(> #jbFirmwareLimit)', '#jbFirmwareHint',
    'label:has(> #serverUrl)', 'label:has(> #workerKey)', 'label:has(> #oracleHost)',
    'label:has(#metadata)', 'label:has(#output)', 'label:has(#assets)',
    'details:has(#discoveryPort)', '.card:has(> label > #proxyUrl)', '#settingsPage .card:has(#metadata)',
  ];

  const KEY = 'smsm.advanced';
  let advanced = false;
  try { advanced = localStorage.getItem(KEY) === '1'; } catch {}

  // ── bubble ──
  const bubble = document.createElement('div');
  bubble.className = 'smsm-help-bubble';
  bubble.setAttribute('role', 'tooltip');
  bubble.setAttribute('data-i18n-skip', '');
  bubble.dir = 'rtl';
  bubble.hidden = true;
  document.body.append(bubble);
  let owner = null;

  function hide() { bubble.hidden = true; owner = null; }
  function showFor(button) {
    if (owner === button && !bubble.hidden) { hide(); return; }
    owner = button;
    bubble.textContent = button.dataset.help;
    bubble.hidden = false;
    const box = button.getBoundingClientRect();
    const width = Math.min(300, window.innerWidth - 24);
    bubble.style.maxWidth = `${width}px`;
    const left = Math.max(12, Math.min(box.left + box.width / 2 - width / 2, window.innerWidth - width - 12));
    bubble.style.left = `${left}px`;
    const below = box.bottom + 8;
    bubble.style.top = `${below}px`;
    const height = bubble.offsetHeight;
    if (below + height > window.innerHeight - 8) bubble.style.top = `${Math.max(8, box.top - height - 8)}px`;
  }
  document.addEventListener('click', event => {
    const button = event.target.closest?.('.smsm-info');
    if (button) { event.preventDefault(); event.stopPropagation(); showFor(button); return; }
    if (!bubble.contains(event.target)) hide();
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') hide();
    const button = event.target.closest?.('.smsm-info');
    if (button && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); showFor(button); }
  });
  window.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);

  function infoButton(text) {
    const button = document.createElement('span');
    button.className = 'smsm-info';
    button.textContent = 'i';
    button.tabIndex = 0;
    button.setAttribute('role', 'button');
    button.setAttribute('aria-label', 'شرح');
    button.setAttribute('data-i18n-skip', '');
    button.dataset.help = text;
    button.title = text;
    return button;
  }

  function attach() {
    for (const [selector, text, where] of HELP) {
      for (const element of document.querySelectorAll(selector.startsWith('[') || selector.startsWith('#') ? selector : `#${selector}`)) {
        if (element.matches('.nav-item')) {
          // Tab labels are read by the layout code, so tabs get a hover hint instead of an ⓘ.
          element.title = text;
          continue;
        }
        if (element.smsmInfo?.isConnected) continue;
        const button = infoButton(text);
        element.smsmInfo = button;
        const label = where === 'label' ? element.closest('label') : null;
        if (label) {
          const host = label.querySelector(':scope > .smsm-label-text') || label;
          // Put the ⓘ right after the label's own text, before the field.
          const firstField = [...label.childNodes].find(node => node.nodeType === 1 && node !== button && node.matches('input, select, span.file-row, textarea'));
          if (firstField && host === label) label.insertBefore(button, firstField);
          else host.append(button);
        } else {
          element.insertAdjacentElement('afterend', button);
        }
      }
    }
  }

  // ── simple / advanced mode ──
  function addToggle() {
    const page = document.querySelector('#settingsPage .page-header');
    if (!page || document.getElementById('smsmAdvancedToggle')) return;
    const card = document.createElement('div');
    card.className = 'card smsm-mode-card';
    card.setAttribute('data-i18n-skip', '');
    card.innerHTML = '<label class="checkbox"><input id="smsmAdvancedToggle" type="checkbox"> إظهار الخيارات المتقدمة</label>'
      + '<p class="card-hint">البرنامج الحين في الوضع البسيط: يعرض بس الأشياء اللي تحتاجها. شغّل هذا لو تبي كل الخيارات.</p>';
    page.insertAdjacentElement('afterend', card);
    const toggle = card.querySelector('input');
    toggle.checked = advanced;
    toggle.addEventListener('change', () => {
      advanced = toggle.checked;
      try { localStorage.setItem(KEY, advanced ? '1' : '0'); } catch {}
      applyMode();
    });
  }

  function applyMode() {
    document.body.classList.toggle('smsm-simple', !advanced);
    for (const selector of ADVANCED) {
      let nodes = [];
      try { nodes = document.querySelectorAll(selector); } catch { continue; }
      for (const node of nodes) node.classList.add('smsm-advanced');
    }
    const hint = document.querySelector('.smsm-mode-card .card-hint');
    if (hint) hint.textContent = advanced
      ? 'كل الخيارات ظاهرة الحين. اطفيه عشان يرجع البرنامج بسيط.'
      : 'البرنامج الحين في الوضع البسيط: يعرض بس الأشياء اللي تحتاجها. شغّل هذا لو تبي كل الخيارات.';
  }

  addToggle();
  applyMode();
  attach();
  // Some controls are created or shown later; attach again when the page changes.
  let pending = 0;
  new MutationObserver(() => {
    if (pending) return;
    pending = setTimeout(() => { pending = 0; attach(); applyMode(); }, 50);
  }).observe(document.body, { childList: true, subtree: true });
})();
