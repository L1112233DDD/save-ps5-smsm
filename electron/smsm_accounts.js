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
  const userPick = $('smsmUserPick');
  const userDialog = $('smsmUserDialog');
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
    try { for (const user of (typeof availableUsers !== 'undefined' && Array.isArray(availableUsers) ? availableUsers : [])) add(user.id, user.name, user.accountId); } catch {}
    try { for (const user of (typeof cmpLocalUsers !== 'undefined' && Array.isArray(cmpLocalUsers) ? cmpLocalUsers : [])) add(user.id, user.name, user.accountId); } catch {}
    for (const option of $('localUserSelect')?.options || []) if (option.value) add(option.value, /^(.+) \(/.exec(option.textContent)?.[1]);
    for (const option of $('cmpUserSelect')?.options || []) if (option.value) add(option.value, /^(.+) · /.exec(option.textContent)?.[1]);
    const list = [...map.values()];
    try { localStorage.setItem(USERS, JSON.stringify(list.slice(0, 32))); } catch {}
    for (const user of list) if (user.accountId) link(user.accountId, user.id);
    scheduleSync(list);
    return list;
  }

  // Accounts read from the PlayStation join the account list by themselves (name + account number).
  let syncTimer = null, syncing = false;
  function scheduleSync(list) {
    if (!list.some(user => user.accountId && !state.accounts.some(account => account.id === user.accountId))) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => syncAccounts(list), 300);
  }
  async function syncAccounts(list) {
    if (syncing) return;
    syncing = true;
    let latest = null;
    try {
      for (const user of list) {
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
  const userLabel = user => user.name || nameOf(accountOfOwner(user.id)) || `مستخدم ${user.id}`;
  const COLORS = ['#e0a526', '#3d8bfd', '#20c997', '#e35d6a', '#a66bff', '#fd7e14', '#0dcaf0', '#6f9a3a'];
  function avatar(user) {
    const span = document.createElement('span');
    span.className = 'smsm-avatar';
    if (!user) { span.textContent = '★'; span.style.background = '#555'; return span; }
    const label = userLabel(user);
    span.textContent = [...label.trim()][0]?.toUpperCase() || '?';
    let hash = 0; for (const char of user.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    span.style.background = COLORS[hash % COLORS.length];
    return span;
  }
  const PICKED = 'smsm.ps5User';
  let wanted = '';
  function picked() { try { return localStorage.getItem(PICKED) || ''; } catch { return ''; } }
  function currentUser() {
    const source = filterSelect();
    if (source?.value) return source.value;
    return hasOption(source, picked()) ? '' : picked();
  }
  // Apply the picked user to the original filter as soon as that user shows up in it.
  function applyWanted() {
    const source = filterSelect();
    if (!wanted || !source || source.disabled || !hasOption(source, wanted)) return;
    const id = wanted; wanted = '';
    if (source.value !== id) { source.value = id; source.dispatchEvent(new Event('change')); }
  }

  function renderUsers() {
    if (!userPick) return;
    const id = currentUser();
    const user = users().find(item => item.id === id);
    userPick.replaceChildren(avatar(user), Object.assign(document.createElement('span'), { className: 'smsm-user-pick-name', textContent: user ? userLabel(user) : 'كل المستخدمين' }),
      Object.assign(document.createElement('span'), { textContent: '▾', ariaHidden: 'true' }));
  }

  function tile(user) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'smsm-user-tile';
    if ((user?.id || '') === currentUser()) button.classList.add('on');
    const name = document.createElement('strong');
    name.textContent = user ? userLabel(user) : 'كل المستخدمين';
    const detail = document.createElement('small');
    const account = user && accountOfOwner(user.id);
    detail.textContent = user ? (account && nameOf(account) && nameOf(account) !== name.textContent ? `الحساب: ${nameOf(account)}` : user.id) : 'كل التخزينات';
    if (detail.textContent === user?.id) detail.dir = 'ltr';
    button.append(avatar(user), name, detail);
    button.addEventListener('click', () => pickUser(user?.id || ''));
    return button;
  }

  function openUsers() {
    const list = users();
    $('smsmUserTiles').replaceChildren(tile(null), ...list.map(tile));
    $('smsmUserEmpty').hidden = list.length > 0;
    if (!userDialog.open) userDialog.showModal();
    $('smsmUserTiles').querySelector('.on')?.focus();
  }

  function pickUser(id) {
    if (userDialog.open) userDialog.close();
    try { localStorage.setItem(PICKED, id); } catch {}
    // From the console or settings page, jump to where the saves are listed.
    if (!['download', 'upload', 'library'].includes(currentPage())) {
      const fromConsole = typeof availableUsers !== 'undefined' && Array.isArray(availableUsers) && availableUsers.length;
      document.querySelector(`.nav-item[data-page="${fromConsole ? 'download' : 'library'}"]`)?.click();
    }
    const source = filterSelect();
    if (source && !id && source.value && !source.disabled) { source.value = ''; source.dispatchEvent(new Event('change')); }
    wanted = id;
    applyWanted();
    setTimeout(() => { applyWanted(); renderUsers(); }, 400);
    const upload = $('userSelect');
    const match = id && upload && [...upload.options].find(option => option.value.toLowerCase() === id);
    if (match) { upload.value = match.value; upload.dispatchEvent(new Event('change')); }
    const account = accountOfOwner(id);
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

  function showUser(owner) {
    const source = filterSelect();
    if (!owner || !source || source.disabled || !hasOption(source, owner) || source.value === owner) return;
    source.value = owner;
    source.dispatchEvent(new Event('change'));
  }

  select.addEventListener('change', async () => {
    const id = select.value;
    select.disabled = true;
    try {
      apply(id ? await bridge.select(id) : await bridge.setUseCurrent(true));
      if (id) showUser(ownerOf(id));
    } catch (failure) { say(clean(failure)); render(); }
    finally { select.disabled = false; }
  });

  userPick?.addEventListener('click', openUsers);
  $('smsmUserClose')?.addEventListener('click', () => userDialog.close());

  for (const control of [$('localUserSelect'), $('cmpUserSelect')]) {
    if (!control) continue;
    new MutationObserver(() => setTimeout(() => { applyWanted(); renderUsers(); }, 0)).observe(control, { childList: true });
    control.addEventListener('change', () => setTimeout(renderUsers, 0));
  }
  // Each page keeps its own filter, so refresh the button when the page changes.
  document.addEventListener('click', event => { if (event.target.closest?.('.nav-item')) setTimeout(() => { if (wanted) applyWanted(); renderUsers(); }, 50); });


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
  };
  window.SmsmAccounts = api;
  load();
})();
