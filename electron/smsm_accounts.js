'use strict';
// Save PS5 SMSM — one easy place to pick the account: saved PS5 accounts with
// friendly names, quick switch between console users, and the account that new
// ready-made saves get linked to.
(function smsmAccounts() {
  const bridge = window.saveAccounts;
  const $ = id => document.getElementById(id);
  const panel = $('smsmAccountPanel');
  if (!bridge || !panel) return;
  const select = $('smsmAccountSelect');
  const userPick = $('smsmUserQuick');
  const USERS = 'smsm.ps5Users';
  const status = $('smsmAccountStatus');
  const dialog = $('smsmAccountDialog');
  const nameInput = $('smsmAccountName');
  const idInput = $('smsmAccountId');
  const error = $('smsmAccountError');
  const removeBtn = $('smsmAccountRemove');
  const LINKS = 'smsm.accountUsers';
  const HEX = /^[0-9a-f]{16}$/;
  let state = { accounts: [], selectedId: '', useCurrent: true };
  let editing = '';

  const ARABIC = {
    'Name already in use.': 'هذا الاسم مستخدم لحساب ثاني.',
    'Enter a 16-character hexadecimal Account ID.': 'رقم الحساب لازم يكون 16 خانة (أرقام وحروف من a إلى f).',
    'Account names cannot contain control characters.': 'الاسم فيه رموز غريبة، اكتبه عادي.',
    'The saved account is missing.': 'الحساب هذا مو موجود، جرّب مرة ثانية.',
  };
  const clean = value => {
    const text = String(value?.message || value || '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    return ARABIC[text] || (/^Account names can contain up to/.test(text) ? 'الاسم طويل، خلّه أقصر.' : text || 'صار خطأ، جرّب مرة ثانية.');
  };
  const say = text => { if (status) status.textContent = text || ''; };

  // Which console user folder belongs to which account (learned from real saves).
  function links() {
    try { const value = JSON.parse(localStorage.getItem(LINKS) || '{}'); return value && typeof value === 'object' ? value : {}; }
    catch { return {}; }
  }
  function link(accountId, owner) {
    if (!HEX.test(String(accountId)) || !owner) return;
    const value = links();
    value[accountId] = String(owner).toLowerCase();
    try { localStorage.setItem(LINKS, JSON.stringify(value)); } catch {}
  }
  const ownerOf = id => links()[id] || '';
  const accountOfOwner = owner => Object.entries(links()).find(([, value]) => value === String(owner).toLowerCase())?.[0] || '';
  const nameOf = id => state.accounts.find(account => account.id === id)?.name || '';

  function render() {
    const auto = new Option('تلقائي — حساب تخزينتي الأصلية', '');
    const options = state.accounts.map(account => {
      const option = new Option(account.name || account.id, account.id);
      option.title = account.id;
      return option;
    });
    select.replaceChildren(auto, ...options);
    select.value = state.useCurrent ? '' : state.selectedId || '';
    $('smsmAccountEdit').disabled = !select.value;
    const chosen = select.value;
    say(chosen ? `أي تخزينة تضيفها تنربط على «${nameOf(chosen) || chosen}».` : 'التخزينات تنربط على نفس حساب تخزينتك الأصلية.');
    renderUsers();
    document.dispatchEvent(new CustomEvent('smsm-accounts-changed', { detail: api.get() }));
  }

  // The original "user" filter of the console/library lists (cmpUserSelect); classic layout uses localUserSelect.
  function filterSelect() {
    const cmp = $('cmpUserSelect');
    return document.body.dataset.layout === 'cmp' && cmp ? cmp : $('localUserSelect');
  }
  const hasOption = (control, id) => Boolean(control && [...control.options].some(option => option.value === id));
  function currentPage() { return document.querySelector('.nav-item.active')?.dataset.page || ''; }

  // Every user saved in the PlayStation's info file (Transfer-Metadata/metadata.db) of each downloaded console.
  let fromConsole = [];
  let loadingConsole = null;
  function loadConsoleUsers() {
    if (loadingConsole || !window.saveTransfer?.users || typeof localProfiles === 'undefined' || !Array.isArray(localProfiles)) return loadingConsole;
    loadingConsole = (async () => {
      const found = [];
      for (const profile of localProfiles) {
        if (!profile?.path || !window.transferFolders?.metadataPath) continue;
        try { found.push(...await window.saveTransfer.users(window.transferFolders.metadataPath(profile.path, 'metadata.db'))); } catch {}
      }
      const before = fromConsole.length;
      if (found.length) fromConsole = found;
      if (found.length !== before) { renderUsers(); refreshFilters(); }
    })().finally(() => { setTimeout(() => { loadingConsole = null; }, 5000); });
    return loadingConsole;
  }
  // Ask the original filter to rebuild so it includes every PlayStation user.
  function refreshFilters() {
    try { if (typeof cmpLayout !== 'undefined') cmpLayout.setPage?.(currentPage()); } catch {}
    enforce();
  }

  // PS5 users (console profiles): gathered from the console, the library and earlier runs.
  function users() {
    const map = new Map();
    const add = (value, name, account) => {
      const id = String(value || '').toLowerCase();
      if (!id || id === 'unassigned') return;
      const clean = name && String(name).toLowerCase() !== id ? String(name) : '';
      const accountId = HEX.test(String(account || '').toLowerCase()) ? String(account).toLowerCase() : '';
      const previous = map.get(id);
      map.set(id, { id, name: clean || previous?.name || '', accountId: accountId || previous?.accountId || '' });
    };
    try { for (const user of JSON.parse(localStorage.getItem(USERS) || '[]')) add(user.id, user.name, user.accountId); } catch {}
    for (const user of fromConsole) add(user.id, user.name, user.accountId);
    try { for (const user of (typeof availableUsers !== 'undefined' && Array.isArray(availableUsers) ? availableUsers : [])) add(user.id, user.name, user.accountId); } catch {}
    try { for (const user of (typeof cmpLocalUsers !== 'undefined' && Array.isArray(cmpLocalUsers) ? cmpLocalUsers : [])) add(user.id, user.name, user.accountId); } catch {}
    for (const option of $('localUserSelect')?.options || []) if (option.value) add(option.value, /^(.+) \(/.exec(option.textContent)?.[1]);
    for (const option of $('cmpUserSelect')?.options || []) if (option.value) add(option.value, /^(.+) · /.exec(option.textContent)?.[1]);
    // Save folders can be named by the account number (16 characters) instead of the
    // console user (8 characters): show them as the same person, with the person's name.
    for (const [id, user] of [...map]) {
      if (!HEX.test(id)) continue;
      const owner = [...map.values()].find(other => other !== user && other.accountId === id);
      if (owner) map.delete(id);
      else user.accountId = id;
    }
    const list = [...map.values()];
    try { localStorage.setItem(USERS, JSON.stringify(list.filter(user => !HEX.test(user.id)).slice(0, 64))); } catch {}
    for (const user of list) if (user.accountId) link(user.accountId, user.id);
    scheduleSync(list);
    return list;
  }

  // Accounts read from the PlayStation join the account list by themselves (name + account number).
  let syncTimer = null, syncing = false;
  // Names the app made up before the real PlayStation name was known (e.g. "مستخدم 7c51bb33aa839f43").
  const AUTO_NAME = /^(?:مستخدم\s+)?[0-9a-f]{8,16}(?:\s+\d+)?$/i;
  const needsName = (user, list = state.accounts) => user.accountId && user.name && !HEX.test(user.name.toLowerCase())
    && list.some(account => account.id === user.accountId && AUTO_NAME.test(account.name.trim()));
  function scheduleSync(list) {
    if (!list.some(user => (user.accountId && !state.accounts.some(account => account.id === user.accountId)) || needsName(user))) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => syncAccounts(list), 300);
  }
  async function syncAccounts(list) {
    if (syncing) return;
    syncing = true;
    let latest = null;
    try {
      for (const user of list) {
        if (needsName(user)) {
          const taken = new Set(state.accounts.filter(account => account.id !== user.accountId).map(account => account.name.trim().toLowerCase()));
          let name = user.name.slice(0, 64), n = 2;
          while (taken.has(name.toLowerCase())) name = `${user.name.slice(0, 58)} ${n++}`;
          try { latest = await bridge.rename(user.accountId, name); state.accounts = latest.accounts || state.accounts; } catch {}
          continue;
        }
        if (!user.accountId || state.accounts.some(account => account.id === user.accountId)) continue;
        const taken = new Set(state.accounts.map(account => account.name.trim().toLowerCase()));
        let name = (user.name || `مستخدم ${user.id}`).slice(0, 64), n = 2;
        while (taken.has(name.toLowerCase())) name = `${(user.name || user.id).slice(0, 58)} ${n++}`;
        try { latest = await bridge.add(user.accountId, name); state.accounts = latest.accounts || state.accounts; } catch {}
      }
    } finally {
      syncing = false;
      if (latest) apply(latest);
    }
  }
  const userLabel = user => user.name || nameOf(user.accountId) || nameOf(accountOfOwner(user.id)) || `مستخدم ${user.id}`;
  // The person behind any id (console user id or account number).
  const personOf = (id, list = users()) => list.find(user => user.id === id || (id && user.accountId === id));
  const idsOf = user => [user.id, user.accountId].filter(Boolean);
  const PICKED = 'smsm.ps5User';
  function picked() { try { return localStorage.getItem(PICKED) || ''; } catch { return ''; } }
  // The user the whole app follows: the one picked, else the selected account's user, else the first one.
  function preferred(list = users()) {
    const chosen = personOf(picked(), list);
    if (chosen) return chosen.id;
    const owner = !state.useCurrent && state.selectedId ? personOf(state.selectedId, list) || personOf(ownerOf(state.selectedId), list) : null;
    if (owner) return owner.id;
    // Otherwise the first user that already has saves on this PC.
    for (const option of $('localUserSelect')?.options || []) {
      const person = option.value && personOf(option.value, list);
      if (person) return person.id;
    }
    return list[0]?.id || '';
  }
  function currentUser() { return preferred(); }
  let settled = '';
  // Keep the original filter (and, on the local files page, its user list) on the preferred user.
  function enforce() {
    const list = users();
    const person = personOf(preferred(list), list);
    const source = filterSelect();
    if (!person || !source || source.disabled) return;
    const page = currentPage();
    const local = $('localUserSelect');
    if (page === 'library' && local && !idsOf(person).some(id => hasOption(local, id))) local.append(new Option(userLabel(person), person.id));
    // Use the id the saves on this page are filed under (folder by user or by account number).
    const filed = page === 'library' ? [...(local?.options || [])].map(option => option.value) : [];
    const ids = idsOf(person).filter(id => hasOption(source, id));
    const target = ids.find(id => filed.includes(id)) || ids[0];
    if (!target || source.value === target) return;
    const key = `${page}:${target}`;
    if (settled === key) return;
    settled = key;
    setTimeout(() => { if (settled === key) settled = ''; }, 2000);
    source.value = target;
    source.dispatchEvent(new Event('change'));
  }
  const applyWanted = enforce;

  function renderUsers() {
    if (!userPick || document.activeElement === userPick) return;
    const id = currentUser();
    const list = users();
    if (!list.length) {
      const empty = new Option('دوّر على البلايستيشن عشان تطلع الحسابات', '');
      empty.disabled = true;
      userPick.replaceChildren(empty);
      userPick.value = '';
      return;
    }
    userPick.replaceChildren(...list.map(user => new Option(userLabel(user), user.id)));
    userPick.value = id;
  }

  function pickUser(id) {
    if (!id) return;
    try { localStorage.setItem(PICKED, id); } catch {}
    settled = '';
    // From the console or settings page, jump to where the saves are listed.
    if (!['download', 'upload', 'library'].includes(currentPage())) {
      const fromConsolePage = typeof availableUsers !== 'undefined' && Array.isArray(availableUsers) && availableUsers.length;
      document.querySelector(`.nav-item[data-page="${fromConsolePage ? 'download' : 'library'}"]`)?.click();
    }
    enforce();
    setTimeout(() => { enforce(); renderUsers(); }, 400);
    const person = personOf(id);
    const ids = person ? idsOf(person) : [id];
    const upload = $('userSelect');
    const match = upload && [...upload.options].find(option => ids.includes(option.value.toLowerCase()));
    if (match) { upload.value = match.value; upload.dispatchEvent(new Event('change')); }
    const account = person?.accountId || accountOfOwner(id);
    if (account && state.accounts.some(item => item.id === account) && select.value !== account) {
      select.value = account;
      select.dispatchEvent(new Event('change'));
    }
    renderUsers();
  }

  async function load() {
    try { apply(await bridge.getState()); } catch (failure) { say(clean(failure)); }
  }
  function apply(value) {
    if (!value || typeof value !== 'object') return;
    state = {
      accounts: Array.isArray(value.accounts) ? value.accounts : [],
      selectedId: value.selectedId || '',
      useCurrent: value.useCurrent !== false,
    };
    render();
    try { if (typeof savedAccounts !== 'undefined') savedAccounts?.reload?.(); } catch {}
  }

  // Choosing an account also shows that person's saves.
  function showUser(accountId) {
    const person = personOf(accountId) || personOf(ownerOf(accountId));
    if (!person) return;
    try { localStorage.setItem(PICKED, person.id); } catch {}
    settled = '';
    enforce();
    renderUsers();
  }

  select.addEventListener('change', async () => {
    const id = select.value;
    select.disabled = true;
    try {
      apply(id ? await bridge.select(id) : await bridge.setUseCurrent(true));
      if (id) showUser(id);
    } catch (failure) { say(clean(failure)); render(); }
    finally { select.disabled = false; }
  });

  userPick?.addEventListener('change', () => { pickUser(userPick.value); userPick.blur(); });

  for (const control of [$('localUserSelect'), $('cmpUserSelect')]) {
    if (!control) continue;
    new MutationObserver(() => setTimeout(() => { applyWanted(); renderUsers(); }, 0)).observe(control, { childList: true });
    control.addEventListener('change', () => setTimeout(renderUsers, 0));
  }
  // Each page keeps its own filter, so refresh the button when the page changes.
  document.addEventListener('click', event => { if (event.target.closest?.('.nav-item')) { settled = ''; setTimeout(() => { loadConsoleUsers(); refreshFilters(); renderUsers(); }, 50); } });


  function openDialog(id = '') {
    editing = id;
    const account = state.accounts.find(item => item.id === id);
    $('smsmAccountHeading').textContent = account ? 'تعديل الحساب' : 'إضافة حساب';
    nameInput.value = account?.name || '';
    idInput.value = account?.id || '';
    idInput.disabled = Boolean(account);
    removeBtn.hidden = !account;
    error.textContent = '';
    dialog.showModal();
    nameInput.focus();
  }

  $('smsmAccountAdd').addEventListener('click', () => openDialog());
  $('smsmAccountEdit').addEventListener('click', () => select.value && openDialog(select.value));
  $('smsmAccountCancel').addEventListener('click', () => dialog.close());

  $('smsmAccountForm').addEventListener('submit', async event => {
    event.preventDefault();
    const name = nameInput.value.trim();
    const id = idInput.value.trim().toLowerCase();
    if (!name) { error.textContent = 'اكتب اسم للحساب، مثلاً «حسابي» أو «حساب أخوي».'; return; }
    if (!editing && !HEX.test(id)) { error.textContent = 'رقم الحساب لازم يكون 16 خانة (أرقام وحروف من a إلى f).'; return; }
    try {
      if (editing) apply(await bridge.rename(editing, name));
      else {
        if (state.accounts.some(account => account.id === id)) throw new Error('هذا الحساب مضاف من قبل.');
        await bridge.add(id, name);
        apply(await bridge.select(id));
      }
      dialog.close();
    } catch (failure) { error.textContent = clean(failure); }
  });

  removeBtn.addEventListener('click', async () => {
    if (!editing || !window.confirm(`تبي تحذف «${nameOf(editing) || editing}» من القائمة؟ التخزينات نفسها ما تنحذف.`)) return;
    try { apply(await bridge.remove(editing)); dialog.close(); } catch (failure) { error.textContent = clean(failure); }
  });

  // Called after a ready-made save is linked: remember the user's own account.
  async function learn({ ownAccountId, owner } = {}) {
    const id = String(ownAccountId || '').toLowerCase();
    if (!HEX.test(id)) return;
    link(id, owner);
    if (state.accounts.some(account => account.id === id)) { render(); return; }
    const taken = new Set(state.accounts.map(account => account.name.trim()));
    let name = 'حسابي', n = 2;
    while (taken.has(name)) name = `حسابي ${n++}`;
    try { apply(await bridge.add(id, name)); } catch {}
  }

  const api = {
    get: () => ({ accounts: state.accounts.map(account => ({ ...account })), chosenId: state.useCurrent ? '' : state.selectedId }),
    nameOf,
    ownerOf,
    learn,
    reload: load,
    // Every id a person's saves may be filed under (the original filter list is hidden).
    consoleUsers: () => users().flatMap(user => idsOf(user).map(id => ({ id, name: userLabel(user) }))),
  };
  window.SmsmAccounts = api;
  load();
  setTimeout(loadConsoleUsers, 1500);
  setTimeout(loadConsoleUsers, 6000);
})();
