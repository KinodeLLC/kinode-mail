const savedAccountsKey = 'kinode-mail-remembered-accounts';
const currentAddress = document.body.dataset.mailbox || '';

function savedAccounts() {
  try {
    const values = JSON.parse(localStorage.getItem(savedAccountsKey) || '[]');
    return Array.isArray(values) ? values.filter(value => typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)).slice(0, 10) : [];
  } catch { return []; }
}

let remembered = savedAccounts();
if (currentAddress) {
  remembered = [currentAddress, ...remembered.filter(address => address !== currentAddress)].slice(0, 10);
  try { localStorage.setItem(savedAccountsKey, JSON.stringify(remembered)); } catch { /* Browsers may block local storage. */ }
}

function renderRemembered() {
  const signedIn = new Set([...document.querySelectorAll('[data-session-address]')].map(node => node.dataset.sessionAddress));
  if (currentAddress) signedIn.add(currentAddress);
  const available = remembered.filter(address => !signedIn.has(address));
  for (const container of document.querySelectorAll('[data-remembered-accounts]')) {
    container.replaceChildren();
    if (!available.length) continue;
    if (container.closest('.account-popover')) {
      const title = document.createElement('div');
      title.className = 'account-list-title';
      title.textContent = 'Previously used';
      container.append(title);
    }
    for (const address of available) {
      const row = document.createElement('div');
      row.className = 'remembered-account';
      const link = document.createElement('a');
      link.className = 'account-row';
      link.href = `/mail/login?add=1&address=${encodeURIComponent(address)}`;
      const avatar = document.createElement('span');
      avatar.className = 'account-avatar small';
      avatar.textContent = address[0].toUpperCase();
      const copy = document.createElement('span');
      const name = document.createElement('strong');
      name.textContent = address;
      const hint = document.createElement('small');
      hint.textContent = 'Sign in again';
      copy.append(name, hint);
      link.append(avatar, copy);
      const forget = document.createElement('button');
      forget.type = 'button';
      forget.className = 'account-forget';
      forget.title = `Forget ${address} on this device`;
      forget.setAttribute('aria-label', forget.title);
      forget.textContent = '×';
      forget.addEventListener('click', () => {
        remembered = remembered.filter(value => value !== address);
        try { localStorage.setItem(savedAccountsKey, JSON.stringify(remembered)); } catch { /* Browsers may block local storage. */ }
        renderRemembered();
      });
      row.append(link, forget);
      container.append(row);
    }
  }
}
renderRemembered();

const accountMenu = document.querySelector('.account-switcher');
if (accountMenu) {
  let checkingUnread = false;
  let unreadStopped = false;
  async function refreshAccountUnread() {
    if (!accountMenu.open || document.hidden || !currentAddress || checkingUnread || unreadStopped) return;
    checkingUnread = true;
    try {
      const response = await fetch('/mail/account-unread', {
        headers: { 'X-Kinode-Mailbox': encodeURIComponent(currentAddress) },
        cache: 'no-store',
        signal: AbortSignal.timeout(20000)
      });
      if (response.status === 401 || response.status === 409) { unreadStopped = true; return; }
      if (!response.ok) return;
      const { counts } = await response.json();
      for (const badge of accountMenu.querySelectorAll('[data-account-unread]')) {
        const count = counts?.[badge.dataset.accountUnread];
        if (count === undefined) continue;
        if (count === null || !Number.isSafeInteger(count) || count < 0) {
          badge.hidden = true;
          badge.textContent = '';
          badge.removeAttribute('aria-label');
          continue;
        }
        badge.hidden = count === 0;
        badge.textContent = count > 99 ? '99+' : String(count);
        badge.setAttribute('aria-label', `${count} unread ${count === 1 ? 'message' : 'messages'}`);
      }
    } catch { /* A later check retries a temporary mailbox connection error. */ }
    finally { checkingUnread = false; }
  }
  accountMenu.addEventListener('toggle', refreshAccountUnread);
  document.addEventListener('visibilitychange', refreshAccountUnread);
  setInterval(refreshAccountUnread, 30000);
  accountMenu.querySelector('[data-close-account]')?.addEventListener('click', () => { accountMenu.open = false; });
  document.addEventListener('click', event => { if (!accountMenu.contains(event.target)) accountMenu.open = false; });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') accountMenu.open = false; });
}
