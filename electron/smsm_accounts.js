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
  const userSelect = $('smsmUserQuick');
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

  // Mirror the library "user" filter so switching takes one click from anywhere.
  function renderUsers() {
    const source = $('localUserSelect');
    if (!source || !userSelect) return;
    const items = [...source.options].map(option => {
      const account = option.value ? accountOfOwner(option.value) : '';
      const name = account && nameOf(account);
      return new Option(option.value ? (name ? `${name} (${option.value})` : option.textContent) : 'كل المستخدمين', option.value);
    });
    userSelect.replaceChildren(...items);
    userSelect.value = source.value;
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
    const source = $('localUserSelect');
    if (!owner || !source || source.disabled || ![...source.options].some(option => option.value === owner) || source.value === owner) return;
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

  userSelect?.addEventListener('change', () => {
    const source = $('localUserSelect');
    if (!source) return;
    if (source.value !== userSelect.value) { source.value = userSelect.value; source.dispatchEvent(new Event('change')); }
    document.querySelector('.nav-item[data-page="library"]')?.click();
    const account = accountOfOwner(userSelect.value);
    if (account && state.accounts.some(item => item.id === account) && select.value !== account) {
      select.value = account;
      select.dispatchEvent(new Event('change'));
    }
  });

  const library = $('localUserSelect');
  if (library) {
    new MutationObserver(() => setTimeout(renderUsers, 0)).observe(library, { childList: true });
    library.addEventListener('change', () => { if (userSelect) userSelect.value = library.value; });
  }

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
