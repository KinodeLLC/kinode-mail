// Keyboard shortcuts, off unless turned on in Settings.
(() => {
  if (!document.body.dataset.mailbox) return;
  const enabled = () => window.kinodeView?.get('shortcuts') === 'on';
  const keys = [['c', 'Compose'], ['/', 'Search'], ['j / k', 'Older / newer message'], ['o or Enter', 'Open'], ['u', 'Back to the list'], ['r', 'Reply'], ['a', 'Reply all'], ['f', 'Forward'], ['e', 'Archive'], ['#', 'Delete'], ['s', 'Star or unstar'], ['g then i', 'Go to Inbox'], ['?', 'Show this list']];
  let prefix = 0;
  let dialog;

  const rows = () => [...document.querySelectorAll('.list-scroll .message-item')].filter(row => !row.hidden);
  const focused = () => document.querySelector('.message-item.key-focus') || document.querySelector('.message-row.selected')?.closest('.message-item');
  function move(step) {
    const all = rows();
    if (!all.length) return;
    const index = all.indexOf(focused());
    const next = all[Math.max(0, Math.min(all.length - 1, index < 0 ? 0 : index + step))];
    document.querySelector('.message-item.key-focus')?.classList.remove('key-focus');
    next.classList.add('key-focus');
    next.scrollIntoView({ block: 'nearest' });
    return next;
  }
  function open(row) {
    const link = row?.querySelector('a.message-row[href]');
    if (!link) return;
    if (typeof window.armReadIntent === 'function') window.armReadIntent(link);
    location.assign(link.href);
  }
  function follow(selector) {
    const link = document.querySelector(selector);
    if (link) location.assign(link.href);
  }
  function press(selector) {
    const button = document.querySelector(selector);
    if (button) button.form.requestSubmit(button);
  }
  function help() {
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'shortcut-dialog';
      const title = document.createElement('h2');
      title.textContent = 'Keyboard shortcuts';
      const list = document.createElement('div');
      list.className = 'shortcut-list';
      const items = document.createElement('dl');
      for (const [key, action] of keys) {
        const row = document.createElement('div'), term = document.createElement('dt'), cap = document.createElement('kbd'), text = document.createElement('dd');
        cap.textContent = key;
        text.textContent = action;
        term.append(cap);
        row.append(term, text);
        items.append(row);
      }
      list.append(items);
      const form = document.createElement('form');
      form.method = 'dialog';
      const close = document.createElement('button');
      close.className = 'quiet-button';
      close.textContent = 'Close';
      form.append(close);
      dialog.append(title, list, form);
      document.body.append(dialog);
    }
    if (!dialog.open) dialog.showModal();
  }

  document.addEventListener('keydown', event => {
    if (!event.isTrusted || event.defaultPrevented || !enabled() || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (target.closest?.('input, textarea, select, [contenteditable="true"], dialog[open]')) return;
    const key = event.key;
    const now = Date.now();
    if (prefix && now - prefix < 1500 && key === 'i') { prefix = 0; event.preventDefault(); location.assign('/mail?folder=INBOX'); return; }
    prefix = key === 'g' ? now : 0;
    const reader = '.reader-pane ';
    const actions = {
      c: () => location.assign('/mail/compose'),
      '/': () => document.querySelector('.mail-search input[name="q"]')?.focus(),
      j: () => { const row = move(1); if (document.body.classList.contains('has-reader')) open(row); },
      k: () => { const row = move(-1); if (document.body.classList.contains('has-reader')) open(row); },
      o: () => open(focused()),
      Enter: () => { if (!target.closest?.('a, button, summary')) open(document.querySelector('.message-item.key-focus')); else return false; },
      u: () => follow('.mail-list .list-heading a.icon-button'),
      r: () => follow(reader + 'a[href^="/mail/compose?mode=reply&"]'),
      a: () => follow(reader + 'a[href^="/mail/compose?mode=replyall&"]'),
      f: () => follow(reader + 'a[href^="/mail/compose?mode=forward&"]'),
      e: () => press(reader + '.message-tools button[name="action"][value="archive"]'),
      '#': () => press(reader + '.reader-actions form[action="/mail/delete"] button'),
      s: () => press(reader + '.sender-right form[action="/mail/action"] button'),
      '?': help
    };
    const action = actions[key];
    if (!action) return;
    if (action() !== false) event.preventDefault();
  });
})();
