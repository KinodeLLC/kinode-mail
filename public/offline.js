// Offline mail: saves recent mail in this browser, shows it when the
// connection drops, and holds new messages in an Outbox until it returns.
(() => {
  const mailbox = document.body.dataset.mailbox;
  if (!mailbox) return;
  const supported = 'serviceWorker' in navigator && 'caches' in window && 'indexedDB' in window && window.isSecureContext;
  const META = 'kinode-offline-meta', STATIC = 'kinode-offline-static', MAIL = 'kinode-offline-mail:';
  const storageKey = name => `kinode-mail-offline:${name}`;
  const config = { enabled: false, days: 30, signOut: 'remove', lastSync: 0 };
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey(mailbox)) || '{}');
    if (stored.enabled === true) config.enabled = true;
    if ([7, 30, 90].includes(stored.days)) config.days = stored.days;
    if (stored.signOut === 'keep') config.signOut = 'keep';
    if (Number.isFinite(stored.lastSync)) config.lastSync = stored.lastSync;
  } catch { /* Offline mail stays off when browser storage is blocked. */ }
  if (!supported) config.enabled = false;
  const saveConfig = () => { try { localStorage.setItem(storageKey(mailbox), JSON.stringify(config)); } catch { /* Keep this page's choice. */ } };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  let offline = !navigator.onLine;

  // Keep in step with offlineKey in sw.js.
  function offlineKey(input) {
    const url = new URL(input, location.origin);
    const query = url.searchParams, kept = new URLSearchParams();
    const path = url.pathname;
    if (path === '/mail') {
      kept.set('folder', query.get('folder') || 'INBOX');
      if (Number(query.get('page')) > 1) kept.set('page', String(Number(query.get('page'))));
    } else if (path === '/mail/message' || path === '/mail/render') {
      kept.set('folder', query.get('folder') || 'INBOX');
      kept.set('uid', query.get('uid') || '');
      if (path === '/mail/render' && query.get('theme') === 'dark') kept.set('theme', 'dark');
    } else return null;
    return url.origin + path + '?' + kept;
  }

  // ---- Connection state -------------------------------------------------
  const banner = document.createElement('div');
  banner.className = 'offline-banner';
  banner.setAttribute('role', 'status');
  banner.hidden = true;
  document.querySelector('.mail-topbar')?.after(banner);
  function showBanner(text, ms = 0) {
    banner.textContent = text;
    banner.hidden = !text;
    if (ms) setTimeout(() => { if (banner.textContent === text) showBanner(offline && config.enabled ? offlineText : ''); }, ms);
  }
  const offlineText = 'You are offline. Showing mail saved on this computer; new messages wait in the Outbox.';
  async function reachable() {
    if (!navigator.onLine) return false;
    try { return (await fetch('/health', { cache: 'no-store', signal: AbortSignal.timeout(6000) })).ok; }
    catch { return false; }
  }
  async function checkConnection() {
    const before = offline;
    offline = !(await reachable());
    if (offline) showBanner(config.enabled ? offlineText : 'You are offline.');
    else if (before) showBanner('');
    if (offline) showOfflineMessage();
    else if (before) { flushOutbox(); }
    return !offline;
  }
  window.addEventListener('online', checkConnection);
  window.addEventListener('offline', checkConnection);
  setInterval(() => { if (offline) checkConnection(); }, 20000);

  // ---- Saved copies -----------------------------------------------------
  async function writeMeta() {
    const meta = await caches.open(META);
    const own = '/__offline/' + encodeURIComponent(mailbox);
    const current = await meta.match('/__offline/current');
    const currentMailbox = current ? await current.text() : '';
    if (config.enabled) {
      await meta.put(own, new Response(String(config.days)));
      if (currentMailbox !== mailbox) await meta.put('/__offline/current', new Response(mailbox));
    } else {
      await meta.delete(own);
      // Another mailbox's saved mail must not appear under this sign-in.
      if (currentMailbox) await meta.delete('/__offline/current');
    }
    return (await meta.keys()).some(request => !request.url.endsWith('/__offline/current'));
  }
  async function removeSavedMail(name = mailbox) {
    await caches.delete(MAIL + name);
    if (name === mailbox) { config.lastSync = 0; saveConfig(); }
  }
  async function controlled() {
    await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return true;
    await Promise.race([new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true })), wait(4000)]);
    return Boolean(navigator.serviceWorker.controller);
  }
  async function saveStaticFiles() {
    const cache = await caches.open(STATIC);
    const paths = new Set(['/site-logo', '/composer.css', '/composer.js']);
    for (const node of document.querySelectorAll('link[rel="stylesheet"][href], script[src]')) {
      const url = new URL(node.href || node.src, location.href);
      if (url.origin === location.origin) paths.add(url.pathname);
    }
    for (const path of paths) {
      try { const response = await fetch(path, { cache: 'no-store' }); if (response.ok) await cache.put(path, response); }
      catch { /* The next sync retries. */ }
    }
  }
  async function removeOldMail(cache) {
    const cutoff = Date.now() - config.days * 86400000;
    for (const request of await cache.keys()) {
      const path = new URL(request.url).pathname;
      if (path !== '/mail/message' && path !== '/mail/render' && path !== '/mail/attachment') continue;
      const entry = await cache.match(request);
      if (Number(entry?.headers.get('X-Kinode-Cached-At')) < cutoff) await cache.delete(request);
    }
  }

  let syncing = false;
  const statusLine = document.querySelector('[data-offline-status]');
  function status(text) { if (statusLine) statusLine.textContent = text; }
  async function describe() {
    if (!statusLine) return;
    if (!config.enabled) return status('');
    let size = '';
    try {
      const estimate = await navigator.storage?.estimate?.();
      if (estimate?.usage) size = ` · about ${(estimate.usage / 1048576).toFixed(estimate.usage < 10485760 ? 1 : 0)} MB used in this browser`;
    } catch { /* Size is optional. */ }
    status(config.lastSync ? `Last synced ${new Date(config.lastSync).toLocaleString()}${size}` : `Not synced yet${size}`);
  }
  async function sync(manual = false) {
    if (!config.enabled || syncing) return;
    if (!manual && Date.now() - config.lastSync < 10 * 60 * 1000) return;
    syncing = true;
    try {
      if (!(await checkConnection())) { status('Offline. Sync runs when the connection returns.'); return; }
      status('Syncing…');
      await writeMeta();
      if (!(await controlled())) { status('Offline mail is ready. Sync starts the next time you open a page.'); return; }
      await saveStaticFiles();
      const cache = await caches.open(MAIL + mailbox);
      const cutoff = Date.now() - config.days * 86400000;
      const skipped = new Set(['all mail', 'starred', 'drafts', 'junk', 'trash']);
      const folders = [...new Set(['INBOX', ...[...document.querySelectorAll('.folder-link')].map(link => new URL(link.href).searchParams.get('folder') || '')])].filter(name => name && !skipped.has(name.toLowerCase())).slice(0, 8);
      let budget = 150, added = 0, stopped = false;
      const get = async path => {
        const response = await fetch(path, { cache: 'no-store' });
        if (response.redirected || !response.ok) { stopped = true; return null; }
        return response;
      };
      await get('/mail/compose');
      await get('/mail/settings?tab=offline');
      for (const folder of folders) {
        if (stopped || budget < 1) break;
        const listing = await get('/mail?folder=' + encodeURIComponent(folder));
        if (!listing) break;
        const page = new DOMParser().parseFromString(await listing.text(), 'text/html');
        for (const row of page.querySelectorAll('a.message-row[href]')) {
          if (stopped || budget < 1) break;
          const when = Date.parse(row.querySelector('time')?.getAttribute('datetime') || '');
          if (Number.isFinite(when) && when < cutoff) continue;
          const target = new URL(row.getAttribute('href'), location.origin);
          if (target.pathname !== '/mail/message') continue;
          const key = offlineKey(target);
          if (await cache.match(key)) continue;
          const message = await get(key.slice(location.origin.length));
          if (!message) break;
          budget--; added++;
          if ((await message.text()).includes('class="html-message"')) {
            await wait(150);
            await get(key.slice(location.origin.length).replace('/mail/message?', '/mail/render?'));
          }
          status(`Syncing… ${added} new message${added === 1 ? '' : 's'} saved`);
          await wait(250);
        }
      }
      await removeOldMail(cache);
      if (!stopped) { config.lastSync = Date.now(); saveConfig(); }
      await describe();
      if (stopped) status('Sync paused. It continues the next time you open webmail.');
    } catch { status('Sync could not finish. It retries the next time you open webmail.'); }
    finally { syncing = false; }
  }

  // HTML messages open in an isolated frame that cannot use saved copies by
  // itself, so the saved body is handed to it while offline.
  let frameFilled = false;
  async function showOfflineMessage() {
    const frame = document.querySelector('.html-message iframe');
    if (!frame || frameFilled || !config.enabled) return;
    const key = offlineKey(frame.getAttribute('src'));
    const copy = key && await (await caches.open(MAIL + mailbox)).match(key).catch(() => undefined)
      || key && await (await caches.open(MAIL + mailbox)).match(key.replace('&theme=dark', '')).catch(() => undefined);
    if (!copy) return;
    frameFilled = true;
    frame.removeAttribute('src');
    frame.srcdoc = await copy.text();
  }
  async function saveOpenMessage() {
    const frame = document.querySelector('.html-message iframe');
    if (!frame || offline || !config.enabled || !navigator.serviceWorker.controller) return;
    const key = offlineKey(frame.getAttribute('src'));
    if (!key || await (await caches.open(MAIL + mailbox)).match(key)) return;
    fetch(key.slice(location.origin.length), { cache: 'no-store' }).catch(() => {});
  }

  // ---- Outbox -----------------------------------------------------------
  function database() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('kinode-mail-offline', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('outbox', { keyPath: 'id', autoIncrement: true });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function outbox(mode, work) {
    const db = await database();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction('outbox', mode);
        const request = work(transaction.objectStore('outbox'));
        transaction.oncomplete = () => resolve(request?.result);
        transaction.onerror = transaction.onabort = () => reject(transaction.error);
      });
    } finally { db.close(); }
  }
  // The Outbox database is only opened once something has been put in it.
  const outboxFlag = 'kinode-mail-outbox-used';
  const outboxUsed = () => { try { return localStorage.getItem(outboxFlag) === '1'; } catch { return false; } };
  const waiting = async () => supported && outboxUsed() ? ((await outbox('readonly', store => store.getAll())) || []).filter(item => item.mailbox === mailbox) : [];

  async function renderOutbox() {
    let items = [];
    try { items = await waiting(); } catch { /* The Outbox is unavailable in this window. */ }
    document.querySelector('.outbox-link')?.remove();
    if (items.length) {
      const link = document.createElement('a');
      link.className = 'outbox-link';
      link.href = '/mail/settings?tab=offline#offline';
      link.innerHTML = '<span>Outbox</span><small></small>';
      link.querySelector('small').textContent = items.length;
      document.querySelector('.primary-folders')?.append(link);
    }
    const list = document.querySelector('[data-outbox-list]');
    if (!list) return;
    list.replaceChildren();
    if (!items.length) {
      const empty = document.createElement('li');
      empty.className = 'rule-empty';
      empty.textContent = 'Nothing waiting to send.';
      list.append(empty);
      return;
    }
    for (const item of items) {
      const row = document.createElement('li');
      row.className = 'rule-row';
      const copy = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = item.fields.subject || '(no subject)';
      const detail = document.createElement('span');
      detail.textContent = `To ${item.fields.to || 'no recipient'} · written ${new Date(item.created).toLocaleString()}${item.error ? ' · ' + item.error : ''}`;
      copy.append(title, detail);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'quiet-button';
      remove.textContent = 'Delete';
      remove.addEventListener('click', async () => {
        if (!window.confirm('Delete this unsent message? It cannot be recovered.')) return;
        await outbox('readwrite', store => store.delete(item.id));
        renderOutbox();
      });
      row.append(copy, remove);
      list.append(row);
    }
  }

  async function sendWaiting() {
    const items = (await waiting()).filter(item => !item.error);
    if (!items.length) return 0;
    const session = await fetch('/mail/session', { cache: 'no-store', headers: { Accept: 'application/json' } }).then(response => response.ok ? response.json() : null).catch(() => null);
    if (!session || session.mailbox !== mailbox) return 0;
    let sent = 0;
    for (const item of items) {
      const body = new FormData();
      body.set('csrf', session.csrf);
      body.set('mailbox', mailbox);
      for (const [name, value] of Object.entries(item.fields)) body.set(name, value);
      for (const index of item.keep || []) body.append('keepAttachment', index);
      for (const file of item.files || []) body.append('attachments', file, file.name);
      let response;
      try { response = await fetch('/mail/send', { method: 'POST', body, redirect: 'manual', cache: 'no-store', headers: { 'X-Kinode-Outbox': '1', Accept: 'application/json' } }); }
      catch { break; }
      if (response.ok) { await outbox('readwrite', store => store.delete(item.id)); sent++; continue; }
      if (response.status !== 400) break;
      const result = await response.json().catch(() => ({}));
      item.error = result.error || 'Could not be sent as written.';
      await outbox('readwrite', store => store.put(item));
    }
    return sent;
  }
  let flushing = false;
  async function flushOutbox() {
    if (flushing || offline || !supported) return;
    flushing = true;
    try {
      // One tab at a time, so a waiting message is never sent twice.
      const sent = navigator.locks ? await navigator.locks.request('kinode-mail-outbox', { ifAvailable: true }, lock => lock ? sendWaiting() : 0) : await sendWaiting();
      if (sent) showBanner(`${sent} message${sent === 1 ? '' : 's'} from your Outbox ${sent === 1 ? 'was' : 'were'} sent.`, 8000);
    } catch { /* The next page load retries. */ }
    finally { flushing = false; renderOutbox(); }
  }

  const composer = document.querySelector('[data-composer]');
  composer?.addEventListener('submit', event => {
    if (event.defaultPrevented || !offline || !config.enabled) return;
    event.preventDefault();
    const action = new URL(event.submitter?.formAction || composer.action).pathname;
    if (action !== '/mail/send') { showBanner('Drafts cannot be saved while offline. Choose Send to place the message in your Outbox.', 8000); return; }
    const value = name => composer.elements.namedItem(name)?.value || '';
    const fields = Object.fromEntries(['to', 'cc', 'bcc', 'subject', 'bodyText', 'bodyHtml', 'draftUid', 'forwardFolder', 'forwardUid'].map(name => [name, value(name)]));
    if (!fields.to.trim() && !fields.cc.trim() && !fields.bcc.trim()) { showBanner('Add at least one recipient before sending.', 8000); return; }
    const item = {
      mailbox, created: Date.now(), fields,
      keep: [...composer.querySelectorAll('input[name="keepAttachment"]:checked')].map(input => input.value),
      files: [...(composer.querySelector('input[type="file"]')?.files || [])]
    };
    try { localStorage.setItem(outboxFlag, '1'); } catch { /* Without storage the message stays in this tab. */ }
    outbox('readwrite', store => store.add(item)).then(
      () => { try { sessionStorage.setItem('kinode-mail-outbox-notice', '1'); } catch { /* The Outbox link still shows it. */ } location.assign('/mail?folder=INBOX'); },
      () => showBanner('Could not save this message to the Outbox. Keep this tab open and send when you are back online.')
    );
  });
  // A compose page opened offline is the saved blank one, so the reply
  // details ride in the address.
  if (composer && offline) {
    const wanted = new URL(location.href).searchParams;
    for (const name of ['to', 'subject']) {
      const field = composer.elements.namedItem(name);
      if (field && !field.value && wanted.get(name)) field.value = wanted.get(name).slice(0, 500);
    }
  }
  function offlineReplyLinks() {
    const details = {};
    for (const row of document.querySelectorAll('.sender-details dl > div')) details[row.querySelector('dt')?.textContent || ''] = row.querySelector('dd')?.textContent || '';
    const address = text => (String(text || '').match(/[^\s<>,;]+@[^\s<>,;]+/) || [''])[0];
    const to = address(details['Reply to']) || address(details.From);
    if (!to) return;
    const subject = 'Re: ' + (details.Subject || '').replace(/^(re|fwd):\s*/i, '');
    for (const link of document.querySelectorAll('a[href^="/mail/compose?mode=reply"]')) link.href = '/mail/compose?' + new URLSearchParams({ to, subject });
  }

  // ---- Things that need a connection ------------------------------------
  document.addEventListener('submit', event => {
    if (!offline || event.defaultPrevented) return;
    const form = event.target;
    if (form === composer && config.enabled) return;
    if (form.matches?.('.mail-search')) {
      event.preventDefault();
      const words = (form.elements.namedItem('q')?.value || '').trim().toLowerCase();
      let shown = 0;
      for (const row of document.querySelectorAll('.message-item')) {
        row.hidden = Boolean(words) && !row.textContent.toLowerCase().includes(words);
        if (!row.hidden) shown++;
      }
      for (const group of document.querySelectorAll('.list-scroll .date-group')) group.hidden = Boolean(words);
      const count = document.querySelector('[data-message-count]');
      if (count && words) count.textContent = `${shown} saved message${shown === 1 ? '' : 's'} match`;
      return;
    }
    if ((form.method || '').toLowerCase() === 'post') {
      event.preventDefault();
      showBanner('That needs a connection. Try again when you are back online.', 8000);
    }
  });
  for (const form of document.querySelectorAll('form[action="/mail/logout"], form[action="/mail/logout-all"]')) {
    form.addEventListener('submit', event => {
      if (!supported || offline || form.dataset.offlineCleared) return;
      const everyone = form.getAttribute('action') === '/mail/logout-all';
      const names = [];
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index) || '';
        if (!key.startsWith(storageKey(''))) continue;
        const name = key.slice(storageKey('').length);
        if (!everyone && name !== mailbox) continue;
        try { const stored = JSON.parse(localStorage.getItem(key) || '{}'); if (stored.enabled && stored.signOut !== 'keep') names.push(name); } catch { /* Skip unreadable entries. */ }
      }
      if (!names.length) return;
      event.preventDefault();
      form.dataset.offlineCleared = '1';
      Promise.all(names.map(name => removeSavedMail(name))).then(() => caches.open(META)).then(meta => meta.delete('/__offline/current')).catch(() => {}).finally(() => form.submit());
    });
  }

  // ---- Settings tab -----------------------------------------------------
  const panel = document.querySelector('[data-offline-settings]');
  if (panel) {
    if (!supported) document.querySelector('[data-offline-unsupported]').hidden = false;
    else {
      panel.hidden = false;
      const enable = panel.querySelector('[data-offline-enable]');
      const days = panel.querySelector('[data-offline-days]');
      const signOut = [...panel.querySelectorAll('[data-offline-signout]')];
      const syncNow = panel.querySelector('[data-offline-sync]');
      const clear = panel.querySelector('[data-offline-clear]');
      const reflect = () => {
        enable.checked = config.enabled;
        days.value = String(config.days);
        for (const option of signOut) option.checked = option.value === config.signOut;
        days.disabled = syncNow.disabled = clear.disabled = !config.enabled;
        for (const option of signOut) option.disabled = !config.enabled;
      };
      reflect();
      describe();
      enable.addEventListener('change', async () => {
        config.enabled = enable.checked;
        saveConfig();
        reflect();
        try {
          if (config.enabled) {
            await writeMeta();
            navigator.storage?.persist?.().catch(() => {});
            await sync(true);
          } else {
            await removeSavedMail();
            const othersRemain = await writeMeta();
            if (!othersRemain) { await caches.delete(STATIC); await (await navigator.serviceWorker.getRegistration('/'))?.unregister(); }
            status('Offline mail is off and saved mail was removed from this browser.');
          }
        } catch { status('Could not change offline mail in this browser.'); }
      });
      days.addEventListener('change', async () => {
        config.days = Number(days.value);
        saveConfig();
        await writeMeta().catch(() => {});
        sync(true);
      });
      for (const option of signOut) option.addEventListener('change', () => { if (option.checked) { config.signOut = option.value; saveConfig(); } });
      syncNow.addEventListener('click', () => sync(true));
      clear.addEventListener('click', async () => {
        if (!window.confirm('Remove mail saved for offline use from this browser? Mail on the server is not affected.')) return;
        await removeSavedMail().catch(() => {});
        status('Saved mail was removed from this browser.');
      });
    }
  }

  // ---- Start ------------------------------------------------------------
  function outboxNotice() {
    try {
      if (!sessionStorage.getItem('kinode-mail-outbox-notice')) return;
      sessionStorage.removeItem('kinode-mail-outbox-notice');
      showBanner('Saved to your Outbox. It will send when you are back online.', 10000);
    } catch { /* Notices are optional. */ }
  }
  if (offline) offlineReplyLinks();
  if (supported) {
    renderOutbox();
    checkConnection().then(async online => {
      outboxNotice();
      if (!online) { offlineReplyLinks(); return; }
      await flushOutbox();
      if (!config.enabled) {
        // Mail saved for another mailbox must not be offered under this one.
        if ((await caches.keys()).includes(META)) await writeMeta().catch(() => {});
        return;
      }
      await writeMeta().catch(() => {});
      await navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
      saveOpenMessage();
      setTimeout(() => sync(false), 4000);
    });
  }
})();
