const bulkForm = document.querySelector('[data-bulk-form]');
const readIntentKey = 'kinode-mail-read-intent';
const markRead = document.querySelector('[data-mark-read]');
let readIntent;
try {
  const targetUrl = new URL(location.href);
  const nonce = targetUrl.searchParams.get('readIntent');
  readIntent = JSON.parse(localStorage.getItem(readIntentKey) || 'null');
  if (nonce) {
    targetUrl.searchParams.delete('readIntent');
    history.replaceState(null, '', targetUrl);
    localStorage.removeItem(readIntentKey);
  }
  if (readIntent?.nonce !== nonce) readIntent = null;
} catch { readIntent = null; }
if (markRead && readIntent?.mailbox === markRead.dataset.mailbox && readIntent.folder === markRead.dataset.folder && readIntent.uid === markRead.dataset.uid && Date.now() - readIntent.time < 30000) {
  fetch('/mail/mark-read', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mailbox: markRead.dataset.mailbox, folder: markRead.dataset.folder, uid: markRead.dataset.uid, csrf: markRead.dataset.csrf }),
    cache: 'no-store'
  }).then(response => {
    if (response.ok) document.querySelector('.message-row.selected')?.classList.remove('unread');
  }).catch(() => { /* The Mark read control remains available. */ });
}
function armReadIntent(link) {
  if (!link) return;
  const target = new URL(link.href);
  if (target.origin !== location.origin || target.pathname !== '/mail/message') return;
  try {
    const nonce = crypto.randomUUID();
    target.searchParams.set('readIntent', nonce);
    localStorage.setItem(readIntentKey, JSON.stringify({ nonce, mailbox: document.body.dataset.mailbox, folder: target.searchParams.get('folder'), uid: target.searchParams.get('uid'), time: Date.now() }));
    link.href = target.href;
  } catch { /* The Mark read control remains available. */ }
}
document.addEventListener('click', event => {
  if (event.isTrusted && !event.defaultPrevented && event.button === 0) armReadIntent(event.target.closest('a.message-row[href]'));
});
document.addEventListener('auxclick', event => {
  if (event.isTrusted && !event.defaultPrevented && event.button === 1) armReadIntent(event.target.closest('a.message-row[href]'));
});
document.addEventListener('keydown', event => {
  if (event.isTrusted && !event.defaultPrevented && event.key === 'Enter') armReadIntent(event.target.closest('a.message-row[href]'));
});
if (bulkForm) {
  const list = document.querySelector('.mail-list');
  const scroll = list.querySelector('.list-scroll');
  const boxes = () => [...scroll.querySelectorAll('[data-message-select]')];
  const all = bulkForm.querySelector('[data-select-all]');
  const count = bulkForm.querySelector('[data-selected-count]');
  const actions = [...bulkForm.querySelectorAll('button[name="action"]')];
  function updateSelection() {
    const rows = boxes();
    const selected = rows.filter(box => box.checked).length;
    all.disabled = !rows.length;
    all.checked = !!rows.length && selected === rows.length;
    all.indeterminate = selected > 0 && selected < rows.length;
    count.textContent = selected + ' selected';
    for (const action of actions) action.disabled = !selected;
  }
  all.addEventListener('change', () => {
    for (const box of boxes()) box.checked = all.checked;
    updateSelection();
  });
  scroll.addEventListener('change', updateSelection);
  bulkForm.addEventListener('submit', event => {
    if (!boxes().some(box => box.checked)) event.preventDefault();
  });
  updateSelection();

  const params = new URLSearchParams({
    folder: list.dataset.mailFolder,
    q: new URL(location.href).searchParams.get('q') || '',
    uid: list.dataset.selectedUid,
    page: list.dataset.page || '1',
    category: list.dataset.category || ''
  });
  let busy = false, stopped = false, lastRows;
  async function refreshList() {
    if (busy || stopped || document.hidden) return;
    busy = true;
    try {
      const response = await fetch('/mail/list-updates?' + params, {
        headers: { 'X-Kinode-Mailbox': encodeURIComponent(document.body.dataset.mailbox) },
        cache: 'no-store', signal: AbortSignal.timeout(20000)
      });
      if (response.status === 401 || response.status === 409) { stopped = true; return; }
      if (!response.ok) return;
      const data = await response.json();
      if (lastRows !== data.rows) {
        const checked = new Set(boxes().filter(box => box.checked).map(box => box.value));
        const active = document.activeElement;
        const oldItem = active.closest('.message-item');
        const focusId = oldItem?.querySelector('[data-message-select]').value;
        const selector = active.matches('button') ? 'button' : active.matches('a') ? 'a' : '[data-message-select]';
        const visible = [...scroll.querySelectorAll('.message-item')].find(row => row.getBoundingClientRect().bottom > scroll.getBoundingClientRect().top);
        const anchor = scroll.scrollTop > 0 && visible?.querySelector('[data-message-select]').value;
        const oldY = visible?.getBoundingClientRect().top;
        scroll.innerHTML = data.rows;
        for (const box of boxes()) {
          box.checked = checked.has(box.value);
          const row = box.closest('.message-item');
          if (box.value === anchor) scroll.scrollTop += row.getBoundingClientRect().top - oldY;
          if (box.value === focusId) row.querySelector(selector)?.focus({ preventScroll: true });
        }
        lastRows = data.rows;
        updateSelection();
      }
      list.querySelector('[data-message-count]').textContent = data.count;
      for (const link of document.querySelectorAll('.folder-link')) {
        const folder = new URL(link.href).searchParams.get('folder');
        const unread = data.unread[folder.toLowerCase()];
        let badge = link.querySelector('small');
        if (!unread) { badge?.remove(); continue; }
        if (!badge) { badge = document.createElement('small'); link.append(badge); }
        badge.textContent = unread;
      }
    } catch { /* A later poll retries temporary connection failures. */ }
    finally { busy = false; }
  }
  if (list.hasAttribute('data-mail-folder') && !list.hasAttribute('data-search-results')) {
    setInterval(refreshList, 15000);
    document.addEventListener('visibilitychange', refreshList);
    window.addEventListener('focus', refreshList);
  }
}
