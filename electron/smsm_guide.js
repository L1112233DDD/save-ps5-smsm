'use strict';
// Save PS5 SMSM — first-run step-by-step guide in plain Arabic. Shows on the
// first launch and any time from the "الخطوات" button in the top bar.
(function smsmGuide() {
  const SEEN = 'smsm.guideSeen';
  const STEP = 'smsm.guideStep';
  const PATH = 'الإعدادات ← النظام ← برنامج النظام ← نقل البيانات';
  const go = page => document.querySelector(`.nav-item[data-page="${page}"]`)?.click();
  const press = id => { const button = document.getElementById(id); if (button && !button.disabled) button.click(); return Boolean(button && !button.disabled); };

  const STEPS = [
    {
      title: 'أهلاً فيك 👋',
      body: ['هذا الدليل يمشي معك خطوة خطوة لين تنقل تخزيناتك بسهولة.',
        'كل خطوة فيها زر يوديك للمكان الصح. تقدر ترجع للدليل أي وقت من زر «الخطوات» فوق.'],
    },
    {
      title: 'الخطوة 1: نفس الشبكة',
      body: ['خلّ البلايستيشن والكمبيوتر على نفس الواي فاي (نفس الراوتر).',
        'شغّل البلايستيشن وخلّه على الشاشة الرئيسية.'],
    },
    {
      title: 'الخطوة 2: دوّر على البلايستيشن',
      body: ['اضغط الزر تحت، والبرنامج يدوّر على البلايستيشن حقك في البيت.',
        'لما يطلع جهازك في القائمة اختاره.'],
      action: ['دوّر على البلايستيشن الحين', () => { go('console'); setTimeout(() => press('discoverBtn'), 150); }],
    },
    {
      title: 'الخطوة 3: اربط البلايستيشن (مرة وحدة بس)',
      body: ['اضغط «اربط البلايستيشن الحين» تحت.',
        `بعدين في البلايستيشن روح: ${PATH}، واضغط «متابعة».`,
        'اختر «GarlicTransfer Pairing» من القائمة.',
        'لو طلع لك «تعذّر نقل البيانات» هذا عادي ✓ انتظر لين البرنامج يقول إن الربط تم، وارجع للشاشة الرئيسية.'],
      action: ['اربط البلايستيشن الحين', () => { go('console'); setTimeout(() => { if (!press('pairBtn')) window.alert('دوّر على البلايستيشن واختاره أول (الخطوة 2)، بعدين اضغط هنا مرة ثانية.'); }, 150); }],
    },
    {
      title: 'الخطوة 4: فعّل البرنامج (مرة وحدة بس)',
      body: ['عشان البرنامج يقدر يفك ويشفّر التخزينات لازم تفعّله.',
        'اضغط الزر تحت، بيفتح لك المتصفح، سجّل دخول ووافق، وارجع للبرنامج.'],
      action: ['فعّل البرنامج الحين', () => { go('settings'); setTimeout(() => press('authorizeDeviceBtn'), 150); }],
    },
    {
      title: 'الخطوة 5: نزّل تخزيناتك للكمبيوتر',
      body: ['روح صفحة «من PS5 للكمبيوتر» واضغط «تصفح تخزينات الجهاز».',
        'البلايستيشن ممكن يطلب منك تضغط زر التشغيل لين يصفّر — سوّها وخلّك على الشاشة الرئيسية.',
        'اختر اللعبة ونزّل تخزينتها. هذي تصير «تخزينتك الأصلية» اللي ناخذ منها حسابك.'],
      action: ['روح لصفحة التنزيل', () => go('download')],
    },
    {
      title: 'الخطوة 6: أضف تخزينة جاهزة',
      body: ['من فوق اختر «الحساب» اللي تبي تنربط عليه التخزينة (أو خلّه «تلقائي»).',
        'روح «الملفات المحلية» واضغط «إضافة تخزينة جاهزة»، واختر الملف أو المجلد.',
        'البرنامج يسوي كل شي لحاله وياخذ نسخة احتياطية من القديمة.'],
      action: ['روح للملفات المحلية', () => go('library')],
    },
    {
      title: 'الخطوة 7: ارفعها للبلايستيشن',
      body: ['لو اللعبة فيها تخزينة قديمة بنفس الاسم، احذفها من البلايستيشن أول.',
        'روح صفحة «من الكمبيوتر للـ PS5» واختر التخزينة واضغط رفع.',
        `في البلايستيشن روح: ${PATH} واختر «Save PS5 SMSM» وكمّل الخطوات اللي تطلع.`,
        'خلاص! افتح اللعبة واستمتع 🎮'],
      action: ['روح لصفحة الرفع', () => go('upload')],
    },
  ];

  const dialog = document.createElement('dialog');
  dialog.id = 'smsmGuideDialog';
  dialog.className = 'modal smsm-guide-modal';
  dialog.setAttribute('data-i18n-skip', '');
  dialog.setAttribute('aria-labelledby', 'smsmGuideTitle');
  dialog.innerHTML = `
    <div class="smsm-guide-dots" aria-hidden="true"></div>
    <h2 id="smsmGuideTitle"></h2>
    <ul id="smsmGuideBody" class="smsm-guide-body"></ul>
    <button id="smsmGuideAction" class="btn-primary smsm-guide-action" type="button"></button>
    <label class="checkbox smsm-guide-hide"><input id="smsmGuideHide" type="checkbox"> لا تطلّع الدليل لحاله مرة ثانية</label>
    <div class="modal-actions">
      <button id="smsmGuideNext" class="btn-primary" type="button">التالي</button>
      <button id="smsmGuideBack" type="button">السابق</button>
      <button id="smsmGuideClose" type="button">سكّر</button>
    </div>`;
  document.body.append(dialog);
  const $ = id => dialog.querySelector(`#${id}`);
  let index = 0;

  const store = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
  const read = key => { try { return localStorage.getItem(key); } catch { return null; } };

  function render() {
    const step = STEPS[index];
    $('smsmGuideTitle').textContent = step.title;
    $('smsmGuideBody').replaceChildren(...step.body.map(text => { const li = document.createElement('li'); li.textContent = text; return li; }));
    const action = $('smsmGuideAction');
    action.hidden = !step.action;
    if (step.action) action.textContent = step.action[0];
    $('smsmGuideBack').disabled = index === 0;
    $('smsmGuideNext').textContent = index === STEPS.length - 1 ? 'خلصت ✓' : 'التالي';
    dialog.querySelector('.smsm-guide-dots').replaceChildren(...STEPS.map((_, i) => {
      const dot = document.createElement('span');
      dot.className = i === index ? 'on' : i < index ? 'done' : '';
      return dot;
    }));
    store(STEP, String(index));
  }

  function open(from = 0) {
    index = Math.min(Math.max(0, from), STEPS.length - 1);
    $('smsmGuideHide').checked = read(SEEN) === '1';
    render();
    if (!dialog.open) { if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', ''); }
  }
  function close() {
    store(SEEN, $('smsmGuideHide').checked ? '1' : read(SEEN) === '1' ? '1' : '0');
    if (dialog.open) { if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open'); }
  }

  $('smsmGuideNext').addEventListener('click', () => {
    if (index === STEPS.length - 1) { $('smsmGuideHide').checked = true; close(); return; }
    index++; render();
  });
  $('smsmGuideBack').addEventListener('click', () => { if (index > 0) { index--; render(); } });
  $('smsmGuideClose').addEventListener('click', close);
  $('smsmGuideHide').addEventListener('change', () => store(SEEN, $('smsmGuideHide').checked ? '1' : '0'));
  // The action leaves the dialog so the user can do the step; "الخطوات" brings them back here.
  $('smsmGuideAction').addEventListener('click', () => {
    const step = STEPS[index];
    close();
    step.action?.[1]();
  });

  const button = document.createElement('button');
  button.id = 'smsmGuideBtn';
  button.type = 'button';
  button.className = 'smsm-guide-btn';
  button.setAttribute('data-i18n-skip', '');
  button.textContent = '📋 الخطوات';
  button.title = 'دليل خطوة بخطوة: كيف تربط البلايستيشن وتنقل التخزينات';
  button.addEventListener('click', () => open(Number(read(STEP)) || 0));
  (document.querySelector('.sidebar-footer') || document.body).append(button);

  window.SmsmGuide = { open };
  const automated = /jsdom/i.test(navigator.userAgent || '') || navigator.webdriver;
  // The easy mode (smsm_easy.js) explains each step itself, so the guide only opens by itself in the advanced mode.
  const easyMode = () => read('smsm.easyMode') !== '0';
  if (!automated && read(SEEN) !== '1') setTimeout(() => { if (!easyMode() && !document.querySelector('dialog[open]')) open(Number(read(STEP)) || 0); }, 1200);
})();
