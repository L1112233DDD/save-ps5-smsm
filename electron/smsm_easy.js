'use strict';
// Save PS5 SMSM — easy mode: big buttons that run a whole job by themselves.
// The app finds the PS5, picks what it can, and only asks the user for the
// few things it can't know, plus what to press on the PlayStation.
(function smsmEasy() {
  const bridge = () => window.SmsmEasyBridge;
  const MODE = 'smsm.easyMode';
  const LAST = 'smsm.easyLast';
  const DT_PATH = 'الإعدادات ← النظام ← برنامج النظام ← نقل البيانات';
  const store = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
  const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const lastUsed = () => { try { return JSON.parse(read(LAST) || '{}'); } catch { return {}; } };
  const remember = (key, value) => store(LAST, JSON.stringify({ ...lastUsed(), [key]: value }));

  // PS5 accounts (console users) read from the PlayStations. The same person
  // has a different user ID on each PS5, so the chosen account is kept by name.
  const USERS = 'smsm.easyUsers';
  const CHOSEN = 'smsm.easyUser';
  function knownUsers() {
    try {
      const list = JSON.parse(read(USERS) || '[]');
      return Array.isArray(list) ? list.filter(user => user && typeof user.name === 'string' && user.name) : [];
    } catch { return []; }
  }
  function rememberUsers(users) {
    const map = new Map(knownUsers().map(user => [user.name.toLowerCase(), user]));
    for (const user of users || []) {
      const name = String(user?.name || '').trim();
      if (name && name.toLowerCase() !== String(user.id).toLowerCase()) map.set(name.toLowerCase(), { name });
    }
    store(USERS, JSON.stringify([...map.values()]));
    renderAccounts();
  }
  const chosenUserName = () => String(read(CHOSEN) || '').toLowerCase();
  function chooseUserName(name) { store(CHOSEN, String(name || '').toLowerCase()); renderAccounts(); }
  // Users of every PlayStation the app has read before (their saved Transfer-Metadata).
  async function loadSavedUsers() {
    const root = bridge()?.profileRoot?.();
    if (!root || !window.smsmEasy?.consoleUsers) return;
    try { rememberUsers(await window.smsmEasy.consoleUsers(root)); } catch {}
  }
  // The chosen account among a PlayStation's users, if it's there.
  function chosenAmong(users) {
    const name = chosenUserName();
    return name ? users.find(user => String(user.name).toLowerCase() === name) || null : null;
  }
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  // ── Arabic text for errors from the transfer engine ──
  function arabicError(error) {
    const message = String(error?.message || error || '')
      .replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
    const known = [
      [/cancel/i, 'انلغت العملية.'],
      [/Transfer stopped/i, 'وقف النقل قبل ما يخلص.'],
      [/different PSN account/i, 'المستخدم اللي اخترته في الجهاز الثاني حسابه مختلف. شغّل «الأوراكل عن بعد» من الإعدادات عشان البرنامج يحوّل التخزينات لحسابه، أو اختر نفس الحساب.'],
      [/not on the receiving PS5/i, 'المستخدم مو موجود في الجهاز الثاني. جرّب «حدّث قائمة المستخدمين».'],
      [/Another transfer is running|busy/i, 'فيه عملية ثانية شغالة. خلّها تخلص أو ألغها أول.'],
      [/not paired|pair (this|it)|pairing/i, 'البلايستيشن مو مربوط. اربطه وجرّب مرة ثانية.'],
      [/timed out|timeout|ETIMEDOUT|EHOSTUNREACH|ECONNREFUSED/i, 'ما قدرت أوصل للبلايستيشن. تأكد إنه شغّال وعلى نفس الشبكة.'],
      [/oracle\] fetch failed|fetch failed/i, 'سيرفر فك التشفير ما رد. جرّب مرة ثانية بعد شوي.'],
      [/Unable to create output file|save_data::Encrypt failed|Decrypt failed/i, 'سيرفر garlicsaves فيه مشكلة الحين وما قدر يجهّز التخزينة. جرّب بعد شوي.'],
      [/original save not downloaded/i, 'ما لقيت تخزينتك الأصلية لهذي اللعبة في الكمبيوتر.'],
      [/authoriz/i, 'البرنامج مو مفعّل. فعّله من الإعدادات أول.'],
    ];
    const found = known.find(([pattern]) => pattern.test(message));
    return found ? found[1] : `صار خطأ: ${message || 'غير معروف'}`;
  }

  // ── Screen ──
  const root = el('div', 'smsm-easy');
  root.id = 'smsmEasy';
  root.setAttribute('data-i18n-skip', '');
  root.dir = 'rtl';
  root.hidden = true;
  root.innerHTML = `
    <header class="smsm-easy-top">
      <div class="smsm-easy-brand"><strong>Save PS5 SMSM</strong><span>الوضع السهل</span></div>
      <label class="smsm-easy-account" title="حساب البلايستيشن اللي البرنامج يثبّت عليه التخزينات">
        <span>👤 حساب السوني:</span>
        <select id="smsmEasyAccount"></select>
      </label>
      <button id="smsmEasyAdvanced" class="smsm-easy-ghost" type="button">⚙ الوضع المتقدم</button>
    </header>
    <section id="smsmEasyHome" class="smsm-easy-home">
      <h1>وش تبي تسوي؟</h1>
      <p class="smsm-easy-sub">اختر واحد، والبرنامج يسوي الباقي لحاله. بيقولك بس متى تضغط شي في البلايستيشن.</p>
      <div class="smsm-easy-cards"></div>
    </section>
    <section id="smsmEasyRun" class="smsm-easy-run" hidden>
      <div class="smsm-easy-run-head">
        <h2 id="smsmEasyTitle"></h2>
        <button id="smsmEasyStop" class="smsm-easy-ghost" type="button">إلغاء</button>
      </div>
      <ol id="smsmEasySteps" class="smsm-easy-steps"></ol>
      <div id="smsmEasyPanel" class="smsm-easy-panel" aria-live="polite"></div>
    </section>`;
  const $ = id => root.querySelector(`#${id}`);

  // Yes/no question in the app's own look (instead of a Windows box).
  const confirmBox = el('dialog', 'modal smsm-easy-confirm');
  confirmBox.setAttribute('data-i18n-skip', '');
  confirmBox.dir = 'rtl';
  confirmBox.innerHTML = `
    <h2 class="smsm-easy-confirm-title"></h2>
    <p class="smsm-easy-confirm-text"></p>
    <div class="smsm-easy-buttons">
      <button type="button" class="btn-primary smsm-easy-big" data-answer="yes"></button>
      <button type="button" class="smsm-easy-ghost smsm-easy-big" data-answer="no"></button>
    </div>`;
  let confirmAnswer = null;
  function askInApp(title, text, yes, no) {
    confirmBox.querySelector('.smsm-easy-confirm-title').textContent = title;
    confirmBox.querySelector('.smsm-easy-confirm-text').textContent = text;
    confirmBox.querySelector('[data-answer="yes"]').textContent = yes;
    const noButton = confirmBox.querySelector('[data-answer="no"]');
    noButton.textContent = no || '';
    noButton.hidden = !no;
    confirmAnswer?.(false);
    return new Promise(resolve => {
      confirmAnswer = resolve;
      if (!confirmBox.open) confirmBox.showModal();
      (no ? noButton : confirmBox.querySelector('[data-answer="yes"]')).focus();
    });
  }
  confirmBox.addEventListener('click', event => {
    const answer = event.target.closest?.('[data-answer]')?.dataset.answer;
    if (!answer) return;
    confirmBox.close();
    confirmAnswer?.(answer === 'yes');
    confirmAnswer = null;
  });
  confirmBox.addEventListener('cancel', () => { confirmAnswer?.(false); confirmAnswer = null; });

  const back = el('button', 'smsm-easy-back', '⭐ الوضع السهل');
  back.type = 'button';
  back.id = 'smsmEasyBack';
  back.setAttribute('data-i18n-skip', '');
  back.hidden = true;

  function setMode(easy) {
    store(MODE, easy ? '1' : '0');
    root.hidden = !easy;
    back.hidden = easy;
    document.body.classList.toggle('smsm-easy-on', easy);
  }

  // ── Wizard pieces ──
  let running = null; // { cancelled }
  let stepNodes = [];

  function setSteps(names) {
    stepNodes = names.map(name => {
      const item = el('li', 'pending');
      item.append(el('span', 'smsm-easy-dot'), el('span', 'smsm-easy-step-name', name));
      return item;
    });
    $('smsmEasySteps').replaceChildren(...stepNodes);
  }
  function step(index, state = 'active') {
    stepNodes.forEach((node, i) => {
      if (i < index && !node.classList.contains('error')) node.className = 'done';
      if (i === index) node.className = state;
    });
  }
  function checkCancelled() { if (running?.cancelled) throw new Error('cancelled'); }

  // Show text, an optional PS5 instruction box, and wait (when asked) for a click.
  // Text typed in a panel's field (e.g. a number plate), read after the panel answers.
  let panelField = '';
  const HEX = /^#[0-9a-f]{6}$/i;
  function panel({ text = [], ps5 = [], spinner = false, buttons = [], options = [], stacked = false, games = [], gamesClass = '', sections = [], note = '', side = null, rows = [], onRow = null,
    preview = null, field = null } = {}) {
    checkCancelled();
    const box = $('smsmEasyPanel');
    const nodes = [];
    // A vehicle preview: its picture on a glow of its paint, with colour chips and a few lines under it.
    if (preview) {
      const card = el('div', 'smsm-easy-preview');
      const stage = el('div', 'smsm-easy-preview-stage');
      if (HEX.test(preview.glow || '')) stage.style.setProperty('--glow', preview.glow);
      if (HEX.test(preview.neon || '')) stage.style.setProperty('--neon', preview.neon);
      if (/^gta5\/[a-z0-9_]+\.webp$/i.test(preview.image || '')) {
        const picture = el('img');
        picture.src = preview.image;
        picture.alt = '';
        picture.addEventListener('error', () => picture.remove());
        stage.append(picture);
      }
      if (preview.plate) stage.append(el('span', 'smsm-easy-plate', preview.plate));
      card.append(stage);
      const chips = el('div', 'smsm-easy-chips');
      for (const chip of preview.chips || []) {
        const item = el('span', 'smsm-easy-chip');
        const dot = el('i');
        if (HEX.test(chip.hex || '')) dot.style.background = chip.hex;
        item.append(dot, el('span', '', chip.label));
        chips.append(item);
      }
      if (chips.childElementCount) card.append(chips);
      for (const line of preview.lines || []) card.append(el('p', 'smsm-easy-preview-line', line));
      nodes.push(card);
    }
    for (const line of [].concat(text)) nodes.push(el('p', 'smsm-easy-text', line));
    if (spinner) {
      nodes.push(el('div', 'smsm-easy-spinner'));
      const live = el('p', 'smsm-easy-progress', '');
      live.id = 'smsmEasyProgress';
      nodes.push(live);
    }
    // A guide: headed boxes with a list of lines each (e.g. how to get the platinum).
    for (const section of sections) {
      const box = el('div', 'smsm-easy-guide');
      if (section.head) box.append(el('strong', '', section.head));
      const list = el('ul');
      for (const line of [].concat(section.lines || [])) list.append(el('li', '', line));
      box.append(list);
      const pictures = [].concat(section.images || []).filter(src => /^guides\/[a-z0-9_-]+\.(?:jpg|png|webp)$/i.test(src));
      if (pictures.length) {
        const row = el('div', 'smsm-easy-guide-images');
        for (const src of pictures) {
          const picture = el('img');
          picture.src = src;
          picture.alt = '';
          picture.addEventListener('error', () => picture.remove());
          row.append(picture);
        }
        box.append(row);
      }
      // Buttons that open a video or guide page in the browser.
      const links = [].concat(section.links || []).filter(link => link && /^https:\/\//.test(link.url || ''));
      if (links.length) {
        const row = el('div', 'smsm-easy-guide-links');
        for (const link of links) {
          const button = el('button', 'smsm-easy-ghost', link.label || '▶️ شوف المقطع');
          button.type = 'button';
          button.addEventListener('click', () => { void window.smsmEasy.openLink?.(link.url); });
          row.append(button);
        }
        box.append(row);
      }
      nodes.push(box);
    }
    if (ps5.length) {
      const ps = el('div', 'smsm-easy-ps5');
      ps.append(el('strong', '', '🎮 في البلايستيشن:'));
      const list = el('ol');
      for (const line of ps5) list.append(el('li', '', line));
      ps.append(list);
      nodes.push(ps);
    }
    if (note) nodes.push(el('p', 'smsm-easy-note', note));
    panelField = field ? String(field.value || '') : '';
    if (field) {
      const label = el('label', 'smsm-easy-field');
      const input = el('input');
      input.type = 'text';
      input.maxLength = field.max || 20;
      input.value = panelField;
      input.dir = 'ltr';
      input.addEventListener('input', () => { panelField = input.value; });
      label.append(el('strong', '', field.label || ''), input);
      nodes.push(label);
    }
    let answer = null;
    const waiting = new Promise((resolve, reject) => { answer = { resolve, reject }; });
    // Game cards: cover picture (or the game's name when there is none) + name.
    if (games.length) {
      const grid = el('div', `smsm-easy-games${gamesClass ? ` ${gamesClass}` : ''}`);
      for (const game of games) {
        const button = el('button', 'smsm-easy-game');
        button.type = 'button';
        const art = el('span', 'smsm-easy-cover');
        const image = /^[a-z0-9_-]+\.(?:jpg|png|webp)$/i.test(game.cover || '') ? `covers/${game.cover}`
          : /^weapons\/(?:[a-z0-9_-]+\.svg|dl2\/[a-z0-9-]+\.jpg)$/i.test(game.image || '') || /^gta5\/(?:wheels\/|weapons\/|people\/)?[a-z0-9_-]+\.webp$/i.test(game.image || '') || /^gta5\/plates\/\d+\.svg$/.test(game.image || '') ? game.image : '';
        if (image) {
          const picture = el('img');
          picture.src = image;
          picture.alt = '';
          picture.addEventListener('error', () => { picture.remove(); art.textContent = game.label; art.classList.add('empty'); });
          art.append(picture);
        } else {
          art.textContent = game.label;
          art.classList.add('empty');
        }
        button.append(art, el('strong', '', game.label));
        if (game.detail) button.append(el('span', '', game.detail));
        if (game.selected) button.classList.add('selected');
        button.addEventListener('click', () => answer.resolve(game.value));
        grid.append(button);
      }
      nodes.push(grid);
    }
    if (options.length) {
      const grid = el('div', `smsm-easy-options${stacked ? ' stacked' : ''}`);
      for (const option of options) {
        const button = el('button', `smsm-easy-option${option.primary ? ' primary' : ''}${HEX.test(option.swatch || '') ? ' swatch' : ''}`);
        button.type = 'button';
        button.disabled = Boolean(option.disabled);
        if (HEX.test(option.swatch || '')) button.style.setProperty('--swatch', option.swatch);
        button.append(el('strong', '', option.label));
        if (option.detail) button.append(el('span', '', option.detail));
        button.addEventListener('click', () => answer.resolve(option.value));
        grid.append(button);
      }
      nodes.push(grid);
    }
    // Editable amounts: one row per item (name, what you have, new amount). Changes go to onRow.
    for (const group of rows) {
      const box = el('div', 'smsm-easy-rows');
      if (group.head) box.append(el('strong', 'smsm-easy-rows-head', group.head));
      for (const item of group.items || []) {
        const line = el('label', `smsm-easy-row${item.value != null ? ' changed' : ''}`);
        const input = el('input');
        input.type = 'number';
        input.min = '1';
        input.max = String(item.max || 999);
        input.value = String(item.value ?? item.amount);
        const update = () => {
          let value = Math.round(Number(input.value));
          if (!Number.isFinite(value) || value < 1) value = 1;
          if (value > (item.max || 999)) value = item.max || 999;
          input.value = String(value);
          const changed = value !== item.amount;
          line.classList.toggle('changed', changed);
          onRow?.(item.id, changed ? value : null);
        };
        input.addEventListener('change', update);
        const most = el('button', 'smsm-easy-ghost', `${item.max || 999}`);
        most.type = 'button';
        most.title = 'أقصى عدد';
        most.addEventListener('click', event => { event.preventDefault(); input.value = String(item.max || 999); update(); });
        line.append(el('strong', '', item.label), el('span', '', `عندك ${item.amount}`), input, most);
        box.append(line);
      }
      nodes.push(box);
    }
    if (buttons.length) {
      const row = el('div', 'smsm-easy-buttons');
      for (const item of buttons) {
        const button = el('button', item.primary ? 'btn-primary smsm-easy-big' : 'smsm-easy-ghost', item.label);
        button.type = 'button';
        button.addEventListener('click', () => answer.resolve(item.value));
        row.append(button);
      }
      nodes.push(row);
    }
    if (side) {
      // Sections menu on the right; the chosen section's content beside it.
      const nav = el('nav', 'smsm-easy-side');
      for (const item of side.items || []) {
        const button = el('button', `smsm-easy-side-item${item.active ? ' active' : ''}${item.primary ? ' primary' : ''}`);
        button.type = 'button';
        button.disabled = Boolean(item.disabled);
        button.append(el('span', '', item.label));
        if (item.badge) button.append(el('em', '', String(item.badge)));
        button.addEventListener('click', () => answer.resolve(`side:${item.value}`));
        nav.append(button);
      }
      const main = el('div', 'smsm-easy-main');
      main.append(...nodes);
      const split = el('div', 'smsm-easy-split');
      split.append(nav, main);
      box.replaceChildren(split);
    } else {
      box.replaceChildren(...nodes);
    }
    if (running) running.answer = answer;
    return waiting;
  }
  const ask = (text, options, extra = {}) => panel({ text, options, ...extra });
  const tell = (text, extra = {}) => { void panel({ text, spinner: true, ...extra }).catch(() => {}); };
  // Live progress under the spinner: what the server is doing (queue, working, download) and which step.
  const serverWords = message => {
    const text = String(message || '');
    const queued = text.match(/queued at position (\d+) of (\d+)/i);
    if (queued) return `⏳ تنتظر دورها في السيرفر (${queued[1]} من ${queued[2]})`;
    if (/^(?:decrypt|encrypt|resign): queued/i.test(text)) return '⏳ تنتظر دورها في السيرفر';
    if (/^(?:decrypt|encrypt|resign): running/i.test(text)) return '⚙️ السيرفر يشتغل عليها';
    if (/^Uploading/i.test(text)) return '⬆️ أرفعها للسيرفر';
    if (/^Downloading the result/i.test(text)) return '⬇️ أنزّل النتيجة من السيرفر';
    if (/ready to edit|save is ready/i.test(text)) return '✓ جاهزة';
    return '';
  };
  window.saveEditor?.onEvent?.(event => {
    const live = document.getElementById('smsmEasyProgress');
    if (!live) return;
    const words = event.type === 'smsm-progress' ? String(event.label || '') : event.type === 'status' ? serverWords(event.message) : '';
    if (words) live.textContent = words;
  });

  async function run(title, steps, job) {
    if (running) return;
    const api = bridge();
    if (!api) { await askInApp('لحظة…', 'البرنامج لسا يحمّل. جرّب بعد ثانية.', 'تمام'); return; }
    if (api.state().busy) { await askInApp('فيه عملية شغالة', 'فيه عملية شغالة في الوضع المتقدم. خلّها تخلص أو ألغها أول.', 'تمام'); return; }
    running = { cancelled: false };
    $('smsmEasyHome').hidden = true;
    $('smsmEasyRun').hidden = false;
    $('smsmEasyTitle').textContent = title;
    $('smsmEasyStop').textContent = 'إلغاء';
    setSteps(steps);
    let ok = false;
    try {
      await job(api);
      ok = true;
    } catch (error) {
      const index = stepNodes.findIndex(node => node.className === 'active');
      if (index >= 0) stepNodes[index].className = 'error';
      const cancelled = running.cancelled || /cancel/i.test(String(error?.message));
      running.cancelled = false;
      // Cancelled by the user: straight back to the home screen, no message.
      if (!cancelled) {
        await panel({
          text: [arabicError(error)],
          note: 'لو تكرر الخطأ افتح «الوضع المتقدم» وشوف السجل تحت.',
          buttons: [{ label: 'رجوع للرئيسية', value: 'home', primary: true }],
        }).catch(() => {});
      }
    }
    if (ok) {
      stepNodes.forEach(node => { node.className = 'done'; });
    }
    running = null;
    $('smsmEasyRun').hidden = true;
    $('smsmEasyHome').hidden = false;
  }

  $('smsmEasyStop').addEventListener('click', async () => {
    if (!running) return;
    const sure = await askInApp('متأكد تبي تلغي؟', 'العملية بتوقف، واللي خلص منها يبقى مثل ما هو.', 'إيه، ألغِ', 'لا، كمّل');
    if (!sure || !running) return;
    running.cancelled = true;
    running.answer?.reject(new Error('cancelled'));
    try { await bridge()?.cancel(); } catch {}
    try { await window.saveEditor?.cancel(); } catch {} // server jobs (ready saves, editors)
  });

  // ── Shared steps ──

  // Find the PS5s and pick one (by itself when there is only one choice).
  async function choosePs5(api, { question, avoid = '', key }) {
    for (;;) {
      tell('أدوّر على البلايستيشن في الشبكة…');
      let consoles = [];
      try { consoles = await api.discover(); } catch (error) { throw error; }
      checkCancelled();
      consoles = consoles.filter(console => console.host !== avoid);
      if (!consoles.length) {
        const again = await ask(['ما لقيت بلايستيشن.', 'تأكد إن البلايستيشن شغّال (مو في وضع الراحة) وعلى نفس الواي فاي حق الكمبيوتر.'],
          [{ label: 'دوّر مرة ثانية', value: 'again', primary: true }]);
        if (again === 'again') continue;
      }
      const remembered = lastUsed()[key];
      let chosen = consoles.length === 1 ? consoles[0] : null;
      if (!chosen) {
        const host = await ask([question], consoles.map(console => ({
          label: console.name || 'PS5',
          detail: `${console.host}${console.pairing === 'paired' ? ' · مربوط ✓' : ' · يحتاج ربط'}`,
          value: console.host,
          primary: console.hostId === remembered || console.host === remembered,
        })).concat([{ label: '🔄 دوّر مرة ثانية', value: '', detail: 'لو جهازك مو في القائمة' }]));
        if (!host) continue;
        chosen = consoles.find(console => console.host === host);
      }
      remember(key, chosen.hostId || chosen.host);
      api.useConsole(chosen);
      // Paired (or paired before a system update, or can't tell): go straight on. If the PS5 then
      // refuses, readSaves shows the pairing steps. Only a PS5 this PC never paired gets them now.
      if (chosen.pairing === 'unpaired') await pairPs5(api, chosen);
      return chosen;
    }
  }

  // Not paired: say so and show the steps; the job goes on by itself once the PS5 is paired.
  async function pairPs5(api, ps5) {
    const name = ps5?.name || api.currentConsole?.()?.name || 'البلايستيشن';
    tell([`«${name}» مو مربوط بالبرنامج ❌`, 'اربطه مرة وحدة بس وبعدها ما يحتاج… أنتظر الربط.'], { ps5: [
      `روح: ${DT_PATH}، واضغط «متابعة».`,
      'اختر «Save PS5 SMSM» لما يطلع.',
      'لو طلع «تعذّر نقل البيانات» هذا عادي ✓ انتظر هنا لين يقول تم.',
    ], note: 'البرنامج يكمل لحاله أول ما ينربط.' });
    await api.pair();
    tell('انربط ✓ أكمّل…');
  }

  const browseHelp = [
    'خلّ البلايستيشن على الشاشة الرئيسية.',
    'لو البرنامج طلب منك، اضغط زر التشغيل في الجهاز نفسه لين يصفّر، وبعدين اتركه.',
  ];

  // Open the PS5 save list and pick a user who has saves.
  // accountHex (optional, 16 hex): the chosen user's PSN account. The PS5 accepts it even when
  // the stored pairing belongs to another user (the PS5 answers that with "pair again").
  async function readSaves(api, accountHex = '') {
    tell('أقرأ المستخدمين والتخزينات من البلايستيشن…', { ps5: browseHelp });
    // user.accountId is the save-file form (8 bytes little-endian); the PS5 wants the decimal number.
    const account = /^[0-9a-f]{16}$/i.test(String(accountHex))
      ? BigInt(`0x${String(accountHex).match(/../g).reverse().join('')}`).toString() : '';
    try {
      return await api.browse(account);
    } catch (error) {
      // The PS5 didn't accept the account number: read again with the stored pairing.
      if (account && /result 0x11/i.test(String(error?.message || error))) {
        checkCancelled();
        return readSaves(api, '');
      }
      // The PS5 doesn't know this PC (or its system was updated): pair, then read again.
      if (!/not paired|pair|prefix is required|identity changed/i.test(String(error?.message || error)) || /cancel/i.test(String(error?.message))) throw error;
      checkCancelled();
      await pairPs5(api, null);
      tell('أقرأ المستخدمين والتخزينات من البلايستيشن…', { ps5: browseHelp });
      return api.browse();
    }
  }

  function savesOf(entries, userId) {
    return entries.filter(entry => entry.kind === 'save' && String(entry.owner).toLowerCase() === String(userId).toLowerCase());
  }

  async function chooseUser(users, question, { entries = null, preferName = '' } = {}) {
    rememberUsers(users);
    const rows = users.map(user => ({ ...user, count: entries ? savesOf(entries, user.id).length : null }))
      .filter(user => user.count === null || user.count > 0);
    if (!rows.length) throw new Error(entries ? 'ما فيه أي تخزينات في هذا البلايستيشن.' : 'ما لقيت مستخدمين في هذا البلايستيشن.');
    const chosen = chosenAmong(rows);
    if (chosen) return chosen;
    const same = preferName && rows.find(user => String(user.name).toLowerCase() === preferName.toLowerCase());
    if (rows.length === 1) return rows[0];
    const missing = chosenUserName() ? [`ما لقيت تخزينات لـ «${chosenUserName()}» في هذا الجهاز.`] : [];
    const id = await ask([...missing, question], rows.map(user => ({
      label: user.name || user.id,
      detail: user.count === null ? (same && same.id === user.id ? 'نفس الاسم ✓' : '') : `${user.count} لعبة`,
      value: user.id,
      primary: Boolean(same && same.id === user.id),
    })));
    return rows.find(user => user.id === id);
  }

  async function finishSession(api) {
    tell('أقفل نقل البيانات… البلايستيشن بيعيد التشغيل.');
    await api.finish();
  }

  // Users of the selected PS5 (from its saved list, or read again from it).
  async function targetUsers(api, { refresh = false } = {}) {
    tell(refresh ? 'أقرأ قائمة المستخدمين من البلايستيشن…' : 'أجهّز قائمة المستخدمين…', { ps5: refresh ? [
      'خلّ البلايستيشن على الشاشة الرئيسية.',
      'اضغط زر التشغيل في الجهاز لين يصفّر واتركه. بعدها البلايستيشن يعيد التشغيل، انتظره لين يشتغل.',
    ] : [] });
    return api.users({ refresh });
  }

  async function chooseTargetUser(api, preferName, question) {
    let list = await targetUsers(api);
    for (;;) {
      checkCancelled();
      const rows = list.users;
      rememberUsers(rows);
      const chosen = chosenAmong(rows);
      if (chosen) return { user: chosen, list };
      // Moving saves: the same name on the other PS5 is the same person.
      const same = preferName && rows.find(user => String(user.name).toLowerCase() === preferName.toLowerCase());
      if (same && !chosenUserName()) return { user: same, list };
      const missing = chosenUserName() ? [`ما لقيت الحساب «${chosenUserName()}» في هذا الجهاز.`] : [];
      const id = await ask([...missing, question], rows.map(user => ({
        label: user.name || user.id, detail: same && same.id === user.id ? 'نفس الاسم ✓' : '', value: user.id,
        primary: Boolean(same && same.id === user.id),
      })).concat([{ label: '🔄 حدّث قائمة المستخدمين', value: '', detail: 'لو المستخدم مو موجود' }]));
      if (id) return { user: rows.find(user => user.id === id), list };
      list = await targetUsers(api, { refresh: true });
    }
  }

  async function uploadNow(api, { user, ps5, request, count, replacing = false }) {
    const ps5Steps = [
      `ادخل بحساب «${user.name}».`,
      `روح: ${DT_PATH}.`,
      'اختر «Save PS5 SMSM» من القائمة، وكمّل اللي يطلع على الشاشة.',
    ];
    if (replacing) ps5Steps.unshift('احذف حفظ هذي اللعبة القديم من البلايستيشن أول (لأن الجديد ما يستبدل القديم).');
    tell(`أرفع ${count} لعبة لـ «${user.name}» في «${ps5.name || 'PS5'}»… البرنامج ينتظرك في البلايستيشن.`, {
      ps5: ps5Steps,
      note: replacing ? '' : 'لو لعبة عندها حفظ قديم في هذا البلايستيشن، احذفه أول عشان ينحط الجديد.',
    });
    // Once the save data is sent the PS5 reboots; the app then waits for it to reconnect.
    // Say it's done right away, and let the user finish if the PS5 never reconnects.
    let markSent = null;
    const sent = new Promise(resolve => { markSent = resolve; });
    const off = window.saveTransfer.onEvent(event => {
      if (event.type === 'status' && /^(Save data sent|Reboot requested)/.test(event.message || '')) markSent('sent');
    });
    try {
      const upload = api.upload({ ...request, userId: user.id, userName: user.name }).then(() => 'done');
      if (await Promise.race([upload, sent]) === 'done') return;
      const quiet = upload.catch(() => 'done');
      const button = panel({
        text: ['تم نقل التخزينة ✓', 'البلايستيشن الحين يعيد التشغيل… انتظره لين يشتغل.'], spinner: true,
        buttons: [{ label: 'البلايستيشن اشتغل، كمّل', value: 'go', primary: true }],
      }).catch(() => 'done');
      if (await Promise.race([quiet, button]) === 'go') {
        await api.cancel().catch(() => {});
        await quiet;
      }
    } finally { off(); }
  }

  async function finished(lines) {
    await panel({ text: lines, buttons: [{ label: 'تمام، رجوع للرئيسية', value: 'home', primary: true }] });
  }

  // ── The four jobs ──

  // 1) Move every save of one user from one PS5 to another.
  async function transferJob(api) {
    step(0);
    const source = await choosePs5(api, { question: 'من أي بلايستيشن تبي تسحب التخزينات؟', key: 'source' });
    const sourceProfile = api.currentProfile();
    step(1);
    const list = await readSaves(api);
    step(2);
    const owner = await chooseUser(list.users, 'تخزينات أي مستخدم تبي تنقل؟', { entries: list.entries });
    const ids = savesOf(list.entries, owner.id).map(entry => entry.id);
    step(3);
    tell(`أسحب ${ids.length} لعبة حق «${owner.name}»… لا تقفل البرنامج.`);
    const downloaded = await api.download(ids);
    step(4);
    await finishSession(api);
    step(5);
    await panel({ text: [`تمام ✓ سحبت ${downloaded.length} لعبة.`, 'الحين شغّل البلايستيشن الثاني وخلّه على نفس الشبكة.'],
      buttons: [{ label: 'جاهز، كمّل', value: 'go', primary: true }] });
    const target = await choosePs5(api, { question: 'لأي بلايستيشن تبي تنقلها؟', avoid: source.host, key: 'target' });
    step(6);
    const { user } = await chooseTargetUser(api, owner.name, `لأي مستخدم في «${target.name || 'PS5'}»؟`);
    step(7);
    await uploadNow(api, { user, ps5: target, count: downloaded.length,
      request: { entryIds: downloaded, sourceProfile } });
    await finished([`خلصت ✓ نقلت ${downloaded.length} لعبة من «${source.name || 'PS5'}» لـ «${target.name || 'PS5'}».`,
      `افتح الألعاب بحساب «${user.name}» وتأكد إن تقدّمك موجود.`]);
  }

  // 2) Copy every save of one user to the PC.
  async function pullJob(api) {
    step(0);
    const ps5 = await choosePs5(api, { question: 'من أي بلايستيشن؟', key: 'source' });
    step(1);
    const list = await readSaves(api);
    step(2);
    const owner = await chooseUser(list.users, 'تخزينات أي مستخدم تبي تسحب؟', { entries: list.entries });
    const ids = savesOf(list.entries, owner.id).map(entry => entry.id);
    step(3);
    tell(`أسحب ${ids.length} لعبة حق «${owner.name}»… لا تقفل البرنامج.`);
    const downloaded = await api.download(ids);
    step(4);
    await finishSession(api);
    await finished([`خلصت ✓ سحبت ${downloaded.length} لعبة من «${ps5.name || 'PS5'}».`,
      'تلقاها في «الوضع المتقدم» ← «الملفات المحلية»، وتقدر ترفعها لأي بلايستيشن من زر «انقل تخزيناتي».',
      `مكانها: ${api.currentProfile()}`]);
  }

  // 3) Upload save folders from the PC.
  async function pcJob(api) {
    step(0);
    let picked = null;
    for (;;) {
      const go = await ask(['اختر مجلد التخزينة من الكمبيوتر.', 'يصلح مجلد لعبة وحدة (مثل PPSA01547) أو مجلد فيه أكثر من لعبة.'],
        [{ label: '📂 اختر المجلد', value: 'pick', primary: true }]);
      if (go !== 'pick') continue;
      picked = await window.smsmEasy.pickGames();
      checkCancelled();
      if (!picked) continue;
      if (picked.games.length) break;
      await ask(['ما لقيت تخزينات بلايستيشن 5 في هذا المجلد.',
        'لازم يكون فيه مجلد باسم اللعبة (مثل PPSA01547) وداخله ملفات التخزينة المشفّرة.'],
      [{ label: 'اختر مجلد ثاني', value: 'again', primary: true }]);
    }
    const notes = [];
    if (picked.skipped.length) notes.push(`تخزينات بلايستيشن 4 ما ترفع من هنا: ${picked.skipped.join('، ')}.`);
    if (picked.unreadable.length) notes.push(`مجلدات فيها شي غير ملفات التخزينة فتركتها: ${picked.unreadable.join('، ')}.`);
    // Pick which games to upload (all ticked when there is only one).
    const label = game => (game.name ? `${game.name} (${game.titleId})` : game.titleId);
    const ticked = new Set(picked.games.length === 1 ? [picked.games[0].titleId] : []);
    for (;;) {
      const choice = await panel({ text: [`لقيت ${picked.games.length} لعبة — اختر اللي تبي ترفعها:`], note: notes.join(' '), stacked: true,
        options: picked.games.map(game => ({ label: `${ticked.has(game.titleId) ? '✓ ' : ''}🎮 ${label(game)}`, value: `g:${game.titleId}`,
          primary: ticked.has(game.titleId) })),
        buttons: [{ label: ticked.size ? `⬆️ ارفع ${ticked.size === 1 ? 'اللعبة المختارة' : `${ticked.size} ألعاب`}` : 'اختر لعبة أول', value: 'go', primary: true, disabled: !ticked.size },
          ...(picked.games.length > 1 ? [{ label: ticked.size === picked.games.length ? '✕ شيل الكل' : '☑️ اختر الكل', value: 'all' }] : [])] });
      checkCancelled();
      if (String(choice).startsWith('g:')) { const id = choice.slice(2); if (ticked.has(id)) ticked.delete(id); else ticked.add(id); }
      else if (choice === 'all') { if (ticked.size === picked.games.length) ticked.clear(); else for (const game of picked.games) ticked.add(game.titleId); }
      else if (choice === 'go' && ticked.size) break;
    }
    picked.games = picked.games.filter(game => ticked.has(game.titleId));
    step(1);
    const ps5 = await choosePs5(api, { question: 'لأي بلايستيشن ترفعها؟', key: 'target' });
    step(2);
    const { user } = await chooseTargetUser(api, '', 'لأي مستخدم؟');
    step(3);
    await uploadNow(api, { user, ps5, count: picked.games.length,
      request: { folders: picked.games.map(game => game.folder) } });
    await finished([`خلصت ✓ رفعت ${picked.games.length} لعبة لـ «${user.name}».`]);
  }

  // 4) A ready-made save (SMSM list or a file): needs the user's own save of the game.
  async function readyJob(api) {
    step(0);
    let catalog = [];
    try { catalog = await window.saveEditor.readyCatalog?.() || []; } catch {}
    // First the game (with its cover), then that game's saves.
    const games = [];
    for (const entry of catalog) {
      let game = games.find(item => item.label === entry.game);
      if (!game) games.push(game = { label: entry.game, value: `game:${games.length}`, cover: '', saves: [] });
      if (!game.cover && entry.cover) game.cover = entry.cover;
      // A save set (one save per trophy, in order) shows as one choice with its steps inside.
      if (entry.set) {
        let set = game.saves.find(item => item.setOf === entry.set);
        if (!set) game.saves.push(set = { id: `set:${entry.set}`, setOf: entry.set, kind: 'set', name: '', steps: [] });
        set.steps.push(entry);
        set.name = `${set.steps.length} تخزينة بالترتيب، كل وحدة تجيب تروفي أو أكثر`;
        continue;
      }
      game.saves.push(entry);
    }
    for (const game of games) game.detail = game.saves.length === 1 ? game.saves[0].name : `${game.saves.length} تخزينات`;
    const setSteps = id => (games.flatMap(game => game.saves).find(item => item.setOf === id)?.steps || [])
      .slice().sort((a, b) => a.step - b.step);
    // Save kinds (catalog "kind"): platinum, money, … each with its own icon.
    const KINDS = { platinum: ['🏆', 'بلات'], money: ['💰', 'فلوس'], unlock: ['🔓', 'كل شي مفتوح'], complete: ['💯', 'تختيم 100%'],
      set: ['🎯', 'تروفيات خطوة بخطوة'], trophy: ['🎯', ''] };
    const kindLabel = entry => {
      const [icon, name] = KINDS[entry.kind] || (entry.platinum ? KINDS.platinum : ['💾', '']);
      return `${icon} ${name || entry.name}`;
    };
    let choice = '';
    while (!choice || choice === 'back') {
      choice = await panel({ text: ['اختر اللعبة:'], games,
        options: [{ label: '📦 من ملف ZIP عندي', value: 'zip' }, { label: '📂 من مجلد عندي', value: 'folder' }] });
      if (!choice.startsWith('game:')) break;
      const game = games.find(item => item.value === choice);
      for (;;) {
        // Just the saves, one under the other (no cover here).
        choice = await panel({ text: [`${game.label} — وش نوع التخزينة اللي تبيها؟`], buttons: [{ label: '↩ رجوع للألعاب', value: 'back' }],
          stacked: true, options: game.saves.map(entry => ({ label: kindLabel(entry), detail: entry.name,
            value: `catalog:${entry.id}`, primary: true })) });
        // A save set: pick the trophy step (each is one save).
        if (choice.startsWith('catalog:set:')) {
          const steps = setSteps(choice.slice('catalog:set:'.length));
          const step = await panel({ text: [`${game.label} — اختر التروفي اللي تبيه:`],
            note: 'ركّب اللي ناقصك بس. كل تخزينة تحط شخصيتك جنب التروفي، وتعليماتها تطلع لك قبل التركيب. أول مرة: احذف حفظ داينق لايت القديم من البلايستيشن (اسحبه للكمبيوتر أول لو تبيه).',
            buttons: [{ label: '↩ رجوع', value: 'back' }], stacked: true,
            options: steps.map(entry => ({ label: entry.name, value: `catalog:${entry.id}` })) });
          if (step === 'back' || !String(step).startsWith('catalog:')) continue;
          choice = step;
        }
        const entry = catalog.find(item => `catalog:${item.id}` === choice);
        if (!Array.isArray(entry?.guide) || !entry.guide.length) break;
        // The save's guide first (what it does, what to do in the game), then "prepare".
        const go = await panel({ text: [`${kindLabel(entry)} — ${entry.game}`], sections: entry.guide,
          buttons: [{ label: '🛠️ جهّز التخزينة', value: 'go', primary: true }, { label: '↩ رجوع', value: 'back' }] });
        if (go === 'go') break;
      }
    }
    let fromCatalog = choice.startsWith('catalog:') ? catalog.find(entry => `catalog:${entry.id}` === choice) : null;
    let source = '';
    if (!fromCatalog) {
      source = await window.saveEditor.readyChoose(choice);
      checkCancelled();
      if (!source) throw new Error('cancelled');
    }
    step(1);
    const ps5 = await choosePs5(api, { question: 'لأي بلايستيشن؟', key: 'target' });
    const profile = api.currentProfile();
    step(2);
    const { user, list } = await chooseTargetUser(api, '', 'لأي مستخدم تبي التخزينة؟');

    // PS4 game (CUSA): no original save needed, the files are signed to the user's account.
    // A save set repeats this for the next step (same PS5 and user) when asked.
    while (fromCatalog?.platform === 'ps4') {
      tell(`أنزّل «${fromCatalog.name}»…`);
      const zipFile = await window.saveEditor.readyDownload(fromCatalog.id, api.jobOptions().proxyUrl || '');
      checkCancelled();
      step(4);
      tell([`أجهّز التخزينة على حساب «${user.name}»… ممكن تاخذ دقايق، لا تقفل البرنامج.`]);
      const ready = await window.saveEditor.readyPs4({
        file: zipFile, profile: api.currentProfile(), titleId: fromCatalog.titleId,
        accountId: user.accountId || '', ...api.jobOptions(),
      });
      checkCancelled();
      step(5);
      await uploadNow(api, { user, ps5, count: 1, replacing: true, request: { folders: [ready.folder] } });
      const done = [`خلصت ✓ ركّبت «${fromCatalog.game} — ${fromCatalog.name}» لـ «${user.name}» (${ready.count} ملف).`,
        ...(fromCatalog.after ? [fromCatalog.after] : []), 'افتح اللعبة واستمتع 🎮'];
      const next = fromCatalog.set ? setSteps(fromCatalog.set).find(entry => entry.step > fromCatalog.step) : null;
      if (!next) { await finished(done); return; }
      // The set's steps: this one's instructions now, then the next save when the trophy popped.
      const go = await panel({ text: [...done, 'سوّ المطلوب في اللعبة، ولما ينزل التروفي اطلع من اللعبة وارجع هنا.'],
        sections: fromCatalog.guide, buttons: [{ label: `➡️ ركّب التالية: ${next.name}`, value: 'next', primary: true },
          { label: '🎯 اختر تروفي ثاني', value: 'pick' }, { label: 'خلاص، رجوع للرئيسية', value: 'home' }] });
      let chosen = next;
      if (go === 'pick') {
        const steps = setSteps(fromCatalog.set);
        const id = await panel({ text: ['اختر التروفي اللي تبيه بعدها:'], stacked: true,
          buttons: [{ label: 'خلاص، رجوع للرئيسية', value: 'home' }],
          options: steps.map(entry => ({ label: entry.name, value: entry.id, primary: entry === next })) });
        chosen = steps.find(entry => entry.id === id);
        if (!chosen) return;
      } else if (go !== 'next') return;
      const sure = await panel({ text: [`التالية: ${chosen.name}`], sections: chosen.guide,
        note: 'اطلع من اللعبة قبل التركيب. التخزينة الجديدة تحل مكان اللي قبلها.',
        buttons: [{ label: '🛠️ جهّز التخزينة', value: 'go', primary: true }, { label: 'خلاص، رجوع للرئيسية', value: 'home' }] });
      if (sure !== 'go') return;
      fromCatalog = chosen;
    }

    // The game's ID: from SMSM's list, or read from the file.
    let titleId = fromCatalog?.titleId || '';
    let file = source;
    if (fromCatalog) {
      tell(`أنزّل «${fromCatalog.name}»…`);
      file = await window.saveEditor.readyDownload(fromCatalog.id, api.jobOptions().proxyUrl || '');
      checkCancelled();
    }
    if (!titleId) {
      const guess = String(file).toUpperCase().match(/PPSA[0-9]{5}/);
      titleId = guess ? guess[0] : '';
    }
    if (!/^PPSA[0-9]{5}$/.test(titleId)) {
      const games = [...new Set(list.entries.filter(entry => /^PPSA/i.test(entry.title)).map(entry => entry.title.toUpperCase()))];
      titleId = await ask(['هذي التخزينة لأي لعبة؟'], games.map(id => ({ label: id, value: id })));
    }

    // Make sure the user's own save of this game is on the PC (it holds their account and region).
    step(3);
    const own = savesOf(list.entries, user.id).find(entry => String(entry.title).toUpperCase() === titleId);
    if (!own?.downloaded) {
      const browse = await readSaves(api, user.accountId);
      const entry = savesOf(browse.entries, user.id).find(item => String(item.title).toUpperCase() === titleId);
      if (!entry) {
        await finishSession(api);
        throw new Error(`ما لقيت حفظ لعبة ${titleId} عند «${user.name}». افتح اللعبة بهذا الحساب وسوّ حفظ، بعدين جرّب مرة ثانية.`);
      }
      tell('أسحب تخزينتك الأصلية لهذي اللعبة…');
      await api.download([entry.id]);
      await finishSession(api);
      await panel({ text: ['تمام ✓ سحبت تخزينتك الأصلية.', 'انتظر البلايستيشن لين يعيد التشغيل ويرجع للشاشة الرئيسية.'],
        buttons: [{ label: 'رجع، كمّل', value: 'go', primary: true }] });
    }

    // Build the ready save on a copy of the original.
    step(4);
    tell('أجهّز التخزينة الجاهزة… ممكن تاخذ دقايق، لا تقفل البرنامج.');
    const staged = await window.smsmEasy.stageOriginal({ profile, userId: user.id, titleId });
    let planId = null;
    try {
      const plan = await window.saveEditor.readyPlan(file);
      planId = plan.planId;
      checkCancelled();
      let fillAllSlots = false;
      if (plan.extraSlots) {
        const mode = await ask(['كيف تبي تنقلها؟'], [
          { label: '🏆 نقل بلات', value: 'plat', primary: Boolean(fromCatalog?.platinum),
            detail: `يحط التقدم في كل خانات الحفظ (${plan.extraSlots} خانة زيادة) عشان أي حفظ تفتحه يطلع الجديد` },
          { label: 'نقل عادي', value: 'normal', primary: !fromCatalog?.platinum, detail: 'يبدّل الملفات اللي في التخزينة بس' },
        ]);
        fillAllSlots = mode === 'plat';
      }
      tell([`أجهّز التخزينة الجاهزة على حساب «${user.name}»… ممكن تاخذ دقايق، لا تقفل البرنامج.`]);
      // accountId '' = the PSN account of the user's own save of this game.
      const result = await window.saveEditor.readyApply({
        planId, entryId: plan.targets[0]?.id, accountId: '', fillAllSlots, ...api.jobOptions(),
      });
      planId = null;
      try { await window.SmsmAccounts?.learn(result); } catch {}
      checkCancelled();
      // Saves that must go up alone (e.g. money in sce_sdmemory only): drop the user's other slots.
      if (fromCatalog?.onlyPackage) {
        await window.smsmEasy.keepOnly({ folder: staged.folder, names: result.done.map(item => item.name) });
      }
      step(5);
      await uploadNow(api, { user, ps5, count: 1, replacing: true, request: { folders: [staged.folder] } });
      await finished([`خلصت ✓ ركّبت «${fromCatalog ? fromCatalog.name : titleId}» لـ «${user.name}» (${result.done.length} ملف).`,
        'افتح اللعبة واستمتع 🎮']);
    } finally {
      if (planId) window.saveEditor.readyCancel(planId).catch(() => {});
      if (staged.previousRoot) await window.smsmEasy.restorePcRoot(staged.previousRoot).catch(() => {});
    }
  }

  // 5) Edit a save: Dying Light 2 weapons (swap weapons the player has for others).
  const WEAPON_GROUPS = { sword: 'سيوف', axe: 'فؤوس', blunt: 'مطارق وعصي', bow: 'أقواس', gun: 'أسلحة نارية' };
  function weaponGroup(id) {
    const text = String(id).toLowerCase();
    if (/firearm/.test(text)) return 'gun';
    if (/bow|crossbow/.test(text)) return 'bow';
    if (/axe|_2hs_[be]_|_15hs_h_/.test(text)) return 'axe';
    if (/_1hb_|_15hb_|_2hb_|mace|ham/.test(text)) return 'blunt';
    return 'sword';
  }
  // A readable name for a weapon that has none in the list (from its ID's type).
  function weaponKind(id) {
    const text = String(id).toLowerCase();
    const kinds = [[/firearm.*shotgun/, 'شوتقن'], [/firearm.*pistol/, 'مسدس'], [/firearm.*rifle/, 'رشاش'], [/firearm/, 'سلاح ناري'],
      [/crossbow/, 'قوس نشاب'], [/bow/, 'قوس'], [/_ham_/, 'مطرقة'], [/_stk_/, 'عصا'], [/mace/, 'صولجان'], [/knuckle|_fist/, 'قبضة'],
      [/_mach_/, 'ساطور'], [/axdb|_axe_|_2hs_[be]_|_15hs_h_/, 'فأس'], [/katana|_15hs_b/, 'كاتانا'], [/_2hb_|_15hb_|_1hb_/, 'سلاح ثقيل'], [/_hs_|_2hs_|_15hs_/, 'سيف']];
    const kind = kinds.find(([pattern]) => pattern.test(text));
    const level = /_r(\d+)$/.exec(text);
    return `${kind ? kind[1] : 'سلاح'}${level ? ` (مستوى ${level[1]})` : ''}`;
  }
  // Dying Light 2 items with an amount: Arabic names and groups.
  const ITEM_GROUPS = [['craft', '🔩 مواد التصنيع'], ['ammo', '🏹 ذخيرة وأسهم'], ['heal', '💊 علاج وجرعات'], ['throw', '💣 أشياء ترميها'], ['value', '💎 أشياء ثمينة تنباع']];
  const ITEM_NAMES = {
    craft_scrap: 'خردة', craft_rags: 'قماش', craft_alcohol: 'كحول', craft_battery: 'بطاريات', craft_blades: 'شفرات',
    craft_cleaning_supplies: 'مواد تنظيف', craft_container: 'علب', craft_electrical_parts: 'قطع كهربائية', craft_feathers: 'ريش',
    craft_leather: 'جلد', craft_oxidizer: 'مؤكسد', craft_pigments: 'أصباغ', craft_resin: 'صمغ', craft_weights: 'أثقال', craft_wiring: 'أسلاك',
    keycraft_militarytech: 'تقنية عسكرية', keycraft_specialinfected_token_t1: 'تروفي مصابين (عادي)',
    keycraft_specialinfected_token_t2: 'تروفي مصابين (نادر)', keycraft_specialinfected_token_t3: 'تروفي مصابين (أسطوري)',
    plant_chamomile: 'بابونج', plant_cordyceps: 'كورديسيبس', plant_honey: 'عسل', plant_lavender: 'لافندر', plant_poppy: 'خشخاش',
    bullet_pistol: 'رصاص مسدس', bullet_rifle: 'رصاص رشاش', bullet_smg: 'رصاص رشاش صغير', bullet_shotgun: 'رصاص شوتقن',
    bullet_arrow: 'أسهم', bullet_arrow_bleeding: 'أسهم نزيف', bullet_arrow_explosive: 'أسهم متفجرة', bullet_arrow_infecting: 'أسهم عدوى',
    bullet_arrow_fire: 'أسهم نار', bullet_arrow_electric: 'أسهم كهرباء', bullet_arrow_poison: 'أسهم سم',
    bullet_bolt: 'سهام نشاب', bullet_bolt_freeze: 'سهام نشاب تجميد', bullet_bolt_impact: 'سهام نشاب صدمة',
    medkit_small: 'علاج صغير', medkit_large: 'علاج كبير', potion_antizine: 'أنتيزين (ضد العدوى)', potion_rage: 'جرعة الغضب',
    potion_healthregeneration: 'جرعة استرجاع الصحة', potion_staminaupgrade: 'جرعة التحمل', potion_damagereduction: 'جرعة تقليل الضرر',
    potion_damagedealtincrease: 'جرعة زيادة الضرر', potion_damageresistance_fire: 'جرعة ضد النار',
    potion_damageresistance_poison: 'جرعة ضد السم', potion_damageresistance_electricity: 'جرعة ضد الكهرباء',
    throwable_coin: 'عملة إلهاء', throwable_decoy: 'ألعاب نارية للإلهاء', throwable_decoymeat: 'لحم إلهاء',
    throwable_explosivegrenade: 'قنبلة', throwable_throwingknifeagen: 'سكاكين رمي', throwable_molotov: 'مولوتوف',
    uv_flare: 'شعلة UV', remote_explosive: 'متفجرات بالريموت', lockpickitem: 'أدوات فتح الأقفال',
    valuable_crystal_orange: 'كريستال برتقالي', valuable_crystal_white: 'كريستال أبيض', valuable_crystal_green: 'كريستال أخضر',
    valuable_rice: 'رز', valuable_soaps: 'صابون', valuable_cigarettes: 'سجاير', valuable_canned_food: 'معلبات', valuable_beeswax: 'شمع عسل',
    valuable_jewelry: 'مجوهرات', valuable_aspirin: 'أسبرين', valuable_perfume: 'عطر', valuable_shoes: 'جزم', valuable_vodka: 'فودكا',
    valuable_dried_fruit: 'فواكه مجففة', valuable_tools: 'عدة', valuable_toilet_paper: 'مناديل حمام', valuable_wristwatch: 'ساعة يد',
    valuable_antidepressants: 'مضادات اكتئاب', valuable_mre_rations: 'وجبات عسكرية', valuable_morphine: 'مورفين', valuable_whiskey: 'ويسكي',
    valuable_wine: 'نبيذ', valuable_inhaler: 'بخاخ ربو', valuable_manual: 'كتيّب', valuable_manual_parkour: 'كتيّب باركور',
  };
  function itemGroup(id) {
    const text = String(id).toLowerCase();
    if (/^(craft|keycraft|plant)_/.test(text)) return 'craft';
    if (/^bullet_/.test(text)) return 'ammo';
    if (/^(medkit|potion)_/.test(text)) return 'heal';
    if (/^(throwable|uv_flare|remote_explosive|lockpickitem)/.test(text)) return 'throw';
    return 'value';
  }
  function itemName(id) {
    const text = String(id).toLowerCase();
    const upgraded = /_upgrade(\d+)$/.exec(text);
    const base = text.replace(/_upgrade\d+$/, '');
    const name = ITEM_NAMES[base] || ITEM_NAMES[text] || String(id).replace(/^[A-Za-z]+_/, '').replace(/_/g, ' ');
    return upgraded ? `${name} (مطوّر)` : name;
  }

  // Free Dying Light 2 outfits (no paid DLC): set name and its pieces' IDs.
  const OUTFIT_PARTS = [['Head', 'headwear', '🧢 الراس'], ['Torso', 'torso', '👕 القميص'], ['TorsoAddon', 'bracers', '🦾 الأساور'],
    ['Gloves', 'gloves', '🧤 القفازات'], ['Legs', 'legs', '👖 البنطلون'], ['Shoes', 'shoes', '👟 الجزمة']];
  const OUTFIT_SETS = [
    ['authority', '🛡️ طقم السلطة', part => `Outfitset_Tank_${part[0]}_Authority`],
    ['ronin', '🥷 طقم الساموراي الناجي', part => `Outfitset_RangedDPS_${part[0]}_SamuraiSurvivor`],
    ['military', '🪖 الطقم العسكري', part => `Outfitset_MeleeDPS_${part[0]}_Military`],
    ['postapo', '☢️ طقم ما بعد النهاية', part => `Outfitset_MeleeDPS_${part[0]}_PostApo`],
    ['pilgrim', '🧭 طقم الحاج', part => `Outfitset_pilgrimpo_${part[0]}`],
    ['stayhuman', '🧍 طقم ستاي هيومن', part => `outfit_stayhuman_${part[1]}`],
    ['nightrunner', '🌙 طقم عدّاء الليل', part => `outfit_nightrunner_${part[1]}`],
    ['scarecrow', '🎃 طقم الفزّاعة (هالوين)', part => `Outfitset_Halloween_Scarecrow_${part[0]}`],
    ['plague', '🦠 طقم الطاعون (هالوين)', part => `Outfitset_Halloween_Plague_${part[0]}`],
    ['santa', '🎅 طقم سانتا المرعب', part => `Outfitset_WinterEvent_Creepy_Santa_${part[0]}`],
  ].map(([key, name, idOf]) => ({ key, name, pieces: OUTFIT_PARTS.map(part => ({ id: idOf(part), name: `${part[2]} — ${name.replace(/^\S+\s/, '')}`, part: part[1] })) }));
  OUTFIT_SETS.push({ key: 'extras', name: '🎁 أقنعة وقطع خاصة', pieces: [
    ['Event_WinterEvent_Mask_Snowman', 'قناع رجل الثلج'], ['Event_WinterEvent_Mask_Reindeer', 'قناع الرنّة'], ['Event_WinterEvent_Mask_IceCrown', 'تاج الثلج'],
    ['Event_WinterEvent_Mask_Shatter', 'قناع الثلج المكسور'], ['Event_WinterEvent_Mask_Nut', 'قناع كسّارة البندق'], ['Event_WinterEvent_Hat_Elf', 'قبعة القزم'],
    ['Event_WinterEvent_Hat_Nut', 'قبعة كسّارة البندق'], ['Event_BloodyAnniversary_Mask_Volatile', 'قناع الفولاتايل'], ['Event_BloodyAnniversary_Mask_Nighthunter', 'قناع صياد الليل'],
    ['EasterEgg_Outfitset_OcotpusMask', 'قناع الأخطبوط'], ['EasterEgg_Outfitset_BlueHair', 'شعر أزرق'], ['EasterEgg_Outfitset_RunnerTankTop', 'فانيلة العدّاء'],
    ['EasterEgg_Outfitset_RunnerPants', 'بنطلون العدّاء'], ['EasterEgg_Outfitset_RunnerGloves', 'قفازات العدّاء'], ['EasterEgg_Outfitset_ManeroGloves', 'قفازات مانيرو'],
    ['EasterEgg_Outfitset_ManhatanGloves', 'قفازات منهاتن'], ['EasterEgg_Outfitset_TrippleJumpShoes', 'جزمة النطّة الثلاثية'], ['EasterEgg_Outfitset_KacpersShoes', 'جزمة كاسبر'],
  ].map(([id, name]) => ({ id, name: `✨ ${name}`, part: /mask|hat|hair/i.test(id) ? 'headwear' : /gloves/i.test(id) ? 'gloves' : /shoes/i.test(id) ? 'shoes' : /pants/i.test(id) ? 'legs' : 'torso' })) });
  // Which body part an outfit ID is for (to copy a piece of the same part the player has).
  const outfitPart = id => {
    const text = String(id).toLowerCase();
    if (/torsoaddon|bracer/.test(text)) return 'bracers';
    if (/head|mask|hat|hair|helmet/.test(text)) return 'headwear';
    if (/glove/.test(text)) return 'gloves';
    if (/legs|pants/.test(text)) return 'legs';
    if (/shoes|boots/.test(text)) return 'shoes';
    return 'torso';
  };

  // Dying Light 2 skills (names as the save keeps them) with Arabic names, by tree.
  const SKILLS = {
    parkour: [['height_jump', 'نطّة عالية'], ['firm_grip', 'قبضة ثابتة'], ['fast_climb', 'تسلّق سريع'], ['ledge_master', 'سيد الحواف'],
      ['slide_advanced', 'زحلقة متقدمة'], ['slide_jump', 'نطّة بعد الزحلقة'], ['sleek_runner', 'جري سلس'], ['dash', 'اندفاع'],
      ['dash_advanced', 'اندفاع متقدم'], ['ram', 'صدمة بالكتف'], ['after_boost', 'دفعة بعد النطّة'], ['vertical_wall_run', 'جري على الجدار لفوق'],
      ['horizontal_wall_run', 'جري على الجدار بالعرض'], ['wall_run_jump', 'نطّة من الجري على الجدار'], ['wall_jump_sequence', 'نطّات بين الجدران'],
      ['active_land', 'هبوط ذكي'], ['active_land2', 'هبوط ذكي 2'], ['active_land_jump', 'نطّة بعد الهبوط'], ['advanced_crouch', 'انحناء متقدم'],
      ['far_jump', 'نطّة بعيدة'], ['double_jump', 'نطّتين'], ['rotate_jump', 'نطّة مع لفّة'], ['run_faster', 'جري أسرع']],
    combat: [['charge_tackle', 'هجمة اندفاع'], ['enemy_jump', 'النط على الأعداء'], ['parkour_combat', 'قتال الباركور'], ['perfect_block', 'صدّة مثالية'],
      ['block_projectiles', 'صدّ المقذوفات'], ['charge_grab', 'مسكة مع اندفاع'], ['deflect_projectiles', 'ردّ المقذوفات'], ['jump_attack', 'ضربة من النطّة'],
      ['vault_kick_ragdoll', 'ركلة القفزة'], ['wrestle_kick', 'ركلة المصارعة'], ['stomp', 'دعسة'], ['power_attack', 'ضربة قوية'],
      ['windmill', 'ضربة الدوّامة'], ['ground_pound', 'ضربة الأرض'], ['ranged_mastery', 'إتقان الرمي'], ['parkour_ranged', 'رمي وأنت تتحرك'],
      ['power_shot', 'رمية قوية'], ['multiple_shots', 'كذا سهم مرة وحدة'], ['perfect_dodge', 'مراوغة مثالية'], ['nagewaza', 'مسكة ورمي'],
      ['nagewaza_throw', 'رمي العدو'], ['silent_takedown', 'قتل صامت'], ['ledge_takedown', 'قتل من الحافة'], ['air_takedown', 'قتل من الجو'],
      ['air_takedown_shockwave', 'قتل من الجو بموجة'], ['silent_takedown_throw', 'قتل صامت ورمي']],
  };

  // Dying Light (1): title IDs (PS4), trees and item names.
  const DL1_TITLES = ['CUSA00050', 'CUSA00078', 'CUSA01090', 'CUSA01466', 'CUSA01473', 'CUSA02010', 'CUSA03946',
    'CUSA03977', 'CUSA03991', 'CUSA04298', 'CUSA04610', 'CUSA18059'];
  const DL1_TREES = { survivor: '🛡️ النجاة', agility: '🏃 الرشاقة', power: '💪 القوة', legend: '⭐ الأسطورة' };
  const DL1_GROUPS = [['craft', '🔩 مواد التصنيع'], ['mods', '🔧 قطع تطوير الأسلحة'], ['heal', '💊 علاج وجرعات'], ['throw', '💣 أشياء ترميها'], ['value', '💎 أشياء ثانية']];
  const DL1_NAMES = {
    craft_alcohol: 'كحول', craft_batteries: 'بطاريات', craft_bleach: 'كلور', craft_ducttape: 'شريط لاصق', craft_electronics: 'قطع إلكترونية',
    craft_gauze: 'شاش', craft_insecticide: 'مبيد حشرات', craft_lichen: 'أشنة', craft_lightergas: 'غاز ولاعة', craft_metalscrap: 'خردة معدن',
    craft_nails: 'مسامير', craft_painkiller: 'مسكّن', craft_plastictube: 'أنبوب بلاستيك', craft_powercable: 'سلك كهرباء',
    craft_primetissue: 'نسيج مصاب', craft_putrescentliver: 'كبد متعفن', craft_razorblade: 'شفرة حلاقة', craft_shroom: 'فطر',
    craft_string: 'خيط', craft_sugar: 'سكر', craft_syringe: 'إبرة', craft_tincan: 'علبة صفيح', craft_toxicplant: 'نبتة سامة',
    craft_underwateralgae: 'طحالب', medkit_healthpacklarge: 'علاج كبير', medkit_healthpack: 'علاج', medkit_healthpacksmall: 'علاج صغير',
    potion_antpotion: 'جرعة النملة', potion_hyenapotion: 'جرعة الضبع', potion_tarantulapotion: 'جرعة الرتيلاء', potion_wolfpotion: 'جرعة الذيب',
    mixturewq_inv: 'خلطة', lockpickitem: 'أدوات فتح الأقفال', throwable_molotov: 'مولوتوف', throwable_explosivegrenade: 'قنبلة',
    throwable_freezebomb: 'قنبلة تجميد', throwable_poisongrenade: 'قنبلة سم', throwable_bleedinggrenade: 'قنبلة مسامير',
    throwable_decoy: 'ألعاب نارية', throwable_bleedingdecoy: 'ألعاب نارية بمسامير', throwable_decoypoison: 'ألعاب نارية سامة',
    throwable_explosivedecoy: 'ألعاب نارية متفجرة', throwable_fuel: 'وقود', throwable_water: 'ماء', throwable_dynamite: 'ديناميت',
    throwable_btz_flare: 'شعلة', throwable_shurikenagen: 'نجوم رمي', throwable_shurikenbgen: 'نجوم رمي 2', throwable_throwingknifeagen: 'سكاكين رمي', throwable_throwingknifebgen: 'سكاكين رمي 2',
    throwable_throwingaxeagen: 'فؤوس رمي', misc_coffee: 'قهوة', misc_cosmetics: 'مكياج', misc_jewels: 'مجوهرات', misc_pouch: 'كيس',
    misc_cigarettes: 'سجاير', zzzz3_component_lubricant: 'زيت تشحيم (السيارة)', zzzz3_component_nutsbolts: 'صواميل وبراغي (السيارة)',
    zzzz3_component_rubber: 'مطاط (السيارة)', zzzz3_component_steeltubing: 'أنابيب حديد (السيارة)', zzzz3_component_wire: 'أسلاك (السيارة)',
  };
  // Dying Light 1 skills by tree (the save keeps each learned one by this ID).
  const DL1_SKILLS = {
    survivor: [['Survival101', 'أساسيات النجاة'], ['BackpackUpgrade2', 'شنطة أكبر'], ['BlueprintsKnives', 'مخطط السكاكين'], ['Potions', 'الجرعات'],
      ['ShopDiscount1', 'خصم المحلات'], ['BoostsExtender', 'تطويل المعززات'], ['BackpackUpgrade3', 'شنطة أكبر 2'], ['BlueprintsGrenades', 'مخطط القنابل'],
      ['ShopDiscount2', 'خصم المحلات 2'], ['BlueprintsFirecrackers', 'مخطط الألعاب النارية'], ['ShopDiscount3', 'خصم المحلات 3'], ['craftingexpertise', 'خبرة التصنيع'],
      ['StatusTraps1', 'الفخاخ'], ['StatusTraps2', 'الفخاخ 2'], ['RepairLuck', 'حظ التصليح'], ['NimbleHands', 'أيدي خفيفة'], ['StatusCamouflage', 'التمويه'],
      ['StatusCamouflage2', 'التمويه 2'], ['StatusShield', 'الدرع'], ['StatusShieldCrafting', 'تصنيع الدرع'], ['StatusHook', 'الخطّاف'],
      ['ElementalCrit', 'ضربة عنصرية'], ['CraftingMaster', 'سيد التصنيع'], ['UltimateSurvivor', 'الناجي الأقوى']],
    agility: [['Dodge', 'تفادي'], ['NageWaza', 'رمية'], ['NageWaza2', 'رمية 2'], ['Slide', 'تزحلق'], ['DropKick', 'رفسة طائرة'], ['JumpOverZombie', 'النط فوق الزومبي'],
      ['HealthRegen1', 'تجديد الصحة'], ['LegBreaker', 'كسر الرجل'], ['DropKick2', 'رفسة طائرة 2'], ['JumpOverZombie2', 'النط فوق الزومبي 2'],
      ['runningprof1', 'خبرة الجري'], ['FastBreak', 'كسر سريع'], ['SafeLanding', 'نزول آمن'], ['Lookback', 'التفات'], ['FastBreak2', 'كسر سريع 2'],
      ['SafeLanding2', 'نزول آمن 2'], ['Tackle', 'دفشة'], ['Tackle2', 'دفشة 2'], ['FastBreak3', 'كسر سريع 3'], ['runningprof2', 'خبرة الجري 2'],
      ['WallRun', 'الجري على الجدار'], ['HealthRegen2', 'تجديد الصحة 2'], ['UltimateRunner', 'العدّاء الأقوى']],
    power: [['StunAttacks', 'ضربات تدويخ'], ['Stunning', 'تدويخ'], ['Multithrow', 'رمي متعدد'], ['WeaponThrow', 'رمي السلاح'], ['Health1', 'صحة'],
      ['ThrowableDamage', 'ضرر الرمي'], ['Finisher', 'الضربة القاضية'], ['combatprof1', 'خبرة القتال'], ['WeaponProficiency', 'إتقان السلاح'],
      ['ChargeAttack', 'هجمة مشحونة'], ['GroundPound', 'ضربة أرضية'], ['DeathFromAbove', 'الموت من فوق'], ['GroundPound2', 'ضربة أرضية 2'], ['Health2', 'صحة 2'],
      ['Overpowered2b', 'قوة زايدة'], ['SpinAttack', 'ضربة دوّارة'], ['Stomp', 'دعسة'], ['SpinAttack2', 'ضربة دوّارة 2'], ['KillFrenzy', 'هيجان القتل'],
      ['combatprof2', 'خبرة القتال 2'], ['Health3', 'صحة 3'], ['SilentKill', 'قتل صامت'], ['UltimateFighter', 'المقاتل الأقوى']],
    legend: [...[25, 50, 75, 100, 125, 150, 175, 200, 225, 250].map(level => [`AutoSkill_LegendLevel${level}`, `مكافأة الأسطورة ${level}`]),
      ['LegendSkill_UnarmedDamage', 'ضرر بدون سلاح (25)'], ['LegendSkill_OneHandedDamage', 'ضرر سلاح يد وحدة (25)'],
      ['LegendSkill_TwoHandedDamage', 'ضرر سلاح يدين (25)'], ['LegendSkill_FirearmsDamage', 'ضرر الأسلحة النارية (25)'], ['LegendSkill_BowDamage', 'ضرر القوس (25)'],
      ['LegendSkill_ThrowingDamage', 'ضرر الرمي (25)'], ['LegendSkill_MaxStamina', 'أقصى تحمّل (25)'], ['LegendSkill_MaxHealth', 'أقصى صحة (25)'],
      ['LegendSkill_HealthRegeneration', 'تجديد الصحة (25)'], ['LegendSkill_HealingEfficiency', 'قوة العلاج (25)']],
  };
  const DL1_WEAPONS = {
    firearm_rais_gun: 'مسدس رايس', firearm_toygun: 'مسدس لعبة', melee_axebigalegendary5: 'فأس كبير أسطوري', melee_bighammerclegendary3: 'مطرقة كبيرة أسطورية',
    melee_bighammerdlegendary1: 'مطرقة كبيرة أسطورية 2', melee_cleaverelegendary4: 'ساطور أسطوري', melee_crowbaralegendary2: 'عتلة أسطورية',
    melee_expcalibur: 'إكسكاليبر', melee_hammerclegendary2: 'مطرقة أسطورية', melee_knifedlegendary1: 'سكين أسطوري', melee_machetealegendary4: 'ماشيتي أسطوري',
    melee_pickelegendary1: 'معول أسطوري', melee_pickelegendary2: 'معول أسطوري 2', melee_shortaxedlegendary1: 'فأس صغير أسطوري',
    melee_shortaxeelegendary2: 'فأس صغير أسطوري 2', melee_shortknifedlegendary3: 'خنجر أسطوري', melee_shortswordc2: 'سيف قصير', melee_sicklealegendary1: 'منجل أسطوري',
    melee_wrenchalegendary2: 'مفتاح ربط أسطوري', melee_wrenchcgen: 'مفتاح ربط', shield_pro: 'درع', zz2patch_melee_macheteb4: 'ماشيتي',
    zz2patch_melee_sickleaphosphor: 'منجل فسفوري',
  };
  const DL1_PLANS = { None: 'بدون تعديل', Craftplan_Poison_Prime: '🧪 السم', Craftplan_GodHammer: '🔨 مطرقة الإله',
    Craftplan_AllInOne: '🌈 الكل في واحد', Craftplan_LightingRod: '⚡ مانعة الصواعق (كهرباء)', Craftplan_AngelSword: '👼 سيف الملاك' };
  const DL1_AMMO = { 43: '🔫 طلقات مسدس', 44: '🔫 طلقات رشاش', 45: '🔫 طلقات شوزن', 1335: '🏹 أسهم' };
  function dl1WeaponGroup(id) {
    const text = String(id).toLowerCase();
    if (text.startsWith('firearm_')) return 'gun';
    if (/(axe|pick|cleaver)/.test(text)) return 'axe';
    if (/(knife|machete|sword|sickle|expcalibur|katana|blade)/.test(text)) return 'sword';
    return 'blunt';
  }
  function dl1WeaponName(id) {
    const text = String(id).toLowerCase();
    return DL1_WEAPONS[text] || `${WEAPON_GROUPS[dl1WeaponGroup(id)]}: ${String(id).replace(/^(z+\d*(patch)?_)?(melee_|firearm_)/i, '').replace(/_/g, ' ')}`;
  }
  function dl1Group(id) {
    const text = String(id).toLowerCase();
    if (text.startsWith('craft_upgrade')) return 'mods';
    if (text.startsWith('craft_') || text.startsWith('zzzz3_component_')) return 'craft';
    if (/^(medkit_|potion_|booster_|mixture)/.test(text)) return 'heal';
    if (text.startsWith('throwable_')) return 'throw';
    return 'value';
  }
  function dl1Name(id) {
    const text = String(id).toLowerCase();
    if (DL1_NAMES[text]) return DL1_NAMES[text];
    if (text.startsWith('craft_upgrade_')) {
      // Dam / Dur / Bal (+L2) = damage / durability / handling.
      const parts = [...text.slice(14).matchAll(/(dam|dur|bal)(l2)?/g)].map(([, kind, two]) => `${{ dam: 'ضرر', dur: 'متانة', bal: 'توازن' }[kind]}${two ? ' 2' : ''}`);
      return `تطوير: ${parts.join(' + ') || text.slice(14)}${text.endsWith('_clicker') ? ' (خاص)' : ''}`;
    }
    if (/legendary/.test(text) && text.startsWith('throwable_')) return `${DL1_NAMES[text.replace(/legendary\d*g?$/, 'gen')] || 'رمي'} (أسطوري)`;
    return String(id).replace(/^(zzzz3_|throwable_|misc_|craft_)/i, '').replace(/_/g, ' ');
  }

  // ── GTA V story save: money, skills and garage vehicles ──
  const GTA5_TITLES = ['CUSA00411', 'CUSA00419', 'CUSA00880'];
  const GTA5_PEOPLE = { 0: '👔 مايكل', 1: '🧢 فرانكلن', 2: '🪓 تريفر' };
  const GTA5_SKILLS = { STAMINA: 'التحمّل', STRENGTH: 'القوة', LUNG_CAPACITY: 'التنفّس', WHEELIE_ABILITY: 'السواقة',
    FLYING_ABILITY: 'الطيران', SHOOTING_ABILITY: 'التصويب', STEALTH_ABILITY: 'التخفّي' };
  const GTA5_KINDS = { CAR: '🚗 سيارة', BIKE: '🏍️ دباب', QUADBIKE: '🏍️ دباب', HELI: '🚁 هليكوبتر', PLANE: '✈️ طيارة', BOAT: '🚤 قارب' };
  const GTA5_FAMILY = { CAR: 'road', BIKE: 'road', QUADBIKE: 'road', HELI: 'HELI', PLANE: 'PLANE', BOAT: 'BOAT' };
  const GTA5_CLASSES = { SUPER: '🏎️ سوبر', SPORT: '🏁 رياضية', SPORT_CLASSIC: '🕰️ كلاسيك رياضية', MUSCLE: '💪 مسل', COUPE: '🚘 كوبيه', SEDAN: '🚗 سيدان',
    SUV: '🚙 جيوب', OFF_ROAD: '🏜️ برّي', COMPACT: '🚗 صغيرة', VAN: '🚐 فانات', MOTORCYCLE: '🏍️ دبابات', CYCLE: '🚲 سياكل', OPEN_WHEEL: '🏎️ فورمولا',
    COMMERCIAL: '🚚 شاحنات', INDUSTRIAL: '🏗️ معدّات', UTILITY: '🛻 خدمات', SERVICE: '🚌 نقل', EMERGENCY: '🚓 طوارئ', MILITARY: '🪖 عسكرية',
    HELICOPTER: '🚁 هليكوبترات', PLANE: '✈️ طيارات', BOAT: '🚤 قوارب' };
  const GTA5_PARTS = { 0: 'السبويلر', 1: 'الصدام الأمامي', 2: 'الصدام الخلفي', 3: 'الجنب', 4: 'الشكمان', 5: 'الهيكل', 6: 'الشبك', 7: 'الكبوت',
    8: 'الرفرف اليسار', 9: 'الرفرف اليمين', 10: 'السقف' };
  const GTA5_PERFORMANCE = { 11: '⚙️ المكينة', 12: '🛑 الفرامل', 13: '🔩 القير', 15: '↕️ المساعدات', 16: '🛡️ الدروع' };
  // 0-7 the shop's own types; 8-12 the newer ones (Benny's, F1, Street, Track): the game puts any type on any car.
  const GTA5_WHEELS = [['رياضية', 25], ['مسل', 18], ['لوورايدر', 15], ['جيوب', 19], ['برّية', 10], ['تيونر', 24], ['دبابات', 13], ['هاي إند', 20],
    ["Benny's أوريجينال", 31], ["Benny's بسبوك", 31], ['🏎️ فورمولا', 20], ['ستريت', 30], ['تراك', 30]];
  const GTA5_WHEEL_NEW = 8;
  // The shop's own lists (carmod_shop): neon colours, tyre smoke (Patriot is 0,0,0) and xenon colours.
  const GTA5_NEONS = [['أبيض', [222, 222, 255]], ['أزرق', [2, 21, 255]], ['أزرق كهربائي', [3, 83, 255]], ['أخضر نعناعي', [0, 255, 140]],
    ['أخضر ليموني', [94, 255, 1]], ['أصفر', [255, 255, 0]], ['ذهبي', [255, 150, 5]], ['برتقالي', [255, 62, 0]], ['أحمر', [255, 1, 1]],
    ['وردي فاتح', [255, 50, 100]], ['وردي فاقع', [255, 5, 190]], ['بنفسجي', [35, 1, 255]], ['بلاك لايت', [15, 3, 255]]];
  const GTA5_SMOKES = [['أبيض', [255, 255, 255]], ['أسود', [20, 20, 20]], ['أزرق', [0, 174, 239]], ['أصفر', [252, 238, 0]], ['بنفسجي', [132, 102, 226]],
    ['برتقالي', [255, 127, 0]], ['أخضر', [114, 204, 114]], ['أحمر', [226, 6, 6]], ['وردي', [203, 54, 148]], ['بنّي', [180, 130, 97]],
    ['🇺🇸 الأمريكي (باتريوت)', [0, 0, 0]]];
  const GTA5_XENONS = ['أبيض', 'أزرق', 'أزرق كهربائي', 'أخضر نعناعي', 'أخضر ليموني', 'أصفر', 'ذهبي', 'برتقالي', 'أحمر', 'وردي فاتح', 'وردي فاقع', 'بنفسجي', 'بلاك لايت'];
  const GTA5_XENON_HEX = ['#dedeff', '#0215ff', '#0353ff', '#00ff8c', '#5eff01', '#ffff00', '#ff9605', '#ff3e00', '#ff0101', '#ff3264', '#ff05be', '#2301ff', '#0f03ff'];
  const xenonName = value => (value === 1 ? 'عادي' : GTA5_XENONS[value - 2] || 'عادي');
  const smokeName = rgb => GTA5_SMOKES.find(([, row]) => row.every((v, i) => v === rgb[i]))?.[0] || 'لون مخصّص';
  // Ready looks: colour ids of the game's palette + neon / smoke / xenon.
  const GTA5_LOOKS = [
    { label: '🖤 الشبح', detail: 'أسود مطفي + لمعة بنفسجية + نيون بنفسجي', paint: [12, 12, 145, 12], neon: [35, 1, 255], xenon: 13 },
    { label: '🥇 الذهبي', detail: 'ذهبي + لمعة صفراء + جنوط ذهبية', paint: [158, 158, 89, 158], smoke: [252, 238, 0], xenon: 8 },
    { label: '❄️ الثلجي', detail: 'أبيض + لمعة زرقاء + نيون أزرق ثلجي', paint: [111, 111, 70, 111], neon: [3, 83, 255], xenon: 3 },
    { label: '🔥 الجمر', detail: 'أحمر + لمعة برتقالية + دخان أحمر', paint: [27, 12, 38, 12], smoke: [226, 6, 6], xenon: 10 },
    { label: '🪞 الكروم الأزرق', detail: 'كروم + لمعة زرقاء + نيون أزرق', paint: [120, 120, 73, 120], neon: [2, 21, 255], xenon: 3 },
    { label: '🇺🇸 الأمريكي', detail: 'أبيض وأزرق + لمعة حمراء + دخان باتريوت', paint: [111, 64, 27, 0], smoke: [0, 0, 0], neon: [255, 1, 1], xenon: 2 },
    { label: '💚 السمّي', detail: 'أخضر ليموني مطفي + أسود + نيون أخضر', paint: [55, 12, 92, 12], neon: [94, 255, 1], xenon: 6 },
    { label: '💗 الوردي', detail: 'وردي + لمعة بيضاء + نيون وردي', paint: [135, 135, 111, 135], neon: [255, 5, 190], smoke: [203, 54, 148], xenon: 12 },
  ];
  const GTA5_PLATES = ['أزرق على أبيض', 'أصفر على أسود', 'أصفر على أزرق', 'أزرق على أبيض 2', 'أزرق على أبيض 3', 'نورث يانكتون',
    'إي كولا', 'لاس فينتوراس', 'ليبرتي سيتي', 'تجمّع السيارات (LS Car Meet)', 'لوس سانتوس بانيك', 'لوس سانتوس باوندرز', 'سبرنك'];
  // Where each garage slot shows up in the game (from the game's vehicle_gen_controller): owner and place.
  const GTA5_GARAGE_AT = { 0: 'كراج مايكل (هاويك، فاين وود)', 1: 'كراج فرانكلين (ديفيس)', 2: 'كراج تريفر (ستروبيري)' };
  const GTA5_SPOTS = [
    ['0', 'حظيرة الطيارات — مطار لوس سانتوس'], ['1', 'حظيرة الطيارات — مطار لوس سانتوس'], ['2', 'حظيرة الطيارات — مطار ساندي شورز'],
    ['0', 'المرسى — بويرتو ديل سول'], ['1', 'المرسى — بويرتو ديل سول'], ['2', 'المرسى — بويرتو ديل سول'],
    ['0', 'مهبط الهليكوبتر — فسبوتشي'], ['1', 'مهبط الهليكوبتر — فسبوتشي'], ['2', 'مهبط الهليكوبتر — مطار ساندي شورز'],
    ['0', 'garage:1'], ['1', 'garage:1'], ['2', 'garage:1'],
    ['0', 'garage:2'], ['1', 'garage:2'], ['2', 'garage:2'], ['0', 'garage:3'], ['1', 'garage:3'], ['2', 'garage:3'],
    ['0', 'garage:4'], ['1', 'garage:4'], ['2', 'garage:4'],
  ];
  const gta5Spot = row => {
    const spot = GTA5_SPOTS[row.slot];
    if (spot) {
      const [owner, place] = spot;
      const where = place.startsWith('garage:') ? `${GTA5_GARAGE_AT[owner]} — المكان ${place.slice(7)}` : place;
      return `📍 ${GTA5_PEOPLE[owner]}: ${where}`;
    }
    if (row.coords) return `📍 مركونة برا في ${row.coords[1] > 1000 ? 'شمال الخريطة (بلاين كاونتي)' : 'لوس سانتوس'}`;
    return '📍 مركونة برا في الخريطة';
  };
  const GTA5_PLATE_ONLINE = 6; // 6+ came with the Online car meet update
  const GTA5_TINTS = [[0, 'بدون تظليل'], [4, 'عادي'], [3, 'دخاني فاتح'], [2, 'دخاني غامق'], [1, 'أسود كامل'], [5, 'ليموزين'], [6, 'أخضر']];
  const GTA5_SIDES = { 30: 'قدّام', 31: 'ورا', 28: 'يسار', 29: 'يمين' };
  // Character edits, grouped by side section: key, label, and how to show the save's current value.
  const GTA5_PERSON = {
    people: [['health', '❤️ صحة كاملة', now => `الحين ${now.health ?? '?'}%`, now => now.health >= 100],
      ['armour', '🛡️ درع كامل', now => `الحين ${now.armour ?? '?'}%`, now => now.armour >= 100],
      ['wanted', '⭐ شيل نجوم الشرطة', now => (now.wanted ? `الحين ${now.wanted} نجوم` : 'ما عليه نجوم'), now => !now.wanted],
      ['special', '⚡ القدرة الخاصة 100%', now => `الحين ${now.special ?? '?'}%`, now => now.special >= 100]],
    weapons: [['weapons', '🔫 كل الأسلحة + ذخيرة كاملة', now => `عنده ${now.weapons ?? '?'} من ${now.weaponsAll ?? '?'} سلاح`, now => now.weapons >= now.weaponsAll],
      ['ammo', '🎯 ذخيرة كاملة لأسلحته بس', () => 'يعبّي ذخيرة كل سلاح عنده', () => false]],
    clothes: [['clothes', '👕 كل الملابس في الدولاب', now => `عنده ${now.clothes ?? '?'} من ${now.clothesAll ?? '?'} قطعة`, now => now.clothes >= now.clothesAll],
      ['tattoos', '🖋️ كل الوشوم', now => `عنده ${now.tattoos ?? '?'} من ${now.tattoosAll ?? '?'} وشم`, now => now.tattoos >= now.tattoosAll]],
  };
  // Businesses the characters can buy (save name -> name in the game).
  const GTA5_PROPERTIES = { PROPERTY_TOWING_IMPOUND: '🚛 حجز السيارات', PROPERTY_TAXI_LOT: '🚕 شركة التاكسي', PROPERTY_ARMS_TRAFFICKING: '✈️ تهريب السلاح (المطار)',
    PROPERTY_SONAR_COLLECTIONS: '⚓ رصيف السونار', PROPERTY_CAR_MOD_SHOP: '🔧 ورشة لوس سانتوس كستمز', PROPERTY_CINEMA_VINEWOOD: '🎬 سينما فاين وود',
    PROPERTY_CINEMA_DOWNTOWN: '🎬 سينما تن سنت', PROPERTY_CINEMA_MORNINGWOOD: '🎬 سينما مورنينق وود', PROPERTY_GOLF_CLUB: '⛳ نادي الغولف',
    PROPERTY_CAR_SCRAP_YARD: '♻️ تشليح السيارات', PROPERTY_WEED_SHOP: '🌿 محل سموك أون ذا ووتر', PROPERTY_BAR_TEQUILALA: '🍸 بار تكيلا لا',
    PROPERTY_BAR_PITCHERS: '🍸 بار بيتشرز', PROPERTY_BAR_HEN_HOUSE: '🍸 بار هن هاوس', PROPERTY_BAR_HOOKIES: '🦞 مطعم هوكيز', PROPERTY_BAR_STRIP_CLUB: '💃 نادي فانيلا يونيكورن' };
  // Weapon names (save name -> what the game calls it); the picture is gta5/weapons/<name>.webp.
  const GTA5_WEAPON_NAMES = { KNIFE: 'سكين', NIGHTSTICK: 'عصا الشرطة', HAMMER: 'مطرقة', BAT: 'مضرب بيسبول', CROWBAR: 'عتلة', GOLFCLUB: 'عصا غولف',
    STUNGUN: 'صاعق', PISTOL: 'مسدس', COMBATPISTOL: 'مسدس قتالي', APPISTOL: 'مسدس AP', MICROSMG: 'مايكرو رشاش', SMG: 'رشاش SMG',
    ASSAULTRIFLE: 'كلاشن', CARBINERIFLE: 'M4 كاربين', ADVANCEDRIFLE: 'بندقية متطورة', MG: 'رشاش MG', COMBATMG: 'رشاش قتالي',
    PUMPSHOTGUN: 'شوزن', SAWNOFFSHOTGUN: 'شوزن مقصوص', ASSAULTSHOTGUN: 'شوزن هجومي', SNIPERRIFLE: 'قناص', HEAVYSNIPER: 'قناص ثقيل',
    GRENADELAUNCHER: 'قاذف قنابل', RPG: 'آر بي جي', MINIGUN: 'مينيقن', GRENADE: 'قنبلة', STICKYBOMB: 'قنبلة لاصقة', SMOKEGRENADE: 'غاز مسيل',
    MOLOTOV: 'مولوتوف', FIREEXTINGUISHER: 'طفاية', PETROLCAN: 'جالون بنزين', ASSAULTSMG: 'رشاش هجومي', BULLPUPSHOTGUN: 'شوزن بولباب',
    PISTOL50: 'مسدس .50', BOTTLE: 'قزازة مكسورة', SNSPISTOL: 'مسدس SNS', GUSENBERG: 'غوسنبرغ', HEAVYPISTOL: 'مسدس ثقيل',
    SPECIALCARBINE: 'كاربين خاص', BULLPUPRIFLE: 'بندقية بولباب', DAGGER: 'خنجر', VINTAGEPISTOL: 'مسدس قديم', MUSKET: 'ماسكيت',
    HEAVYSHOTGUN: 'شوزن ثقيل', MARKSMANRIFLE: 'بندقية ماركسمان', PROXMINE: 'لغم', HOMINGLAUNCHER: 'قاذف موجّه', COMBATPDW: 'رشاش PDW',
    KNUCKLE: 'بوكس حديد', MACHETE: 'ساطور', HATCHET: 'فاس', MARKSMANPISTOL: 'مسدس ماركسمان', MACHINEPISTOL: 'مسدس رشاش',
    FIREWORK: 'قاذف ألعاب نارية', RAILGUN: 'ريل قن', FLAREGUN: 'مسدس إشارة', SWITCHBLADE: 'مطواة', REVOLVER: 'مسدس ريفولفر',
    COMPACTRIFLE: 'كلاشن صغير', DBSHOTGUN: 'شوزن دبل', MINISMG: 'ميني رشاش', PIPEBOMB: 'قنبلة أنبوب', POOLCUE: 'عصا بلياردو',
    WRENCH: 'مفتاح ربط', AUTOSHOTGUN: 'شوزن أوتوماتيك', BATTLEAXE: 'فاس حرب', COMPACTLAUNCHER: 'قاذف صغير', FLASHLIGHT: 'كشاف',
    SNOWBALL: 'كرة ثلج', FLARE: 'شعلة', BZGAS: 'غاز BZ', BALL: 'كورة' };
  const GTA5_BASE_WEAPONS = ['KNIFE', 'NIGHTSTICK', 'HAMMER', 'BAT', 'CROWBAR', 'GOLFCLUB', 'STUNGUN', 'PISTOL', 'COMBATPISTOL', 'APPISTOL', 'MICROSMG',
    'SMG', 'ASSAULTRIFLE', 'CARBINERIFLE', 'ADVANCEDRIFLE', 'MG', 'COMBATMG', 'PUMPSHOTGUN', 'SAWNOFFSHOTGUN', 'ASSAULTSHOTGUN', 'SNIPERRIFLE',
    'HEAVYSNIPER', 'GRENADELAUNCHER', 'RPG', 'MINIGUN', 'GRENADE', 'STICKYBOMB', 'SMOKEGRENADE', 'MOLOTOV', 'FIREEXTINGUISHER', 'PETROLCAN',
    'ASSAULTSMG', 'BULLPUPSHOTGUN', 'PISTOL50'];
  const GTA5_PERSON_NAMES = Object.fromEntries(Object.values(GTA5_PERSON).flat().map(([key, label]) => [key, label]));
  const rgbHex = (r, g, b) => `#${[r, g, b].map(value => Math.max(0, Math.min(255, Number(value) || 0)).toString(16).padStart(2, '0')).join('')}`;
  const leave = value => value === 'back' || String(value).startsWith('side:');
  async function gta5Edit(opened, user) {
    const vehicles = (await window.saveEditor.gta5Vehicles?.()) || [];
    const colours = (await window.saveEditor.gta5Colours?.()) || [];
    const wheels = (await window.saveEditor.gta5Wheels?.()) || {};
    const slots = opened.slots || [];
    let chosen = slots[0];
    if (slots.length > 1) {
      const value = await panel({ text: ['أي خانة حفظ تبي تعدّل؟'], note: 'نفس الخانة اللي تحمّلها من اللعبة.',
        options: slots.map(info => ({ label: `💾 الخانة ${info.name}`, detail: info.title || `${info.garage.length} مركبة`, value: `slot:${info.slot}` })) });
      chosen = slots.find(info => info.slot === Number(String(value).slice(5))) || slots[0];
    }
    const money = new Map(); // character -> new amount
    const skills = new Set(); // characters with every skill full
    // Garage: a working copy of every vehicle; what differs from the save is what gets written.
    const original = new Map(chosen.garage.map(car => [car.slot, car]));
    const copy = car => JSON.parse(JSON.stringify(car));
    const work = new Map(chosen.garage.map(car => [car.slot, copy(car)]));
    const byName = new Map(vehicles.map(v => [v.name, v]));
    const infoOf = car => byName.get(car.model) || vehicles.find(v => v.hash === car.hash) || {};
    const nameOf = car => infoOf(car).display || car.name || 'مركبة';
    const familyOf = slot => GTA5_FAMILY[infoOf(work.get(slot)).type || original.get(slot).type] || 'road';
    const colour = id => colours.find(row => row.id === id);
    const colourName = id => colour(id)?.ar || colour(id)?.name || `لون ${id}`;
    const tintName = id => GTA5_TINTS.find(([value]) => value === id)?.[1] || 'عادي';
    const diff = slot => {
      const from = original.get(slot);
      const to = work.get(slot);
      const edit = { slot };
      if (to.model !== from.model) edit.model = to.model;
      if (to.plate !== from.plate) edit.plate = to.plate;
      const set = Object.fromEntries(Object.entries(to.fields).filter(([key, value]) => value !== from.fields[key] || (edit.model && key === 'iWheelType')));
      if (Object.keys(set).length) edit.set = set;
      const mods = Object.fromEntries(to.mods.map((value, index) => [index, value]).filter(([index, value]) => (edit.model ? value : value !== from.mods[index])));
      if (Object.keys(mods).length) edit.mods = mods;
      if (edit.model || to.vars.some((value, index) => value !== from.vars[index])) edit.vars = to.vars.map(Boolean);
      const flags = Object.fromEntries(Object.entries(to.flags).filter(([key, value]) => value !== from.flags[key]));
      if (Object.keys(flags).length) edit.flags = flags;
      return Object.keys(edit).length > 1 ? edit : null;
    };
    const changedCars = () => [...work.keys()].map(diff).filter(Boolean);
    // Car hack: slot 21 (the game's last-vehicle slot) becomes the chosen vehicle, then edits go on top of it.
    const RIDE = 21;
    const rideBase = name => {
      const info = byName.get(name) || {};
      const own = chosen.garage.find(car => car.slot === RIDE);
      const shape = own || chosen.garage[0];
      const base = own ? copy(own) : { plate: '', fields: Object.fromEntries(Object.keys(shape?.fields || {}).map(key => [key, 0])),
        flags: Object.fromEntries(Object.keys(shape?.flags || {}).map(key => [key, false])), mods: (shape?.mods || Array(49).fill(0)).map(() => 0), vars: [0, 0] };
      Object.assign(base, { slot: RIDE, model: name, hash: info.hash, name: info.display, type: info.type, mods: base.mods.map(() => 0), vars: base.vars.map(() => 0) });
      base.fields = { ...base.fields, iLivery: -1, ...(info.wheel != null ? { iWheelType: info.wheel } : {}) };
      original.set(RIDE, base);
      work.set(RIDE, copy(base));
    };
    const rideClear = () => {
      const own = chosen.garage.find(car => car.slot === RIDE);
      if (own) { original.set(RIDE, own); work.set(RIDE, copy(own)); } else { original.delete(RIDE); work.delete(RIDE); }
    };
    const people = new Map(); // character -> Set of edits (health, armour, wanted, special, weapons, ammo, clothes)
    const personCount = group => [...people.values()].reduce((sum, set) => sum + GTA5_PERSON[group].filter(([key]) => set.has(key)).length, 0);
    const personTotal = () => [...people.values()].reduce((sum, set) => sum + set.size, 0);
    let director = false; // Director Mode: every character, animal and place
    const buy = new Map(); // property -> character who buys it (only ones nobody owns)
    const collect = new Set(); // letters, spaceship, monkeys
    let finish = false; // mark the whole 100% checklist done
    let spawn = ''; // new save slot where the character loads in already driving this vehicle
    const total = () => money.size + skills.size + personTotal() + (director ? 1 : 0) + buy.size + collect.size + (finish ? 1 : 0) + (spawn ? 1 : 0) + changedCars().length;
    const GTA5_COLLECT = { letters: '📜 قصاصات الرسالة', spaceship: '🛸 قطع السفينة الفضائية', monkeys: '🐒 صور القرود' };
    let section = 'money';
    const side = () => ({ items: [
      { label: '💰 الفلوس', value: 'money', active: section === 'money', badge: money.size || '' },
      { label: '💪 القدرات', value: 'skills', active: section === 'skills', badge: skills.size || '' },
      { label: '👥 الشخصيات', value: 'people', active: section === 'people', badge: personCount('people') || '' },
      { label: '🔫 الأسلحة', value: 'weapons', active: section === 'weapons', badge: personCount('weapons') || '' },
      { label: '👕 الملابس والوشوم', value: 'clothes', active: section === 'clothes', badge: personCount('clothes') || '' },
      { label: '🏆 المهمات والمقتنيات', value: 'progress', active: section === 'progress', badge: collect.size + (finish ? 1 : 0) || '', disabled: !chosen.completion && !chosen.collect },
      { label: '🏢 العقارات', value: 'properties', active: section === 'properties', badge: buy.size || '', disabled: !chosen.properties },
      { label: '🎬 وضع المخرج', value: 'director', active: section === 'director', badge: director ? 1 : '' },
      { label: '🚘 تهكير سيارات', value: 'ride', active: section === 'ride', badge: spawn ? 1 : '', disabled: !chosen.spawn },
      { label: `✓ أكّد التعديلات${total() ? ` (${total()})` : ''}`, value: 'confirm', active: section === 'confirm', primary: true, disabled: !total() },
    ] });
    const carLines = slot => {
      const from = original.get(slot);
      const to = work.get(slot);
      const f = to.fields;
      const was = from.fields;
      const lines = [];
      if (to.model !== from.model) lines.push(`🔁 ${nameOf(from)} ← ${nameOf(to)}`);
      if (f.iColour1 !== was.iColour1 || to.flags['13'] !== from.flags['13']) lines.push(`🎨 الأساسي: ${to.flags['13'] ? 'لون مخصّص' : colourName(f.iColour1)}`);
      if (f.iColour2 !== was.iColour2 || to.flags['12'] !== from.flags['12']) lines.push(`🎨 الثانوي: ${to.flags['12'] ? 'لون مخصّص' : colourName(f.iColour2)}`);
      if (f.iColourExtra1 !== was.iColourExtra1) lines.push(`✨ اللمعة: ${colourName(f.iColourExtra1)}`);
      if (f.iColourExtra2 !== was.iColourExtra2) lines.push(`🛞 لون الجنوط: ${colourName(f.iColourExtra2)}`);
      if (f.iWheelType !== was.iWheelType || to.mods[23] !== from.mods[23]) lines.push(`🛞 الجنوط: ${GTA5_WHEELS[f.iWheelType]?.[0] || ''} — ${wheelName(f.iWheelType, to.mods[23])}`);
      if (to.mods[24] !== from.mods[24]) lines.push(`🛞 الجنط الخلفي: ${wheelName(f.iWheelType, to.mods[24])}`);
      if (to.vars.some((value, index) => value !== from.vars[index])) lines.push(`🛞 كفرات مخصّصة: ${to.vars[0] ? 'إيه' : 'لا'}`);
      if (to.flags['9'] !== from.flags['9']) lines.push(`🛡️ كفرات ما تنبنشر: ${to.flags['9'] ? 'إيه' : 'لا'}`);
      for (const [index, name] of Object.entries({ ...GTA5_PARTS, ...GTA5_PERFORMANCE })) {
        if (to.mods[index] !== from.mods[index]) lines.push(`🔧 ${name.replace(/^\S+\s/u, '')}: ${to.mods[index] ? `رقم ${to.mods[index]}` : 'الأصلي'}`);
      }
      if (to.mods[18] !== from.mods[18]) lines.push(`🌀 التيربو: ${to.mods[18] ? 'إيه' : 'لا'}`);
      if (to.mods[22] !== from.mods[22]) lines.push(`💡 أنوار زينون: ${to.mods[22] ? xenonName(to.mods[22]) : 'لا'}`);
      if (to.mods[20] !== from.mods[20] || ['iTyreR', 'iTyreG', 'iTyreB'].some(key => f[key] !== was[key])) lines.push(`💨 دخان الكفرات: ${to.mods[20] ? 'إيه' : 'لا'}`);
      if (Object.keys(GTA5_SIDES).some(bit => to.flags[bit] !== from.flags[bit]) || ['iNeonR', 'iNeonG', 'iNeonB'].some(key => f[key] !== was[key])) {
        const on = Object.keys(GTA5_SIDES).filter(bit => to.flags[bit]).map(bit => GTA5_SIDES[bit]);
        lines.push(`🌈 النيون: ${on.length ? on.join('، ') : 'مطفي'}`);
      }
      if (to.plate !== from.plate) lines.push(`🔤 اللوحة: ${to.plate || 'فاضية'}`);
      if (f.iPlateIndex !== was.iPlateIndex) lines.push(`🔤 شكل اللوحة: ${GTA5_PLATES[f.iPlateIndex] || f.iPlateIndex}`);
      if (f.iWindowTintColour !== was.iWindowTintColour) lines.push(`🕶️ التظليل: ${tintName(f.iWindowTintColour)}`);
      if (f.iLivery !== was.iLivery) lines.push(`🎭 الملصق: ${f.iLivery >= 0 ? `رقم ${f.iLivery + 1}` : 'بدون'}`);
      return lines;
    };
    const summary = () => [
      ...[...money].map(([key, value]) => `💰 فلوس ${GTA5_PEOPLE[key]}: ${Number(chosen.money[key] ?? 0).toLocaleString('en')} ← ${value.toLocaleString('en')}`),
      ...[...skills].map(key => `💪 كل قدرات ${GTA5_PEOPLE[key]} ← 100%`),
      ...(director ? ['🎬 وضع المخرج: كل الشخصيات والحيوانات والأماكن مفتوحة'] : []),
      ...(finish ? ['🏆 قائمة الإنجاز: كلها منجزة ← 100%'] : []),
      ...[...collect].map(key => `${GTA5_COLLECT[key]}: كلها ← 50 من 50`),
      ...[...buy].map(([name, key]) => `🏢 ${GTA5_PROPERTIES[name].replace(/^\S+\s/u, '')} ← ${GTA5_PEOPLE[key]}`),
      ...[...people].filter(([, set]) => set.size).map(([key, set]) => `👥 ${GTA5_PEOPLE[key]}: ${[...set].map(name => GTA5_PERSON_NAMES[name].replace(/^\S+\s/u, '')).join('، ')}`),
      ...(spawn ? [`🚘 خانة حفظ جديدة باسم «${byName.get(spawn)?.display || spawn}»: تدخلها وأنت راكب فيها (كل التعديلات تروح للخانة الجديدة، وخانتك ${chosen.name} تبقى مثل ما هي)`] : []),
      ...changedCars().map(edit => `🚗 ${nameOf(original.get(edit.slot))}: ${carLines(edit.slot).map(line => line.replace(/^\S+\s/u, '')).join(' · ')}`),
    ];
    // The car's picture on the glow of its paint, the plate, colour chips and what changed.
    const previewOf = slot => {
      const car = work.get(slot);
      const f = car.fields;
      const custom = rgbHex(f.iCustomR, f.iCustomG, f.iCustomB);
      const primary = car.flags['13'] ? custom : colour(f.iColour1)?.hex;
      const secondary = car.flags['12'] ? custom : colour(f.iColour2)?.hex;
      const neon = rgbHex(f.iNeonR, f.iNeonG, f.iNeonB);
      const neonOn = Object.keys(GTA5_SIDES).some(bit => car.flags[bit]);
      return { image: car.model ? `gta5/${car.model}.webp` : '', glow: primary, neon: neonOn ? neon : '', plate: car.plate,
        chips: [{ label: 'الأساسي', hex: primary }, { label: 'الثانوي', hex: secondary }, { label: 'اللمعة', hex: colour(f.iColourExtra1)?.hex },
          { label: 'الجنوط', hex: colour(f.iColourExtra2)?.hex }, ...(neonOn ? [{ label: 'النيون', hex: neon }] : []),
          ...(car.mods[20] ? [{ label: 'الدخان', hex: [f.iTyreR, f.iTyreG, f.iTyreB].some(Boolean) ? rgbHex(f.iTyreR, f.iTyreG, f.iTyreB) : '#c8102e' }] : []),
          ...(car.mods[22] > 1 ? [{ label: 'الزينون', hex: GTA5_XENON_HEX[car.mods[22] - 2] }] : [])],
        lines: carLines(slot) };
    };
    const back = [{ label: '↩ رجوع', value: 'back' }];
    // Paint picker: groups of the game's colours, each button shows its colour.
    const pickColour = async (slot, title, current) => {
      const groups = [['معدني', row => /^Metallic/i.test(row.name)], ['مطفي', row => /^Matte/i.test(row.name)],
        ['معادن وكروم', row => !/^(Metallic|Matte|Util|Worn)/i.test(row.name) && /chrome|brushed|metal|gold|alumin|steel|pure/i.test(row.name)],
        ['قديم وشغل', row => /^(Util|Worn)/i.test(row.name)]];
      const rest = colours.filter(row => !groups.some(([, test]) => test(row)));
      if (rest.length) groups.push(['ألوان ثانية', row => rest.includes(row)]);
      const group = await panel({ side: side(), preview: previewOf(slot), text: [`${title} — اختر نوع اللون:`],
        options: groups.map(([label, test]) => ({ label, value: `g:${label}`, detail: `${colours.filter(test).length} لون` })), buttons: back });
      const found = groups.find(([label]) => group === `g:${label}`);
      if (!found) return null;
      const value = await panel({ side: side(), preview: previewOf(slot), text: [`${title} — اختر اللون:`],
        options: colours.filter(found[1]).map(row => ({ label: row.ar || row.name, value: `c:${row.id}`, swatch: row.hex, primary: row.id === current })), buttons: back });
      return String(value).startsWith('c:') ? Number(value.slice(2)) : null;
    };
    // Any shade: the game's own list for this light, plus a box for any colour code (#RRGGBB).
    const pickLight = async (slot, title, list = GTA5_NEONS) => {
      for (;;) {
        const value = await panel({ side: side(), preview: previewOf(slot), text: [title],
          note: 'أو اكتب أي لون تبيه بكود الألوان (مثل #FF0080) واضغط «✓ هذا اللون».',
          field: { label: 'كود اللون:', value: '#', max: 7 },
          options: list.map(([label, rgb], index) => ({ label, value: `l:${index}`, swatch: rgb.some(Boolean) ? rgbHex(...rgb) : '#c8102e' })),
          buttons: [{ label: '✓ هذا اللون', value: 'code', primary: true }, ...back] });
        if (String(value).startsWith('l:')) return list[Number(value.slice(2))][1];
        if (value !== 'code') return null;
        const code = panelField.trim().replace(/^#?/, '');
        if (/^[0-9a-f]{6}$/i.test(code)) return [0, 2, 4].map(at => parseInt(code.slice(at, at + 2), 16));
      }
    };
    const pickNumber = async (slot, title, count, current, zero = 'الأصلي') => {
      const value = await panel({ side: side(), preview: previewOf(slot), text: [title],
        options: [{ label: zero, value: 'n:0', primary: !current },
          ...Array.from({ length: count }, (_, index) => ({ label: `رقم ${index + 1}`, value: `n:${index + 1}`, primary: current === index + 1 }))], buttons: back });
      return String(value).startsWith('n:') ? Number(value.slice(2)) : null;
    };
    const pickModel = async slot => {
      const car = work.get(slot);
      const family = familyOf(slot);
      const list = vehicles.filter(v => (GTA5_FAMILY[v.type] || 'road') === family);
      const groups = [...new Set(list.map(v => v.class))];
      let group = groups[0];
      if (groups.length > 1) {
        const value = await panel({ side: side(), preview: previewOf(slot), text: ['🔁 اختر الفئة:'],
          options: groups.map(key => ({ label: GTA5_CLASSES[key] || key, value: `class:${key}`, detail: `${list.filter(v => v.class === key).length} مركبة` })), buttons: back });
        group = String(value).startsWith('class:') ? value.slice(6) : null;
      }
      if (!group) return;
      const value = await panel({ side: side(), text: [`🔁 ${GTA5_CLASSES[group] || group} — اختر المركبة:`], gamesClass: 'smsm-easy-cars',
        note: 'المكتوب عليها «أونلاين» من تحديثات الأونلاين: تطلع في القصة إذا لعبتك محدّثة.',
        games: list.filter(v => v.class === group).map(v => ({ label: v.display, image: `gta5/${v.name}.webp`, value: `model:${v.name}`,
          selected: car.model === v.name, detail: `${GTA5_KINDS[v.type] || ''}${v.dlc ? ' · أونلاين' : ''}` })), buttons: back });
      if (!String(value).startsWith('model:')) return;
      const next = byName.get(value.slice(6));
      Object.assign(car, { model: next.name, hash: next.hash, mods: car.mods.map(() => 0), vars: car.vars.map(() => 0) });
      car.fields.iLivery = -1;
      if (next.wheel != null) car.fields.iWheelType = next.wheel;
    };
    // New save slot: the character loads in already driving the chosen vehicle.
    const SPAWN_TYPES = ['CAR', 'BIKE', 'QUADBIKE', 'BICYCLE', 'HELI', 'PLANE'];
    const pickSpawn = async () => {
      const ride = vehicles.filter(v => SPAWN_TYPES.includes(v.type));
      const groups = [...new Set(ride.map(v => v.class))];
      const value = await panel({ side: side(), text: ['🚘 تهكير سيارات — اختر الفئة:'],
        note: `أسوي خانة حفظ جديدة باسم المركبة. من «تحميل لعبة» تختارها وتدخل وأنت راكب فيها، في نفس مكان خانتك ${chosen.name}. خانتك الأصلية ما تتغير.`,
        options: [...groups.map(key => ({ label: GTA5_CLASSES[key] || key, value: `class:${key}`, detail: `${ride.filter(v => v.class === key).length} مركبة` })),
          ...(spawn ? [{ label: '✕ لا تسوي خانة جديدة', value: 'none' }] : [])], buttons: back });
      if (leave(value)) return value;
      if (value === 'none') { spawn = ''; rideClear(); return; }
      if (!String(value).startsWith('class:')) return;
      const group = value.slice(6);
      const model = await panel({ side: side(), text: [`🚘 ${GTA5_CLASSES[group] || group} — اختر المركبة:`], gamesClass: 'smsm-easy-cars',
        note: 'المكتوب عليها «أونلاين» من تحديثات الأونلاين: تطلع في القصة إذا لعبتك محدّثة.',
        games: ride.filter(v => v.class === group).map(v => ({ label: v.display, image: `gta5/${v.name}.webp`, value: `model:${v.name}`,
          selected: spawn === v.name, detail: `${GTA5_KINDS[v.type] || ''}${v.dlc ? ' · أونلاين' : ''}` })), buttons: back });
      if (leave(model)) return model;
      if (String(model).startsWith('model:') && model.slice(6) !== spawn) { spawn = model.slice(6); rideBase(spawn); }
    };
    const editPaint = async slot => {
      const car = work.get(slot);
      const f = car.fields;
      const titles = { iColour1: '🎨 اللون الأساسي', iColour2: '🎨 اللون الثانوي', iColourExtra1: '✨ اللمعة', iColourExtra2: '🛞 لون الجنوط' };
      for (;;) {
        const custom = rgbHex(f.iCustomR, f.iCustomG, f.iCustomB);
        const pick = await panel({ side: side(), preview: previewOf(slot), text: ['🎨 الألوان — وش تبي تغيّر؟'],
          note: 'اللمعة تنحط على أي لون حتى المطفي والكروم (الورشة تمنعها). اللون المخصّص واحد: لو خليته للأساسي والثانوي يطلعون نفس اللون.',
          options: [
            { label: '⭐ أشكال جاهزة', value: 'look', primary: true, detail: 'شبح، ذهبي، ثلجي، جمر، كروم أزرق، أمريكي…' },
            { label: '🌈 لون مخصّص للأساسي', value: 'custom1', detail: 'أي درجة تبيها', primary: car.flags['13'], swatch: car.flags['13'] ? custom : undefined },
            { label: '🌈 لون مخصّص للثانوي', value: 'custom2', detail: 'أي درجة تبيها', primary: car.flags['12'], swatch: car.flags['12'] ? custom : undefined },
            { label: titles.iColour1, value: 'iColour1', detail: car.flags['13'] ? 'لون مخصّص' : colourName(f.iColour1), swatch: car.flags['13'] ? custom : colour(f.iColour1)?.hex },
            { label: titles.iColour2, value: 'iColour2', detail: car.flags['12'] ? 'لون مخصّص' : colourName(f.iColour2), swatch: car.flags['12'] ? custom : colour(f.iColour2)?.hex },
            { label: titles.iColourExtra1, value: 'iColourExtra1', detail: colourName(f.iColourExtra1), swatch: colour(f.iColourExtra1)?.hex },
            { label: titles.iColourExtra2, value: 'iColourExtra2', detail: colourName(f.iColourExtra2), swatch: colour(f.iColourExtra2)?.hex },
          ], buttons: back });
        if (leave(pick)) return pick;
        if (pick === 'look') {
          const index = await panel({ side: side(), preview: previewOf(slot), text: ['⭐ اختر شكل جاهز:'],
            options: GTA5_LOOKS.map((look, at) => ({ label: look.label, value: `k:${at}`, detail: look.detail, swatch: colour(look.paint[0])?.hex })), buttons: back });
          const look = GTA5_LOOKS[Number(String(index).slice(2))];
          if (!String(index).startsWith('k:') || !look) continue;
          [f.iColour1, f.iColour2, f.iColourExtra1, f.iColourExtra2] = look.paint;
          car.flags['12'] = false;
          car.flags['13'] = false;
          if (look.neon) { [f.iNeonR, f.iNeonG, f.iNeonB] = look.neon; for (const bit of Object.keys(GTA5_SIDES)) car.flags[bit] = true; }
          if (look.smoke) { car.mods[20] = 1; [f.iTyreR, f.iTyreG, f.iTyreB] = look.smoke; }
          if (look.xenon) car.mods[22] = look.xenon;
          continue;
        }
        if (pick === 'custom1' || pick === 'custom2') {
          const rgb = await pickLight(slot, '🌈 لون مخصّص بأي درجة — اختر أو اكتب كود اللون:', GTA5_NEONS);
          if (!rgb) continue;
          [f.iCustomR, f.iCustomG, f.iCustomB] = rgb;
          car.flags[pick === 'custom1' ? '13' : '12'] = true;
          continue;
        }
        const value = await pickColour(slot, titles[pick], f[pick]);
        if (value == null) continue;
        f[pick] = value;
        if (pick === 'iColour1') car.flags['13'] = false;
        if (pick === 'iColour2') car.flags['12'] = false;
      }
    };
    // Wheel name for a type and saved value (mod index + 1).
    const wheelName = (type, value) => {
      if (!value) return 'الأصلية';
      const row = (wheels[type] || []).find(item => item[0] === value - 1);
      return row ? `${row[1]}${row[3] ? ' (كروم)' : ''}` : `رقم ${value}`;
    };
    // Picture grid of every design of this wheel type, then its versions (plain / chrome / Benny's and F1 versions).
    const pickWheel = async (slot, index) => {
      const car = work.get(slot);
      const type = car.fields.iWheelType;
      const list = wheels[type] || [];
      const title = `🛞 ${GTA5_WHEELS[type]?.[0] || ''}`;
      if (!list.length) return pickNumber(slot, `${title} — اختر الشكل:`, GTA5_WHEELS[type]?.[1] || 10, car.mods[index], 'الجنوط الأصلية');
      const designs = [];
      for (const row of list) if (!row[3] && !designs.some(item => item[2] === row[2])) designs.push(row);
      const now = list.find(row => row[0] === car.mods[index] - 1);
      const value = await panel({ side: side(), text: [`${title} — اختر الجنط (${designs.length} شكل):`], gamesClass: 'smsm-easy-cars smsm-easy-wheels',
        note: now ? `الحين: ${wheelName(type, car.mods[index])}` : 'الحين: الجنوط الأصلية',
        games: designs.map(row => ({ label: row[1], image: `gta5/wheels/${row[2]}.webp`, value: `d:${row[0]}`,
          selected: Boolean(now) && (now[2] === row[2] || (now[3] && now[1] === row[1])) })),
        buttons: [{ label: '↺ الجنوط الأصلية', value: 'stock' }, ...back] });
      if (value === 'stock') return 0;
      if (!String(value).startsWith('d:')) return null;
      const design = list.find(row => row[0] === Number(value.slice(2)));
      const versions = list.filter(row => (!row[3] && row[2] === design[2]) || (row[3] && row[1] === design[1]));
      if (versions.length < 2) return design[0] + 1;
      let plain = 0;
      const pick = await panel({ side: side(), preview: previewOf(slot), text: [`🛞 ${design[1]} — اختر النسخة:`],
        note: 'نفس الشكل بنسخ مختلفة (كروم، أو لون الحافة والخطوط).',
        options: versions.map(row => ({ label: row[3] ? `🪞 ${row[1]} — كروم` : row[1] === design[1] && versions.filter(item => !item[3] && item[1] === row[1]).length > 1 ? `${row[1]} — نسخة ${++plain}` : row[1],
          value: `v:${row[0]}`, primary: car.mods[index] === row[0] + 1 })), buttons: back });
      return String(pick).startsWith('v:') ? Number(pick.slice(2)) + 1 : null;
    };
    const editWheels = async slot => {
      const car = work.get(slot);
      const f = car.fields;
      for (;;) {
        const bike = infoOf(car).type === 'BIKE';
        const pick = await panel({ side: side(), preview: previewOf(slot), text: ['🛞 الجنوط والكفرات:'],
          options: [
            { label: '🛞 نوع الجنوط', value: 'type', detail: GTA5_WHEELS[f.iWheelType]?.[0] || '—' },
            { label: bike ? '🛞 الجنط الأمامي' : '🛞 شكل الجنوط', value: 'rim', detail: wheelName(f.iWheelType, car.mods[23]) },
            ...(bike ? [{ label: '🛞 الجنط الخلفي', value: 'rear', detail: wheelName(f.iWheelType, car.mods[24]) }] : []),
            { label: `${car.vars[0] ? '✓ ' : ''}🛞 كفرات مخصّصة`, value: 'custom', primary: Boolean(car.vars[0]) },
            { label: `${car.flags['9'] ? '✓ ' : ''}🛡️ كفرات ما تنبنشر`, value: 'proof', primary: car.flags['9'] },
            { label: `${car.mods[20] ? '✓ ' : ''}💨 دخان الكفرات`, value: 'smoke', primary: Boolean(car.mods[20]), detail: car.mods[20] ? smokeName([f.iTyreR, f.iTyreG, f.iTyreB]) : 'مطفي',
              swatch: car.mods[20] ? ([f.iTyreR, f.iTyreG, f.iTyreB].some(Boolean) ? rgbHex(f.iTyreR, f.iTyreG, f.iTyreB) : '#c8102e') : undefined },
            ...(car.mods[20] ? [{ label: '💨 طفّ الدخان', value: 'nosmoke' }] : []),
          ], buttons: back });
        if (leave(pick)) return pick;
        if (pick === 'type') {
          const value = await panel({ side: side(), preview: previewOf(slot), text: ['🛞 اختر نوع الجنوط:'],
            note: 'الأنواع اللي عليها «جديد» ما تطلع في الورشة للسيارات العادية، بس اللعبة تركّبها من التخزينة. تحتاج اللعبة محدّثة.',
            options: GTA5_WHEELS.map(([label, count], index) => ({ label, value: `t:${index}`, detail: `${(wheels[index] || []).length || count} جنط${index >= GTA5_WHEEL_NEW ? ' · جديد' : ''}`, primary: f.iWheelType === index })), buttons: back });
          if (String(value).startsWith('t:') && Number(value.slice(2)) !== f.iWheelType) {
            f.iWheelType = Number(value.slice(2));
            car.mods[23] = 0;
            if (bike) car.mods[24] = 0;
            const rim = await pickWheel(slot, 23);
            if (rim != null) car.mods[23] = rim;
          }
        }
        if (pick === 'rim' || pick === 'rear') {
          const index = pick === 'rim' ? 23 : 24;
          const value = await pickWheel(slot, index);
          if (value != null) car.mods[index] = value;
        }
        if (pick === 'custom') car.vars = car.vars.map(() => (car.vars[0] ? 0 : 1));
        if (pick === 'proof') car.flags['9'] = !car.flags['9'];
        if (pick === 'nosmoke') car.mods[20] = 0;
        if (pick === 'smoke') {
          const rgb = await pickLight(slot, '💨 اختر لون دخان الكفرات:', GTA5_SMOKES);
          if (rgb) { car.mods[20] = 1; [f.iTyreR, f.iTyreG, f.iTyreB] = rgb; }
        }
      }
    };
    const editMods = async (slot, names, title, zero) => {
      const car = work.get(slot);
      for (;;) {
        const kit = infoOf(car).mods || {};
        const rows = Object.entries(names).filter(([index]) => kit[index]);
        const pick = await panel({ side: side(), preview: previewOf(slot), text: [title],
          options: [...rows.map(([index, name]) => ({ label: name, value: `m:${index}`, primary: Boolean(car.mods[index]),
            detail: car.mods[index] ? `رقم ${car.mods[index]} من ${kit[index]}` : `${zero} (${kit[index]} خيار)` })),
          ...(names === GTA5_PERFORMANCE ? [{ label: `${car.mods[18] ? '✓ ' : ''}🌀 تيربو`, value: 'turbo', primary: Boolean(car.mods[18]) }] : [])],
          buttons: back });
        if (leave(pick)) return pick;
        if (pick === 'turbo') { car.mods[18] = car.mods[18] ? 0 : 1; continue; }
        const index = Number(String(pick).slice(2));
        const value = await pickNumber(slot, `${names[index]} — اختر:`, kit[index], car.mods[index], zero);
        if (value != null) car.mods[index] = value;
      }
    };
    const editLights = async slot => {
      const car = work.get(slot);
      const f = car.fields;
      for (;;) {
        const pick = await panel({ side: side(), preview: previewOf(slot), text: ['💡 الأنوار والنيون:'],
          options: [
            { label: `${car.mods[22] ? '✓ ' : ''}💡 أنوار زينون`, value: 'xenon', primary: Boolean(car.mods[22]), detail: car.mods[22] ? xenonName(car.mods[22]) : 'مطفية' },
            ...(car.mods[22] ? [{ label: '💡 لون الزينون', value: 'xcolour', detail: xenonName(car.mods[22]), swatch: car.mods[22] > 1 ? GTA5_XENON_HEX[car.mods[22] - 2] : undefined }] : []),
            ...Object.entries(GTA5_SIDES).map(([bit, name]) => ({ label: `${car.flags[bit] ? '✓ ' : ''}🌈 نيون ${name}`, value: `n:${bit}`, primary: car.flags[bit] })),
            { label: '🌈 شغّل النيون من كل الجهات', value: 'all' },
            { label: '🎨 لون النيون', value: 'colour', swatch: rgbHex(f.iNeonR, f.iNeonG, f.iNeonB) },
          ], buttons: back });
        if (leave(pick)) return pick;
        if (pick === 'xenon') car.mods[22] = car.mods[22] ? 0 : 1;
        if (pick === 'xcolour') {
          const value = await panel({ side: side(), preview: previewOf(slot), text: ['💡 اختر لون الزينون:'],
            options: [{ label: 'عادي', value: 'x:1', primary: car.mods[22] === 1 },
              ...GTA5_XENONS.map((label, at) => ({ label, value: `x:${at + 2}`, swatch: GTA5_XENON_HEX[at], primary: car.mods[22] === at + 2 }))], buttons: back });
          if (String(value).startsWith('x:')) car.mods[22] = Number(value.slice(2));
        }
        if (String(pick).startsWith('n:')) { const bit = pick.slice(2); car.flags[bit] = !car.flags[bit]; }
        if (pick === 'all') for (const bit of Object.keys(GTA5_SIDES)) car.flags[bit] = true;
        if (pick === 'colour') {
          const rgb = await pickLight(slot, '🌈 اختر لون النيون:', GTA5_NEONS);
          if (rgb) [f.iNeonR, f.iNeonG, f.iNeonB] = rgb;
        }
      }
    };
    const editPlate = async slot => {
      const car = work.get(slot);
      for (;;) {
        const pick = await panel({ side: side(), preview: previewOf(slot), text: ['🔤 اللوحة والتظليل:'],
          field: { label: 'نص اللوحة (حروف إنجليزي وأرقام، 8 بالكثير):', value: car.plate, max: 8 },
          options: [
            { label: '🔤 شكل اللوحة', value: 'style', detail: GTA5_PLATES[car.fields.iPlateIndex] || '—' },
            { label: '🕶️ تظليل الدريشة', value: 'tint', detail: tintName(car.fields.iWindowTintColour) },
          ],
          buttons: [{ label: '✓ حفظ نص اللوحة', value: 'text', primary: true }, ...back] });
        if (pick === 'text') { car.plate = panelField.toUpperCase().replace(/[^A-Z0-9 ]/g, '').slice(0, 8); continue; }
        if (leave(pick)) return pick;
        if (pick === 'style') {
          const value = await panel({ side: side(), preview: previewOf(slot), text: ['🔤 اختر شكل اللوحة:'], gamesClass: 'smsm-easy-plates',
            note: 'اللوحات اللي عليها «أونلاين» من تحديثات الأونلاين، وتشتغل في القصة بعد.',
            games: GTA5_PLATES.map((label, index) => ({ label: `${car.fields.iPlateIndex === index ? '✓ ' : ''}${label}`, image: `gta5/plates/${index}.svg`,
              value: `p:${index}`, selected: car.fields.iPlateIndex === index, detail: index >= GTA5_PLATE_ONLINE ? '🌐 أونلاين' : 'القصة' })), buttons: back });
          if (String(value).startsWith('p:')) car.fields.iPlateIndex = Number(value.slice(2));
        }
        if (pick === 'tint') {
          const value = await panel({ side: side(), preview: previewOf(slot), text: ['🕶️ اختر التظليل:'],
            options: GTA5_TINTS.map(([id, label]) => ({ label, value: `w:${id}`, primary: car.fields.iWindowTintColour === id })), buttons: back });
          if (String(value).startsWith('w:')) car.fields.iWindowTintColour = Number(value.slice(2));
        }
      }
    };
    async function editCar(slot, ride = false) {
      for (;;) {
        const car = work.get(slot);
        const info = infoOf(car);
        const kit = info.mods || {};
        const road = familyOf(slot) === 'road';
        const action = await panel({ side: side(), preview: previewOf(slot), text: [`🚗 ${nameOf(car)} — وش تبي تعدّل؟`],
          options: [
            { label: '🔁 بدّل المركبة', value: 'model', detail: GTA5_KINDS[info.type] || '' },
            ...(ride ? [{ label: '✕ لا تسوي خانة جديدة', value: 'none', detail: 'تلغي تهكير السيارة' }] : []),
            { label: '🎨 الألوان', value: 'paint', detail: 'الأساسي، الثانوي، اللمعة، لون الجنوط' },
            ...(road ? [
              { label: '🛞 الجنوط والكفرات', value: 'wheels', detail: 'النوع والشكل، كفرات مخصّصة، ما تنبنشر، الدخان' },
              { label: '🔧 القطع', value: 'parts', disabled: !Object.keys(GTA5_PARTS).some(index => kit[index]),
                detail: Object.keys(GTA5_PARTS).some(index => kit[index]) ? 'سبويلر، صدامات، شكمان، كبوت…' : 'هالمركبة ما لها قطع' },
              { label: '⚙️ الأداء', value: 'performance', detail: 'المكينة، الفرامل، القير، المساعدات، الدروع، التيربو' },
              { label: '💡 الأنوار والنيون', value: 'lights', detail: 'زينون، ونيون من كل جهة ولونه' },
              { label: '🔤 اللوحة والتظليل', value: 'plate', detail: `${car.plate || 'بدون لوحة'} · ${tintName(car.fields.iWindowTintColour)}` },
              { label: '🎭 الملصق', value: 'livery', detail: car.fields.iLivery >= 0 ? `رقم ${car.fields.iLivery + 1}` : 'بدون' },
              { label: '⭐ عدّلها كامل', value: 'max', primary: true, detail: 'أعلى أداء + تيربو + زينون + كفرات ما تنبنشر' },
            ] : []),
          ],
          buttons: [...(diff(slot) ? [{ label: '↺ ألغِ تعديلات هالمركبة', value: 'reset' }] : []),
            ...(ride ? [{ label: '✓ كمّل للتأكيد', value: 'done', primary: true }, { label: '↩ رجوع', value: 'back' }] : [{ label: '↩ رجوع للكراج', value: 'back' }])] });
        let next = null;
        if (leave(action)) return action;
        if (action === 'reset') work.set(slot, copy(original.get(slot)));
        if (action === 'max') {
          for (const index of Object.keys(GTA5_PERFORMANCE)) if (kit[index]) car.mods[index] = kit[index];
          car.mods[18] = 1;
          car.mods[22] = car.mods[22] || 1;
          car.flags['9'] = true;
        }
        if (action === 'done') return 'done';
        if (action === 'none') { spawn = ''; rideClear(); return 'cleared'; }
        if (action === 'model' && ride) {
          next = await pickSpawn();
          if (!spawn) return 'cleared';
        } else if (action === 'model') await pickModel(slot);
        if (action === 'paint') next = await editPaint(slot);
        if (action === 'wheels') next = await editWheels(slot);
        if (action === 'parts') next = await editMods(slot, GTA5_PARTS, '🔧 القطع — اختر القطعة:', 'الأصلي');
        if (action === 'performance') next = await editMods(slot, GTA5_PERFORMANCE, '⚙️ الأداء — اختر:', 'بدون تطوير');
        if (action === 'lights') next = await editLights(slot);
        if (action === 'plate') next = await editPlate(slot);
        if (action === 'livery') {
          const value = await pickNumber(slot, '🎭 اختر الملصق (يطلع بس إذا المركبة لها ملصقات):', 10, car.fields.iLivery + 1, 'بدون ملصق');
          if (value != null) car.fields.iLivery = value - 1;
        }
        if (String(next).startsWith('side:')) return next;
      }
    }
    for (;;) {
      let picked;
      if (section === 'money') {
        picked = await panel({ side: side(), text: ['💰 فلوس كل شخصية — اكتب المبلغ اللي تبيه:'],
          note: 'أعلى مبلغ 2,000,000,000.',
          rows: [{ head: '💰 الفلوس', items: Object.keys(GTA5_PEOPLE).filter(key => chosen.money[key] != null).map(key => ({
            id: key, label: GTA5_PEOPLE[key], amount: Math.max(1, Number(chosen.money[key])), value: money.get(key) ?? null, max: 2000000000 })) }],
          onRow: (key, value) => { if (value == null) money.delete(key); else money.set(key, value); },
          buttons: [{ label: '💰 كلهم 999,999,999', value: 'max', primary: true }, ...(money.size ? [{ label: '↺ خلّها زي ما كانت', value: 'reset' }] : [])] });
        if (picked === 'max') for (const key of Object.keys(GTA5_PEOPLE)) if (chosen.money[key] != null) money.set(key, 999999999);
        if (picked === 'reset') money.clear();
      } else if (section === 'skills') {
        picked = await panel({ side: side(), text: ['💪 القدرات — اختر الشخصية اللي تبي قدراتها كلها 100%:'],
          note: 'التحمّل، والقوة، والتنفّس، والسواقة، والطيران، والتصويب، والتخفّي.',
          options: Object.keys(GTA5_PEOPLE).map(key => {
            const now = chosen.skills[key] || {};
            const full = Object.keys(GTA5_SKILLS).every(skill => now[skill] >= 100);
            return { label: `${skills.has(key) ? '✓ ' : ''}${GTA5_PEOPLE[key]}`, value: `who:${key}`, primary: skills.has(key), disabled: full,
              detail: full ? 'كلها 100% ✓' : Object.keys(GTA5_SKILLS).map(skill => `${GTA5_SKILLS[skill]} ${now[skill] ?? '?'}`).join(' · ') };
          }),
          buttons: [{ label: '💪 الثلاثة كلهم', value: 'all', primary: true }] });
        if (String(picked).startsWith('who:')) { const key = picked.slice(4); if (skills.has(key)) skills.delete(key); else skills.add(key); }
        if (picked === 'all') for (const key of Object.keys(GTA5_PEOPLE)) skills.add(key);
      } else if (section === 'director') {
        const names = { BitsetCharacterStoryUnlock: '🎭 شخصيات القصة', BitsetCharacterHeistUnlock: '💰 شخصيات السرقات', BitsetCharacterSpecialUnlock: '⭐ الشخصيات الخاصة',
          BitsetCharacterAnimalUnlock: '🐾 الحيوانات', BitsetTravelLocationRevealed: '🗺️ أماكن السفر' };
        const now = chosen.director || {};
        const full = Object.values(now).length && Object.values(now).every(([have, all]) => have >= all);
        picked = await panel({ side: side(), text: ['🎬 وضع المخرج — افتح كل شي:'],
          note: 'وضع المخرج من القائمة السريعة في اللعبة. تلعب فيه بأي شخصية أو حيوان وتسافر لأي مكان (أوفلاين).',
          options: [{ label: `${director ? '✓ ' : ''}🎬 افتح كل وضع المخرج`, value: 'toggle', primary: director, disabled: full && !director,
            detail: full ? 'كله مفتوح ✓' : 'كل الشخصيات والحيوانات وأماكن السفر' },
            ...Object.entries(names).filter(([key]) => now[key]).map(([key, label]) => ({ label, value: 'info', disabled: true,
              detail: `${director ? now[key][1] : now[key][0]} من ${now[key][1]}${director && now[key][0] < now[key][1] ? ` (كان ${now[key][0]})` : ''}` }))] });
        if (picked === 'toggle') director = !director;
      } else if (section === 'progress') {
        const now = chosen.completion || {};
        const have = chosen.collect || {};
        const fullList = now.all && now.done >= now.all;
        picked = await panel({ side: side(), text: ['🏆 المهمات والمقتنيات:'],
          note: `نسبة إنجاز اللعبة الحين ${now.percent ?? '?'}%. «كل القائمة منجزة» تعلّم كل شي في قائمة الإنجاز (المهمات والنشاطات والأحداث) وتخلي النسبة 100%. والمقتنيات تنجمع كلها وتجيك جايزتها لما تدخل اللعبة.`,
          options: [{ label: `${finish ? '✓ ' : ''}🏆 كل قائمة الإنجاز منجزة (100%)`, value: 'finish', primary: finish, disabled: fullList && !finish,
            detail: fullList ? 'كلها منجزة ✓' : `منجز ${now.done ?? '?'} من ${now.all ?? '?'}` },
            ...Object.entries(GTA5_COLLECT).filter(([key]) => have[key]).map(([key, label]) => {
              const [got, all] = have[key];
              return { label: `${collect.has(key) ? '✓ ' : ''}${label}`, value: `c:${key}`, primary: collect.has(key), disabled: got >= all && !collect.has(key),
                detail: got >= all ? `${all} من ${all} ✓` : `عندك ${got} من ${all}` };
            })],
          buttons: [{ label: '🏆 كل شي', value: 'everything', primary: true }] });
        if (picked === 'finish') finish = !finish;
        if (String(picked).startsWith('c:')) { const key = picked.slice(2); if (collect.has(key)) collect.delete(key); else collect.add(key); }
        if (picked === 'everything') {
          if (!(now.all && now.done >= now.all)) finish = true;
          for (const [key, [got, all]] of Object.entries(have)) if (got < all && GTA5_COLLECT[key]) collect.add(key);
        }
      } else if (section === 'properties') {
        const owners = chosen.properties || {};
        const free = Object.keys(GTA5_PROPERTIES).filter(name => name in owners && owners[name] === null);
        picked = await panel({ side: side(), text: ['🏢 العقارات — اللي محد ماخذه تقدر تعطيه لأي شخصية:'],
          note: 'العقار يصير ملك الشخصية ويجيب له دخل كل أسبوع في اللعبة. العقارات المملوكة ما تتغيّر.',
          options: Object.entries(GTA5_PROPERTIES).filter(([name]) => name in owners).map(([name, label]) => {
            const owner = owners[name];
            const taker = buy.get(name);
            return { label: `${taker ? '✓ ' : ''}${label}`, value: `prop:${name}`, primary: Boolean(taker), disabled: owner !== null,
              detail: owner !== null ? `ملك ${GTA5_PEOPLE[owner]} ✓` : taker ? `بيصير ملك ${GTA5_PEOPLE[taker]}` : 'محد ماخذه' };
          }),
          buttons: free.length ? Object.keys(GTA5_PEOPLE).map(key => ({ label: `🏢 كل الباقي لـ${GTA5_PEOPLE[key]}`, value: `allto:${key}`, primary: key === '0' })) : [] });
        if (String(picked).startsWith('allto:')) for (const name of free) buy.set(name, picked.slice(6));
        if (String(picked).startsWith('prop:')) {
          const name = picked.slice(5);
          const who = await panel({ side: side(), text: [`${GTA5_PROPERTIES[name]} — لمين؟`],
            options: [...Object.keys(GTA5_PEOPLE).map(key => ({ label: `${buy.get(name) === key ? '✓ ' : ''}${GTA5_PEOPLE[key]}`, value: `to:${key}`, primary: buy.get(name) === key })),
              ...(buy.has(name) ? [{ label: '✕ لا تعطيه لأحد', value: 'none' }] : [])],
            buttons: [{ label: '↩ رجوع', value: 'back' }] });
          if (String(who).startsWith('to:')) buy.set(name, who.slice(3));
          else if (who === 'none') buy.delete(name);
          else if (String(who).startsWith('side:')) picked = who;
        }
      } else if (GTA5_PERSON[section]) {
        // The three characters as picture cards; open one to tick what to give them.
        const rows = GTA5_PERSON[section];
        const titles = { people: '👥 الشخصيات — اختر الشخصية:', weapons: '🔫 الأسلحة — اختر الشخصية:', clothes: '👕 الملابس والوشوم — اختر الشخصية:' };
        const notes = { people: 'الصحة والدرع والنجوم والقدرة الخاصة. تنحفظ للشخصية لما تبدّل لها.',
          weapons: 'كل الأسلحة الأساسية في اللعبة مع ذخيرتها كاملة، وأسلحة التحديثات اللي عنده تتعبّى ذخيرتها.',
          clothes: 'كل الملابس اللي تنباع في محلات اللعبة تصير في دولاب الشخصية بدون ما تشتريها. تلبسها من الدولاب في اللعبة. والوشوم كلها تنفتح في محل الوشم.' };
        picked = await panel({ side: side(), text: [titles[section]], note: notes[section], gamesClass: 'smsm-easy-people',
          games: Object.keys(GTA5_PEOPLE).map(key => {
            const now = chosen.people?.[key] || {};
            const set = people.get(key) || new Set();
            const ticked = rows.filter(([name]) => set.has(name));
            return { label: `${ticked.length ? '✓ ' : ''}${GTA5_PEOPLE[key]}`, image: `gta5/people/${key}.webp`, value: `who:${key}`, selected: Boolean(ticked.length),
              detail: ticked.length ? ticked.map(([, label]) => label.replace(/^\S+\s/u, '')).join('، ') : rows.map(([, , detail]) => detail(now)).join(' · ') };
          }),
          buttons: rows.map(([name, label]) => ({ label: `${label} للثلاثة`, value: `all:${name}`, primary: true })) });
        const toggle = (key, name, on) => {
          const set = people.get(key) || new Set();
          if (on ?? !set.has(name)) set.add(name); else set.delete(name);
          if (name === 'weapons' && set.has('weapons')) set.delete('ammo');
          if (name === 'ammo' && set.has('ammo')) set.delete('weapons');
          people.set(key, set);
        };
        if (String(picked).startsWith('all:')) for (const key of Object.keys(GTA5_PEOPLE)) toggle(key, picked.slice(4), true);
        while (String(picked).startsWith('who:')) {
          const key = picked.slice(4);
          const now = chosen.people?.[key] || {};
          const set = people.get(key) || new Set();
          const owned = new Set(now.weaponList || []);
          const giving = set.has('weapons');
          const list = section === 'weapons' ? [...new Set([...GTA5_BASE_WEAPONS, ...(now.weaponList || [])])] : [];
          picked = await panel({ side: side(), text: [`${GTA5_PEOPLE[key]} — ${titles[section].split(' — ')[0].replace(/^\S+\s/u, '')}:`],
            note: section === 'weapons' ? `عنده ${owned.size} سلاح. اللي عليه ✓ عنده${giving ? '، و«+» ينضاف له' : ''}.` : notes[section],
            options: rows.map(([name, label, detail, full]) => ({ label: `${set.has(name) ? '✓ ' : ''}${label}`, value: `p:${name}`,
              primary: set.has(name), disabled: !set.has(name) && full(now), detail: full(now) && !set.has(name) ? `${detail(now)} ✓` : detail(now) })),
            games: list.map(name => ({ label: `${owned.has(name) ? '✓ ' : giving ? '+ ' : ''}${GTA5_WEAPON_NAMES[name] || name}`,
              image: `gta5/weapons/${name.toLowerCase()}.webp`, value: `w:${name}`, selected: owned.has(name) || giving,
              detail: owned.has(name) ? 'عنده' : giving ? 'بينضاف' : 'ما عنده' })),
            gamesClass: 'smsm-easy-weapons',
            buttons: [{ label: '↩ رجوع', value: 'back' }] });
          if (String(picked).startsWith('p:')) { toggle(key, picked.slice(2)); picked = `who:${key}`; }
          else if (String(picked).startsWith('w:')) picked = `who:${key}`;
        }
      } else if (section === 'ride') {
        picked = spawn && work.has(RIDE) ? await editCar(RIDE, true) : await pickSpawn();
        if (picked === 'back') section = 'money';
        if (picked === 'done') section = 'confirm';
      } else {
        picked = await panel({ side: side(), text: ['✓ هذي تعديلاتك:', ...summary()],
          note: spawn ? `أسوي خانة حفظ جديدة في تخزينة «${user.name}» فيها كل تعديلاتك، وأرفعها للبلايستيشن. خانتك ${chosen.name} تبقى مثل ما هي.`
            : `أطبّقها كلها مرة وحدة على خانة الحفظ ${chosen.name} في تخزينة «${user.name}» وأرفعها للبلايستيشن.`,
          buttons: [{ label: '✓ أكّد وركّب', value: 'apply', primary: true }, { label: '↩ رجوع للتعديل', value: 'back' }] });
        if (picked === 'apply') break;
        if (picked === 'back') section = 'money';
      }
      if (String(picked).startsWith('side:')) section = picked.slice(5);
    }
    return { slot: chosen.slot, done: summary(), changes: { money: Object.fromEntries(money), skills: [...skills], director,
      properties: Object.fromEntries(buy), collect: [...collect], completion: finish, spawn,
      people: Object.fromEntries([...people].filter(([, set]) => set.size).map(([key, set]) => [key, Object.fromEntries([...set].map(name => [name, true]))])), garage: changedCars() } };
  }

  async function editJob(api) {
    step(0);
    const data = await window.saveEditor.dl2Weapons?.();
    if (!data?.offer?.length) throw new Error('قائمة الأسلحة ما انقرت. حدّث البرنامج.');
    const game = await panel({ text: ['اختر اللعبة اللي تبي تعدّل تخزينتها:'], note: 'ألعاب ثانية جاية إن شاء الله.',
      games: [{ label: 'داينق لايت 2', cover: 'dyinglight2.jpg', detail: '⚔️ الأسلحة · 🎒 الأغراض · 💰 الفلوس · 👕 السكنات · 🌳 المهارات', value: 'dl2' },
        { label: 'داينق لايت 1', cover: 'dyinglight.jpg', detail: '⚔️ الأسلحة · 🎒 الأغراض · 💰 الفلوس · 🌳 المهارات (بلايستيشن 4)', value: 'dl1' },
        { label: 'قراند 5', cover: 'gta5.jpg', detail: '💰 الفلوس · 💪 القدرات · 🚘 تهكير سيارات (بلايستيشن 4، القصة)', value: 'gta5' }] });
    const isDl1 = game === 'dl1';
    const isGta5 = game === 'gta5';
    const gameName = isGta5 ? 'قراند 5' : isDl1 ? 'داينق لايت' : 'داينق لايت 2';
    const titles = isGta5 ? GTA5_TITLES : isDl1 ? DL1_TITLES : data.titles.map(id => id.toUpperCase());
    step(1);
    const ps5 = await choosePs5(api, { question: 'من أي بلايستيشن؟', key: 'target' });
    const profile = api.currentProfile();
    step(2);
    const { user, list } = await chooseTargetUser(api, '', 'تخزينة أي مستخدم تبي تعدّل؟');
    if (!/^[0-9a-f]{16}$/i.test(String(user.accountId || ''))) {
      throw new Error('ما عرفت رقم حساب هذا المستخدم. اختر «حدّث قائمة المستخدمين» وجرّب مرة ثانية.');
    }

    // The user's own DL2 save must be on the PC (we edit it and send it back).
    step(3);
    let own = savesOf(list.entries, user.id).find(entry => titles.includes(String(entry.title).toUpperCase()));
    if (!own?.downloaded) {
      const browse = await readSaves(api, user.accountId);
      own = savesOf(browse.entries, user.id).find(entry => titles.includes(String(entry.title).toUpperCase()));
      if (!own) {
        await finishSession(api);
        throw new Error(`ما لقيت حفظ ${gameName} عند «${user.name}». افتح اللعبة بهذا الحساب وسوّ حفظ، بعدين جرّب مرة ثانية.`);
      }
      tell('أسحب تخزينتك من البلايستيشن…');
      await api.download([own.id]);
      await finishSession(api);
      await panel({ text: ['تمام ✓ سحبت تخزينتك.', 'انتظر البلايستيشن لين يعيد التشغيل ويرجع للشاشة الرئيسية.'],
        buttons: [{ label: 'رجع، كمّل', value: 'go', primary: true }] });
    }
    const titleId = String(own.title).toUpperCase();

    step(4);
    tell(isGta5 ? 'أفتح تخزينتك وأقرأ خانات الحفظ… ممكن تاخذ دقيقة.' : 'أفتح تخزينتك وأقرأ أسلحتك وأغراضك… ممكن تاخذ دقيقة.');
    const opened = await window.saveEditor.dl2Open({ profile, userId: user.id, titleId, ...api.jobOptions() });
    let editId = opened.editId;
    try {
      checkCancelled();
      if (opened.game === 'gta5') {
        const { slot, changes, done } = await gta5Edit(opened, user);
        step(5);
        tell([`أطبّق تعديلاتك وأشفّر التخزينة على حساب «${user.name}»… لا تقفل البرنامج.`]);
        const result = await window.saveEditor.dl2Apply({ editId, accountId: user.accountId, ...api.jobOptions(), slot, gta5: changes });
        editId = null;
        checkCancelled();
        step(6);
        await uploadNow(api, { user, ps5, count: 1, replacing: true, request: { folders: [result.folder] } });
        await finished([`خلصت ✓ طبّقت ${done.length} تعديل على تخزينة «${user.name}».`, ...done.map(line => `• ${line}`),
          'افتح قراند 5 وحمّل نفس خانة الحفظ 🎮']);
        return;
      }
      // Dying Light 1: pick the game slot (each slot is its own character).
      let slot = 0;
      if (opened.game === 'dl1') {
        const slots = opened.slots || [];
        const levels = info => Object.keys(DL1_TREES).filter(key => info.trees?.[key]).map(key => `${DL1_TREES[key].replace(/^\S+\s/, '')} ${info.trees[key].level}`).join(' · ');
        if (slots.length > 1) {
          const value = await panel({ text: ['أي خانة حفظ تبي تعدّل؟'], note: 'كل خانة شخصية لحالها.',
            options: slots.map(info => ({ label: `💾 الخانة ${info.name}`, detail: levels(info) || `${info.items.length} غرض`, value: `slot:${info.slot}` })) });
          slot = Number(String(value).slice(5)) || 0;
        }
        const chosen = slots.find(info => info.slot === slot) || slots[0];
        Object.assign(opened, { weapons: chosen.weapons || [], items: chosen.items, trees: chosen.trees, outfits: [], skills: chosen.skills ?? null,
          cash: chosen.cash ?? null, offer: chosen.offer || null, ammo: chosen.ammo || [], plans: chosen.plans || [] });
      }
      if (!isDl1 && opened.extras) opened.cash = opened.extras.cash ?? null;
      // Saved IDs carry a level/rarity tail (e.g. _fpp_r24): drop it to find the weapon's name.
      const nameOf = id => {
        const key = String(id).toLowerCase();
        const found = data.offer.find(item => item.id.toLowerCase() === key)?.name || data.names[key];
        if (found) return found;
        let base = key.replace(/(_fpp)?(_r\d+)?$/, '').replace(/_fpp$/, '');
        while (base.includes('_')) {
          if (data.names[base]) return data.names[base];
          base = base.slice(0, base.lastIndexOf('_'));
        }
        return weaponKind(key);
      };
      // The weapon's picture from the game, or its type's icon when there is none.
      const plain = text => String(text).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const imageOf = item => {
        const images = data.images || {};
        const name = String(item.name || '');
        return images[plain(name)] || images[plain(name.replace(/^(Nocturnal|Legendary)\s+/i, ''))] || `weapons/${item.group}.svg`;
      };
      // Dying Light 1: weapon names are ours, any weapon fits any slot, and the list comes from the save reader.
      const mine = isDl1
        ? opened.weapons.map(item => ({ ...item, name: dl1WeaponName(item.id), group: dl1WeaponGroup(item.id), slot: Infinity }))
          .map(item => ({ ...item, image: `weapons/${item.group}.svg` }))
        : opened.weapons.map(item => ({ ...item, name: nameOf(item.id), group: weaponGroup(item.id) }))
          .map(item => ({ ...item, image: imageOf(item) }));
      const offer = isDl1
        ? (opened.offer?.weapons || []).map(id => ({ id, name: dl1WeaponName(id), group: dl1WeaponGroup(id), image: `weapons/${dl1WeaponGroup(id)}.svg` }))
        : data.offer.map(item => ({ ...item, image: imageOf(item) }));
      const nameOfMine = id => (isDl1 ? dl1WeaponName(id) : nameOf(id));
      const itemLabel = id => (isDl1 ? dl1Name(id) : itemName(id));
      let cash = null; // Dying Light 1 money (null = unchanged)
      // DL1 weapon upgrades: ID -> { plan, parts, tough }, the same for every weapon, and ammo counts.
      const upgrades = new Map();
      const upgradeAll = { parts: false, tough: false };
      const ammoEdits = new Map();
      const planName = plan => DL1_PLANS[plan] || String(plan || 'None').replace(/^Craftplan_/, '').replace(/_/g, ' ');
      const ammoName = id => DL1_AMMO[id] || `🏹 ذخيرة خاصة (${id})`;
      // DL2: health/stamina upgrade levels (inhibitors) and unbreakable hand weapons.
      const extras = (!isDl1 && opened.extras) || {};
      const VITAL_TOP = 26;
      const VITAL_NAMES = { health: '❤️ الصحة', stamina: '⚡ التحمّل' };
      const vitals = new Map();
      let tough = false;
      const stock = (opened.items || []).map(item => ({ ...item, name: isDl1 ? dl1Name(item.id) : itemName(item.id), group: isDl1 ? dl1Group(item.id) : itemGroup(item.id) }));
      if (!mine.length && !stock.length && !Object.keys(opened.trees || {}).length) throw new Error('ما لقيت أسلحة ولا أغراض أقدر أعدّلها في تخزينتك.');
      const swaps = new Map(); // old ID -> new weapon
      const amounts = new Map(); // item ID -> new amount
      const treesFound = opened.trees || {};
      const TREE_NAMES = isDl1 ? DL1_TREES : { parkour: '🏃 الباركور', combat: '🗡️ القتال' };
      const topOf = key => treesFound[key]?.top || 25;
      const trees = new Set(); // skill trees to raise to the top level
      // New items copied into the stash: ID -> { id, like (an item of the same kind you have), name }.
      const adds = new Map();
      const owned = new Set((opened.outfits || []).map(id => String(id).toLowerCase()));
      const outfitLike = id => {
        const mineOutfits = opened.outfits || [];
        return mineOutfits.find(other => outfitPart(other) === outfitPart(id)) || mineOutfits[0] || '';
      };
      const weaponLike = item => (isDl1 ? item.id : (mine.find(other => other.group === item.group) || mine[0] || {}).id || '');
      // Skills to learn (each with its own record in the save, like the game does when you buy it).
      const knownSkills = Array.isArray(opened.skills) ? new Set(opened.skills.map(name => String(name).toLowerCase())) : null;
      const learn = new Set();
      const skillTrees = isDl1 ? DL1_SKILLS : SKILLS;
      const skillName = id => Object.values(skillTrees).flat().find(([key]) => key === id)?.[1] || id;
      const missingSkills = tree => (skillTrees[tree] || []).filter(([id]) => knownSkills && !knownSkills.has(id.toLowerCase()));
      // DL1 items you don't have at all (they're added to the stash with 999).
      const missingItems = () => (opened.offer?.items || []).filter(id => !stock.some(item => item.id.toLowerCase() === id.toLowerCase()) && !adds.has(id));
      const total = () => swaps.size + amounts.size + trees.size + adds.size + learn.size + (cash === null ? 0 : 1) + upgrades.size + ammoEdits.size + (upgradeAll.parts || upgradeAll.tough ? 1 : 0) + vitals.size + (tough ? 1 : 0);
      let section = mine.length ? 'weapons' : stock.length ? 'items' : 'skills';
      // The sections menu on the right (with how many edits each has) and the confirm button.
      const side = () => ({ items: [
        { label: '⚔️ الأسلحة', value: 'weapons', active: section === 'weapons', badge: (swaps.size + upgrades.size + (upgradeAll.parts || upgradeAll.tough ? 1 : 0) + (tough ? 1 : 0)) || '', disabled: !mine.length },
        { label: '🎒 الأغراض', value: 'items', active: section === 'items', badge: (amounts.size + ammoEdits.size + [...adds.values()].filter(add => add.kind === 'item').length + (cash === null ? 0 : 1)) || '', disabled: !stock.length && !isDl1 },
        { label: '👕 السكنات', value: 'skins', active: section === 'skins', badge: [...adds.values()].filter(add => add.kind === 'outfit').length || '', disabled: !(opened.outfits || []).length },
        { label: isDl1 ? '🌳 المهارات والمستويات' : '🌳 المهارات', value: 'skills', active: section === 'skills', badge: (trees.size + learn.size + vitals.size) || '', disabled: !Object.keys(treesFound).length && !knownSkills },
        { label: `✓ أكّد التعديلات${total() ? ` (${total()})` : ''}`, value: 'confirm', active: section === 'confirm', primary: true, disabled: !total() },
      ].filter(item => !isDl1 || item.value !== 'skins') });
      const summary = () => [
        ...(cash === null ? [] : [`💰 الفلوس: ${Number(opened.cash ?? 0).toLocaleString('en')} ← ${cash.toLocaleString('en')}`]),
        ...[...swaps].map(([from, to]) => `⚔️ ${nameOfMine(from)} ← ${to.name}`),
        ...[...upgrades].map(([id, spec]) => `🔧 ${nameOfMine(id)}: ${[spec.plan ? planName(spec.plan) : '', spec.parts ? 'أقوى قطع تطوير' : '', spec.tough ? 'ما ينكسر' : ''].filter(Boolean).join(' + ')}`),
        ...(upgradeAll.parts || upgradeAll.tough ? [`🔧 كل الأسلحة: ${[upgradeAll.parts ? 'أقوى قطع تطوير' : '', upgradeAll.tough ? 'ما تنكسر' : ''].filter(Boolean).join(' + ')}`] : []),
        ...[...vitals].map(([key, value]) => `${VITAL_NAMES[key]}: مستوى ${extras[key] ?? 0} ← ${value}`),
        ...(tough ? [`🛡️ أسلحتك ما تنكسر (${extras.weak} سلاح)`] : []),
        ...[...ammoEdits].map(([id, value]) => `${ammoName(id)}: ${(opened.ammo || []).find(row => String(row.id) === String(id))?.amount ?? '?'} ← ${value}`),
        ...[...amounts].map(([id, value]) => `🎒 ${itemLabel(id)}: ${stock.find(item => item.id === id)?.amount ?? '?'} ← ${value}`),
        ...[...trees].map(key => `🌳 ${TREE_NAMES[key]}: مستوى ${treesFound[key]?.level ?? '?'} ← ${topOf(key)}`),
        ...(learn.size > 8 ? [`🌟 تفتح ${learn.size} مهارة`] : [...learn].map(id => `🌟 تفتح مهارة «${skillName(id)}»`)),
        ...['weapon', 'outfit', 'item'].flatMap(kind => {
          const list = [...adds.values()].filter(add => add.kind === kind);
          if (list.length <= 8) return list.map(add => `➕ ${add.name} (في الصندوق)`);
          return [`➕ ${list.length} ${{ weapon: 'سلاح', outfit: 'قطعة سكن', item: 'غرض' }[kind]} جديدة (في الصندوق)`];
        }),
      ];
      for (;;) {
        let picked;
        if (section === 'weapons') {
          // Your weapons (a swapped one shows what it becomes).
          picked = await panel({ side: side(),
            text: ['⚔️ أسلحتك — اختر السلاح اللي تبي تبدّله:'], gamesClass: 'smsm-easy-weapons',
            note: 'السلاح ينبدل في كل مكان هو فيه (الشنطة والصندوق والاختصارات).',
            games: mine.map(item => {
              const into = swaps.get(item.id);
              const better = upgrades.has(item.id);
              return { label: into ? `${item.name} ← ${into.name}` : item.name, image: (into || item).image,
                detail: into ? '✓ بيتبدّل' : better ? '🔧 بيتطوّر' : isDl1 && item.plan && item.plan !== 'None' ? `${WEAPON_GROUPS[item.group]} · ${planName(item.plan)}` : WEAPON_GROUPS[item.group],
                value: `mine:${item.id}`, selected: Boolean(into) || better };
            }),
            buttons: [
              { label: '➕ أضف سلاح جديد', value: 'add', primary: true },
              ...(!isDl1 && extras.weak ? [{ label: `${tough ? '✓ ' : ''}🛡️ أسلحتي ما تنكسر (${extras.weak})`, value: 'tough', primary: tough }] : []),
              ...(isDl1 ? [{ label: `🔧 طوّر كل الأسلحة${upgradeAll.parts || upgradeAll.tough ? ' ✓' : ''}`, value: 'upall', primary: upgradeAll.parts || upgradeAll.tough }] : []),
              { label: `➕ أضف كل الأسلحة (${offer.length})`, value: 'addall' },
              ...([...adds.values()].some(add => add.kind === 'weapon') ? [{ label: '↺ ألغِ الأسلحة المضافة', value: 'unadd' }] : []),
              ...(swaps.size ? [{ label: '↺ ألغِ تبديل الأسلحة', value: 'clear' }] : []),
            ],
          });
          if (picked === 'clear') { swaps.clear(); continue; }
          if (picked === 'tough') { tough = !tough; continue; }
          if (picked === 'upall') {
            // Best upgrade parts and/or top durability on every weapon (also the ones you add).
            for (;;) {
              picked = await panel({ side: side(), text: ['🔧 طوّر كل أسلحتك مرة وحدة:'], note: 'اضغط الخيار عشان تشغّله أو تطفيه. ينطبق كمان على الأسلحة اللي تضيفها.',
                options: [
                  { label: `${upgradeAll.parts ? '✓ ' : ''}⚙️ أقوى قطع تطوير`, detail: 'كل خانات التطوير تصير: ضرر 2 + متانة 2 + توازن 2', value: 'parts', primary: upgradeAll.parts },
                  { label: `${upgradeAll.tough ? '✓ ' : ''}🛡️ أسلحة ما تنكسر`, detail: 'المتانة تصير 9999 (الأسلحة اليدوية)', value: 'tough', primary: upgradeAll.tough },
                ],
                buttons: [{ label: '✓ تمام', value: 'back', primary: true }] });
              if (picked === 'parts' || picked === 'tough') { upgradeAll[picked] = !upgradeAll[picked]; continue; }
              break;
            }
            if (!String(picked).startsWith('side:')) continue;
          }
          if (picked === 'addall') {
            // Every weapon of the list you don't have yet, all into the stash.
            const have = new Set(mine.map(item => item.id.toLowerCase()));
            for (const item of offer) if (!have.has(item.id.toLowerCase()) && !adds.has(item.id) && weaponLike(item)) adds.set(item.id, { id: item.id, like: weaponLike(item), name: item.name, kind: 'weapon' });
            continue;
          }
          if (picked === 'unadd') { for (const [id, add] of [...adds]) if (add.kind === 'weapon') adds.delete(id); continue; }
          if (picked === 'add') {
            // A new weapon (any length): a copy of one of yours, renamed, put in the stash.
            const groups = Object.keys(WEAPON_GROUPS).filter(group => offer.some(item => item.group === group));
            picked = await panel({ side: side(), text: ['➕ سلاح جديد — وش النوع اللي تبيه؟'], gamesClass: 'smsm-easy-weapons',
              note: 'السلاح الجديد ينضاف في الصندوق، وأسلحتك تبقى زي ما هي.',
              games: groups.map(key => ({ label: WEAPON_GROUPS[key], image: `weapons/${key}.svg`,
                detail: `${offer.filter(item => item.group === key).length} سلاح`, value: key })),
              buttons: [{ label: '↩ رجوع', value: 'back' }] });
            if (WEAPON_GROUPS[picked]) {
              const group = picked;
              picked = await panel({ side: side(), text: ['اختر السلاح اللي تبي تضيفه:'], gamesClass: 'smsm-easy-weapons',
                games: offer.filter(item => item.group === group).map(item => ({ label: item.name, image: item.image,
                  detail: adds.has(item.id) ? '✓ بينضاف (اضغط عشان تلغيه)' : WEAPON_GROUPS[item.group], value: `add:${item.id}`, selected: adds.has(item.id) })),
                buttons: [{ label: '↩ رجوع', value: 'back' }] });
              if (String(picked).startsWith('add:')) {
                const item = offer.find(other => `add:${other.id}` === picked);
                if (adds.has(item.id)) adds.delete(item.id);
                else if (weaponLike(item)) adds.set(item.id, { id: item.id, like: weaponLike(item), name: item.name, kind: 'weapon' });
              }
            }
          }
          if (picked.startsWith('mine:')) {
            const from = mine.find(item => `mine:${item.id}` === picked);
            // Dying Light 1 hand weapons: swap it, or upgrade it (mod, upgrade parts, durability).
            const action = isDl1 && /melee_|shield_/i.test(from.id) ? await panel({ side: side(), text: [`«${from.name}» — وش تبي تسوي فيه؟`],
              options: [{ label: '🔧 طوّره', detail: 'تعديل عنصري، أقوى قطع تطوير، ما ينكسر', value: 'upgrade', primary: true },
                { label: '🔁 بدّله بسلاح ثاني', value: 'swap' }],
              buttons: [{ label: '↩ رجوع', value: 'back' }] }) : 'swap';
            if (action === 'upgrade') {
              for (;;) {
                const spec = upgrades.get(from.id) || {};
                const save = next => { if (Object.keys(next).length) upgrades.set(from.id, next); else upgrades.delete(from.id); };
                const toggle = key => { const next = { ...spec }; if (next[key]) delete next[key]; else next[key] = true; save(next); };
                picked = await panel({ side: side(), text: [`🔧 تطوير «${from.name}»:`], note: 'اضغط الخيار عشان تشغّله أو تطفيه.',
                  options: [
                    ...(/melee_/i.test(from.id) ? [{ label: `🧪 التعديل: ${planName(spec.plan ?? from.plan)}`, detail: spec.plan ? '✓ بيتغيّر' : 'اضغط عشان تختار تعديل', value: 'plan', primary: Boolean(spec.plan) }] : []),
                    { label: `${spec.parts ? '✓ ' : ''}⚙️ أقوى قطع تطوير`, detail: 'ضرر 2 + متانة 2 + توازن 2 في كل خانة', value: 'parts', primary: Boolean(spec.parts) },
                    { label: `${spec.tough ? '✓ ' : ''}🛡️ ما ينكسر`, detail: 'المتانة تصير 9999', value: 'tough', primary: Boolean(spec.tough) },
                  ],
                  buttons: [{ label: '✓ تمام', value: 'back', primary: true }, ...(upgrades.has(from.id) ? [{ label: '↺ ألغِ التطوير', value: 'reset' }] : [])] });
                if (picked === 'parts' || picked === 'tough') { toggle(picked); continue; }
                if (picked === 'reset') { upgrades.delete(from.id); continue; }
                if (picked === 'plan') {
                  const plan = await panel({ side: side(), text: [`🧪 اختر التعديل لـ«${from.name}»:`],
                    options: Object.keys(DL1_PLANS).filter(key => (opened.plans || []).includes(key) || key === 'None')
                      .map(key => ({ label: planName(key), value: `plan:${key}`, primary: (spec.plan ?? from.plan) === key })),
                    buttons: [{ label: '↩ رجوع', value: 'back' }] });
                  if (String(plan).startsWith('plan:')) {
                    const next = { ...spec, plan: plan.slice(5) };
                    if (next.plan === from.plan) delete next.plan;
                    save(next);
                  }
                  if (String(plan).startsWith('side:')) { picked = plan; break; }
                  continue;
                }
                break;
              }
            } else if (action !== 'swap') picked = action;
            else {
            // Weapon type, then the weapon (only ones whose ID fits the old weapon's slot).
            const fits = offer.filter(item => item.id.length <= from.slot && item.id !== from.id);
            const groups = Object.keys(WEAPON_GROUPS).filter(group => fits.some(item => item.group === group));
            if (!groups.length) {
              picked = await panel({ side: side(), text: [`«${from.name}» اسمه قصير في التخزينة وما يركب مكانه أي سلاح من القائمة.`, 'اختر سلاح ثاني.'],
                buttons: [{ label: 'رجوع', value: 'back', primary: true }] });
            } else {
              picked = await panel({ side: side(), text: [`بدل «${from.name}» — وش النوع اللي تبيه؟`], gamesClass: 'smsm-easy-weapons',
                games: groups.map(key => ({ label: WEAPON_GROUPS[key], image: `weapons/${key}.svg`,
                  detail: `${fits.filter(item => item.group === key).length} سلاح`, value: key })),
                buttons: [{ label: '↩ رجوع', value: 'back' }] });
              if (WEAPON_GROUPS[picked]) {
                const group = picked;
                picked = await panel({ side: side(), text: [`اختر السلاح الجديد بدل «${from.name}»:`], gamesClass: 'smsm-easy-weapons',
                  games: fits.filter(item => item.group === group).map(item => ({ label: item.name, image: item.image,
                    detail: WEAPON_GROUPS[item.group], value: `new:${item.id}` })),
                  buttons: [{ label: '↩ رجوع', value: 'back' }] });
                if (picked.startsWith('new:')) swaps.set(from.id, offer.find(item => `new:${item.id}` === picked));
              }
            }
            }
          }
        } else if (section === 'items') {
          // Amounts: type a number (or press the max). Every copy (bag and stash) gets it.
          picked = await panel({ side: side(),
            text: ['🎒 أغراضك — غيّر العدد اللي تبيه:'],
            note: 'العدد يتغيّر في الشنطة والصندوق. أقصى شي 999.',
            rows: (isDl1 ? DL1_GROUPS : ITEM_GROUPS).map(([key, head]) => ({ head, items: stock.filter(item => item.group === key)
              .map(item => ({ id: item.id, label: item.name, amount: item.amount, value: amounts.get(item.id) ?? null, max: 999 })) }))
              .concat(isDl1 ? [{ head: '🏹 الذخيرة', items: (opened.ammo || []).map(row => ({ id: `ammo:${row.id}`, label: ammoName(row.id),
                amount: row.amount, value: ammoEdits.get(String(row.id)) ?? null, max: 999 })) }] : [])
              .filter(group => group.items.length),
            onRow: (id, value) => {
              if (String(id).startsWith('ammo:')) { const key = String(id).slice(5); if (value == null) ammoEdits.delete(key); else ammoEdits.set(key, value); return; }
              if (value == null) amounts.delete(id); else amounts.set(id, value);
            },
            buttons: [
              { label: '🔩 كل مواد التصنيع 999', value: 'fill' },
              ...(opened.cash != null ? [{ label: `💰 الفلوس: ${Number(cash ?? opened.cash).toLocaleString('en')}`, value: 'cash', primary: cash !== null }] : []),
              ...(isDl1 && missingItems().length ? [{ label: `➕ أضف الأغراض اللي ما عندك (${missingItems().length})`, value: 'additems' }] : []),
              ...([...adds.values()].some(add => add.kind === 'item') ? [{ label: '↺ ألغِ الأغراض المضافة', value: 'unadditems' }] : []),
              ...(amounts.size ? [{ label: '↺ رجّع الأعداد زي ما كانت', value: 'clear' }] : []),
            ],
          });
          if (picked === 'fill') {
            const low = stock.filter(item => item.group === 'craft' && item.amount < 999);
            for (const item of low) amounts.set(item.id, 999);
            // Tell the player when there was nothing to fill (so the button doesn't look broken).
            if (!low.length) await panel({ side: side(), text: ['🔩 كل مواد التصنيع عندك 999 من قبل ✓', 'ما يحتاج تغيّر شي فيها.'],
              buttons: [{ label: 'تمام', value: 'ok', primary: true }] });
          }
          if (picked === 'clear') amounts.clear();
          if (picked === 'additems') for (const id of missingItems()) adds.set(id, { id, like: id, name: dl1Name(id), kind: 'item' });
          if (picked === 'unadditems') for (const [id, add] of [...adds]) if (add.kind === 'item') adds.delete(id);
          if (picked === 'cash') {
            const value = await panel({ side: side(), text: [`💰 فلوسك الحين: ${Number(opened.cash).toLocaleString('en')}`, 'كم تبيها تصير؟'],
              options: [9999999, 5000000, 1000000, 100000].map(amount => ({ label: amount.toLocaleString('en'), value: `cash:${amount}`, primary: cash === amount })),
              buttons: [...(cash !== null ? [{ label: '↺ خلّها زي ما كانت', value: 'reset' }] : []), { label: '↩ رجوع', value: 'back' }] });
            if (String(value).startsWith('cash:')) cash = Number(value.slice(5));
            if (value === 'reset') cash = null;
          }
        } else if (section === 'skins') {
          // Free outfits: pick a set, then the whole set or single pieces. They go to the stash.
          const chosen = set => set.pieces.filter(piece => adds.has(piece.id)).length;
          picked = await panel({ side: side(),
            text: ['👕 السكنات — اختر الطقم اللي تبيه:'],
            note: 'السكنات تنضاف في الصندوق (الستاش). بعدها البسها من قائمة الملابس في اللعبة.',
            options: OUTFIT_SETS.map(set => {
              const have = set.pieces.filter(piece => owned.has(piece.id.toLowerCase())).length;
              const count = chosen(set);
              return { label: `${count ? '✓ ' : ''}${set.name}`, value: `set:${set.key}`, primary: Boolean(count),
                detail: count ? `بينضاف ${count} من ${set.pieces.length}` : have === set.pieces.length ? 'عندك كامل ✓' : have ? `عندك ${have} من ${set.pieces.length}` : `${set.pieces.length} قطع` };
            }),
            buttons: [
              { label: '👕 أضف كل الأطقم', value: 'all', primary: true },
              ...([...adds.values()].some(add => add.kind === 'outfit') ? [{ label: '↺ ألغِ كل السكنات', value: 'clear' }] : []),
            ],
          });
          if (picked === 'all') {
            // Every piece of every set you don't have yet.
            for (const set of OUTFIT_SETS) for (const piece of set.pieces) {
              if (!owned.has(piece.id.toLowerCase()) && !adds.has(piece.id)) adds.set(piece.id, { id: piece.id, like: outfitLike(piece.id), name: piece.name, kind: 'outfit' });
            }
          }
          if (picked === 'clear') for (const [id, add] of [...adds]) if (add.kind === 'outfit') adds.delete(id);
          if (String(picked).startsWith('set:')) {
            const set = OUTFIT_SETS.find(other => `set:${other.key}` === picked);
            for (;;) {
              const missing = set.pieces.filter(piece => !owned.has(piece.id.toLowerCase()));
              const toggle = piece => {
                if (adds.has(piece.id)) adds.delete(piece.id);
                else adds.set(piece.id, { id: piece.id, like: outfitLike(piece.id), name: piece.name, kind: 'outfit' });
              };
              picked = await panel({ side: side(), text: [`${set.name} — اختر القطع:`],
                note: 'اضغط القطعة عشان تضيفها أو تلغيها.',
                options: set.pieces.map(piece => {
                  const have = owned.has(piece.id.toLowerCase());
                  return { label: `${adds.has(piece.id) ? '✓ ' : ''}${piece.name}`, value: `piece:${piece.id}`, primary: adds.has(piece.id), disabled: have,
                    detail: have ? 'عندك من قبل ✓' : adds.has(piece.id) ? 'بتنضاف (اضغط عشان تلغيها)' : 'اضغط عشان تضيفها' };
                }),
                buttons: [
                  ...(missing.some(piece => !adds.has(piece.id)) ? [{ label: '➕ أضف الطقم كامل', value: 'all', primary: true }] : []),
                  { label: '↩ رجوع للأطقم', value: 'back' },
                ],
              });
              if (picked === 'all') { for (const piece of missing) if (!adds.has(piece.id)) toggle(piece); continue; }
              if (String(picked).startsWith('piece:')) { toggle(set.pieces.find(piece => `piece:${piece.id}` === picked)); continue; }
              break;
            }
          }
        } else if (section === 'skills') {
          // Skill trees (top level = every skill point) and the skills themselves (learned straight away).
          const allMissing = Object.keys(skillTrees).flatMap(tree => missingSkills(tree)).filter(([id]) => !learn.has(id));
          picked = await panel({ side: side(),
            text: ['🌳 المهارات — افتح المهارات مباشرة أو فلّ مستوى الشجرة:'],
            note: isDl1 ? 'المهارة اللي تفتحها تصير مفتوحة على طول. فلّ المستوى يرفع الشجرة لآخر مستوى.'
              : 'المهارة اللي تفتحها تصير مفتوحة على طول في اللعبة. فلّ المستوى يعطيك كل نقاط المهارات.',
            options: [
              ...(knownSkills ? Object.keys(skillTrees).map(tree => {
                const missing = missingSkills(tree);
                const picking = missing.filter(([id]) => learn.has(id)).length;
                const open = skillTrees[tree].length - missing.length;
                return { label: `${picking ? '✓ ' : ''}🌟 مهارات ${TREE_NAMES[tree].replace(/^\S+\s/, '')}`, value: `list:${tree}`, primary: Boolean(picking),
                  detail: !missing.length ? `كلها مفتوحة ✓ (${open})` : picking ? `بتفتح ${picking} — مفتوح ${open} من ${skillTrees[tree].length}` : `مفتوح ${open} من ${skillTrees[tree].length} — اضغط واختر` };
              }) : []),
              ...(!isDl1 && extras.health != null ? Object.keys(VITAL_NAMES).map(key => {
                const level = extras[key] ?? 0;
                const full = level >= VITAL_TOP;
                return { label: `${vitals.has(key) ? '✓ ' : ''}${VITAL_NAMES[key]} (المثبطات)`, value: `vital:${key}`, primary: vitals.has(key), disabled: full,
                  detail: full ? `مستواك ${level} — مفلول ✓` : vitals.has(key) ? `بيصير ${VITAL_TOP} بدل ${level} (اضغط عشان تلغيه)` : `مستواك الحين ${level} — اضغط عشان يصير ${VITAL_TOP}` };
              }) : []),
              ...Object.keys(TREE_NAMES).filter(key => treesFound[key]).map(key => {
                const level = treesFound[key].level;
                const full = level >= topOf(key);
                return { label: `${trees.has(key) ? '✓ ' : ''}${TREE_NAMES[key]}: المستوى`, value: `tree:${key}`, primary: trees.has(key), disabled: full,
                  detail: full ? `مستواك ${level} — مفلول من قبل ✓` : trees.has(key) ? `بيصير ${topOf(key)} بدل ${level} (اضغط عشان تلغيه)` : `مستواك الحين ${level} — اضغط عشان يصير ${topOf(key)}` };
              }),
            ],
            buttons: [
              ...(allMissing.length ? [{ label: '🌟 افتح كل المهارات', value: 'learnall', primary: true }] : []),
              ...(Object.keys(TREE_NAMES).some(key => treesFound[key] && treesFound[key].level < topOf(key) && !trees.has(key)) ? [{ label: isDl1 ? '🌳 فلّ كل المستويات' : '🌳 فلّ المستويين', value: 'both', primary: isDl1 }] : []),
              ...(learn.size ? [{ label: '↺ ألغِ المهارات', value: 'unlearn' }] : []),
            ],
          });
          if (picked === 'both') for (const key of Object.keys(TREE_NAMES)) if (treesFound[key] && treesFound[key].level < topOf(key)) trees.add(key);
          if (picked === 'learnall') for (const [id] of allMissing) learn.add(id);
          if (String(picked).startsWith('vital:')) {
            const key = picked.slice(6);
            if (vitals.has(key)) vitals.delete(key); else vitals.set(key, VITAL_TOP);
          }
          if (picked === 'unlearn') learn.clear();
          if (String(picked).startsWith('tree:')) {
            const key = picked.slice(5);
            if (trees.has(key)) trees.delete(key); else trees.add(key);
          }
          if (String(picked).startsWith('list:')) {
            const tree = picked.slice(5);
            for (;;) {
              const missing = missingSkills(tree);
              picked = await panel({ side: side(), text: [`🌟 مهارات ${TREE_NAMES[tree].replace(/^\S+\s/, '')} — اختر اللي تبي تفتحها:`],
                note: 'اضغط المهارة عشان تفتحها أو تلغيها.',
                options: skillTrees[tree].map(([id, name]) => {
                  const open = knownSkills && knownSkills.has(id.toLowerCase());
                  return { label: `${learn.has(id) ? '✓ ' : ''}${name}`, value: `skill:${id}`, primary: learn.has(id), disabled: open,
                    detail: open ? 'مفتوحة ✓' : learn.has(id) ? 'بتنفتح (اضغط عشان تلغيها)' : 'اضغط عشان تفتحها' };
                }),
                buttons: [
                  ...(missing.some(([id]) => !learn.has(id)) ? [{ label: `🌟 افتح كل مهارات ${TREE_NAMES[tree].replace(/^\S+\s/, '')}`, value: 'all', primary: true }] : []),
                  { label: '↩ رجوع', value: 'back' },
                ],
              });
              if (picked === 'all') { for (const [id] of missing) learn.add(id); continue; }
              if (String(picked).startsWith('skill:')) {
                const id = picked.slice(6);
                if (learn.has(id)) learn.delete(id); else learn.add(id);
                continue;
              }
              break;
            }
          }
        } else {
          picked = await panel({ side: side(),
            text: ['✓ هذي تعديلاتك:', ...summary()],
            note: `أطبّقها كلها مرة وحدة على تخزينة «${user.name}» وأرفعها للبلايستيشن.`,
            buttons: [{ label: '✓ أكّد وركّب', value: 'apply', primary: true }, { label: '↩ رجوع للتعديل', value: 'back' }],
          });
          if (picked === 'apply') break;
          if (picked === 'back') section = mine.length ? 'weapons' : 'items';
        }
        if (String(picked).startsWith('side:')) section = picked.slice(5);
      }

      step(5);
      tell([`أطبّق تعديلاتك وأشفّر التخزينة على حساب «${user.name}»… لا تقفل البرنامج.`]);
      const done = summary();
      const result = await window.saveEditor.dl2Apply({
        editId, accountId: user.accountId, ...api.jobOptions(),
        swaps: [...swaps].map(([from, to]) => ({ from, to: to.id })),
        amounts: Object.fromEntries(amounts),
        trees: [...trees],
        slot,
        adds: [...adds.values()].map(add => ({ id: add.id, like: add.like })),
        skills: [...learn],
        ...(cash === null ? {} : { cash }),
        ...(vitals.size ? { vitals: Object.fromEntries(vitals) } : {}),
        ...(tough ? { tough: true } : {}),
        ...(isDl1 ? { upgrades: Object.fromEntries(upgrades), upgradeAll: { ...(upgradeAll.parts ? { parts: true } : {}), ...(upgradeAll.tough ? { tough: true } : {}) },
          ammo: Object.fromEntries(ammoEdits) } : {}),
      });
      editId = null;
      checkCancelled();
      step(6);
      await uploadNow(api, { user, ps5, count: 1, replacing: true, request: { folders: [result.folder] } });
      await finished([`خلصت ✓ طبّقت ${done.length} تعديل على تخزينة «${user.name}».`,
        ...done.map(line => `• ${line}`),
        `افتح ${gameName} وشوف 🎮`]);
    } finally {
      if (editId) window.saveEditor.dl2Cancel(editId).catch(() => {});
    }
  }

  const JOBS = [
    { icon: '🔁', title: 'انقل تخزيناتي لبلايستيشن ثاني', text: 'يسحب كل تخزينات المستخدم من جهاز ويحطها في الجهاز الثاني، بدون أي تعديل.',
      steps: ['البلايستيشن الأول', 'قراءة التخزينات', 'اختيار المستخدم', 'سحب التخزينات', 'إقفال الجهاز الأول', 'البلايستيشن الثاني', 'المستخدم في الثاني', 'الرفع'],
      job: transferJob },
    { icon: '🏆', title: 'ركّب تخزينة جاهزة', text: 'تخزينات سمسم (بلات، فلوس…) أو ملف عندك. البرنامج يجهّزها على حسابك ويرفعها.',
      steps: ['اختيار التخزينة', 'البلايستيشن', 'المستخدم', 'تخزينتك الأصلية', 'التجهيز', 'الرفع'], job: readyJob },
    { icon: '📥', title: 'اسحب تخزيناتي للكمبيوتر', text: 'نسخة من كل تخزينات المستخدم في الكمبيوتر، احتياط أو عشان تنقلها بعدين.',
      steps: ['البلايستيشن', 'قراءة التخزينات', 'اختيار المستخدم', 'السحب', 'إقفال الجهاز'], job: pullJob },
    { icon: '💿', title: 'ارفع تخزينة من الكمبيوتر', text: 'عندك مجلد تخزينة؟ اختاره والبرنامج يرفعه للبلايستيشن.',
      steps: ['اختيار المجلد', 'البلايستيشن', 'المستخدم', 'الرفع'], job: pcJob },
    { icon: '✏️', title: 'عدّل تخزينتي', text: 'داينق لايت 2 و1: أسلحة وسكنات ومهارات وفلوس. قراند 5: فلوس وقدرات وتهكير سيارات.',
      steps: ['اختيار اللعبة', 'البلايستيشن', 'المستخدم', 'تخزينتك', 'فتح التخزينة', 'التعديل والتشفير', 'الرفع'], job: editJob },
  ];
  const cards = root.querySelector('.smsm-easy-cards');
  for (const item of JOBS) {
    const card = el('button', 'smsm-easy-card');
    card.type = 'button';
    card.append(el('span', 'smsm-easy-icon', item.icon), el('strong', '', item.title), el('span', 'smsm-easy-card-text', item.text));
    card.addEventListener('click', () => void run(item.title, item.steps, item.job));
    cards.append(card);
  }

  // ── PS5 account: the users read from the PlayStations; the chosen one gets the saves ──
  const accountSelect = $('smsmEasyAccount');
  function renderAccounts() {
    const chosen = chosenUserName();
    const names = knownUsers().map(user => user.name);
    if (chosen && !names.some(name => name.toLowerCase() === chosen)) names.push(chosen);
    accountSelect.replaceChildren(new Option(names.length ? 'اسألني كل مرة' : 'ما قرأت حسابات للحين', ''),
      ...names.sort((a, b) => a.localeCompare(b)).map(name => new Option(name, name.toLowerCase())));
    accountSelect.value = chosen;
  }
  accountSelect.addEventListener('change', () => { chooseUserName(accountSelect.value); });
  renderAccounts();
  // Settings (and so the PlayStations folder) load a moment after start.
  for (const delay of [800, 4000]) setTimeout(() => void loadSavedUsers(), delay);

  $('smsmEasyAdvanced').addEventListener('click', () => { if (!running) setMode(false); });
  back.addEventListener('click', () => setMode(true));
  document.body.append(root, back, confirmBox);
  // Automated UI tests drive the advanced pages, so they start there.
  const automated = /jsdom/i.test(navigator.userAgent || '') || navigator.webdriver;
  setMode(automated ? read(MODE) === '1' : read(MODE) !== '0');
  // The PS5 asked to be paired in the middle of a job: show the steps in the panel
  // (instead of the advanced mode's pairing window). The "إلغاء" button still cancels.
  let pairingShown = false;
  function showPairing() {
    if (!running || root.hidden) return false;
    pairingShown = true;
    tell(['البلايستيشن مو مربوط بالبرنامج ❌', 'اربطه مرة وحدة بس وبعدها ما يحتاج… أنتظر الربط.'], { ps5: [
      `روح: ${DT_PATH}، واضغط «متابعة».`,
      'اختر «Save PS5 SMSM» لما يطلع.',
      'لو طلع «تعذّر نقل البيانات» هذا عادي ✓ انتظر هنا لين يكمل الربط.',
    ], note: 'البرنامج يكمل لحاله أول ما ينربط.' });
    return true;
  }
  function hidePairing() {
    if (!pairingShown) return;
    pairingShown = false;
    if (running) tell('انربط ✓ أكمّل…');
  }
  // The PS5 asks for its power button: show it in the panel instead of a window.
  let powerShown = false;
  function showPower() {
    if (!running || root.hidden) return false;
    powerShown = true;
    tell('مطلوب منك شي في البلايستيشن… البرنامج ينتظر.', { ps5: [
      'روح للشاشة الرئيسية في البلايستيشن.',
      'اضغط زر التشغيل (الباور) في الجهاز لين يصفّر، وبعدين فكّه.',
      'البلايستيشن يعيد التشغيل، انتظره لين يشتغل.',
    ], note: 'البرنامج يكمل لحاله بعدها.' });
    return true;
  }
  function hidePower() {
    if (!powerShown) return;
    powerShown = false;
    if (running) tell('تمام ✓ أكمّل…');
  }
  window.SmsmEasy = { setMode, isRunning: () => Boolean(running), showPairing, hidePairing, showPower, hidePower };
})();
