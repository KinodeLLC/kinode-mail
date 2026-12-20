// Theme picker, template editor, and the small menus of the modern layout.
(() => {
  const body = document.body, css = document.getElementById('mailbox-theme');

  // ---- Menus: one open at a time, closed by Escape or a click elsewhere ----
  const menus = () => [...document.querySelectorAll('.pop-menu[open], .account-switcher[open], .sender-details[open], .ai-sources[open], .label-create[open]')];
  document.addEventListener('click', event => { for (const menu of menus()) if (!menu.contains(event.target)) menu.open = false; });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    for (const menu of menus()) { menu.open = false; if (menu.contains(document.activeElement)) menu.querySelector('summary')?.focus(); }
  });

  // ---- List sections ----
  const list = document.querySelector('.list-scroll'), foldKey = 'kinode-mail-folded:' + (body.dataset.mailbox || '');
  if (list && body.dataset.layout === 'modern') {
    const fold = (name, closed) => list.classList.toggle('fold-' + name, closed);
    let folded = [];
    try { folded = JSON.parse(localStorage.getItem(foldKey) || '[]'); } catch { /* Sections start open. */ }
    for (const name of ['unread', 'rest']) fold(name, Array.isArray(folded) && folded.includes(name));
    list.addEventListener('click', event => {
      const button = event.target.closest('[data-section-toggle]');
      if (!button) return;
      const name = button.dataset.sectionToggle;
      fold(name, !list.classList.contains('fold-' + name));
      try { localStorage.setItem(foldKey, JSON.stringify(['unread', 'rest'].filter(item => list.classList.contains('fold-' + item)))); } catch { /* Lasts for this page. */ }
    });
  }

  for (const form of document.querySelectorAll('[data-submit-on-change]')) form.addEventListener('change', () => form.requestSubmit());

  // ---- Theme picker ----
  const form = document.querySelector('[data-theme-form]');
  if (form && css) {
    const file = form.querySelector('[data-theme-file]'), message = form.querySelector('[data-theme-message]'), cancel = form.querySelector('[data-theme-cancel]'), save = form.querySelector('[type="submit"]');
    const tile = form.querySelector('[data-own-tile]'), ownPreview = form.querySelector('[data-own-preview]'), saved = { href: css.href, kind: body.dataset.themeKind };
    const first = form.elements.theme.value;
    let photo = null, photoUrl = '';
    const changed = value => { cancel.disabled = save.disabled = !value; };
    changed(false);
    const own = document.createElement('style');
    document.head.append(own);
    const show = id => {
      const kind = id === 'my-photo' ? 'own' : form.querySelector(`input[value="${id}"]`)?.closest('.theme-tile').querySelector('span[style*="/themes/"]') ? 'photo' : id === 'default' && body.dataset.layout !== 'modern' ? 'default' : 'color';
      css.href = '/mailbox-theme.css?theme=' + encodeURIComponent(id);
      body.dataset.themeKind = kind;
      own.textContent = id === 'my-photo' && photoUrl ? `:root{--theme-photo:url("${photoUrl}")!important}` : '';
      changed(id !== first || (id === 'my-photo' && photo));
    };
    cancel.addEventListener('click', () => {
      css.href = saved.href;
      body.dataset.themeKind = saved.kind;
      own.textContent = message.textContent = '';
      for (const input of form.elements.theme) input.checked = input.value === first;
      changed(false);
    });
    form.addEventListener('change', event => { if (event.target.name === 'theme') show(event.target.value); });
    form.querySelector('[data-theme-photo]').addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      const chosen = file.files[0];
      if (!chosen) return;
      message.textContent = 'Opening your photo…';
      try {
        // Drawing the photo again makes it a sensible size and leaves out
        // details such as where it was taken.
        const image = await createImageBitmap(chosen), scale = Math.min(1, 2560 / image.width, 1600 / image.height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
        const paint = canvas.getContext('2d');
        paint.fillStyle = '#222'; paint.fillRect(0, 0, canvas.width, canvas.height);
        paint.drawImage(image, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.85, 0.7, 0.5]) {
          photo = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
          if (photo && photo.size < 3.5 * 1024 * 1024) break;
        }
        if (!photo) throw new Error('unreadable');
        photoUrl = canvas.toDataURL('image/jpeg', 0.7);
        ownPreview.style.backgroundImage = `url("${photoUrl}")`;
        tile.hidden = false;
        tile.querySelector('input').checked = true;
        tile.scrollIntoView({ block: 'nearest' });
        show('my-photo');
        message.textContent = '';
      } catch { message.textContent = 'That photo could not be opened. Try a JPG or PNG.'; }
      file.value = '';
    });
    form.addEventListener('submit', async event => {
      if (!photo || form.elements.theme.value !== 'my-photo') return;
      event.preventDefault();
      message.textContent = 'Saving…';
      const data = new FormData(form);
      data.set('photo', photo, 'photo.jpg');
      try {
        const response = await fetch(form.getAttribute('action'), { method: 'POST', body: data });
        location.assign(response.redirected ? response.url : '/mail/settings?tab=themes');
      } catch { message.textContent = 'Could not save. Check your connection and try again.'; }
    });
  }

  // ---- Template editor ----
  const template = document.querySelector('[data-template-form]');
  if (template) {
    const fonts = { standard: 'Roboto,"Segoe UI Variable Text","Segoe UI",Arial,sans-serif', wide: 'Verdana,"DejaVu Sans",sans-serif', serif: 'Georgia,"Times New Roman",serif', mono: 'Consolas,"Courier New",monospace' };
    const lengths = { textSize: 'text', rowHeight: 'row', sidebarWidth: 'sidebar', senderWidth: 'sender', corners: 'corner', blur: 'blur' }, shares = { panelOpacity: 'opacity', dim: 'dim' };
    template.addEventListener('input', event => {
      const { name, value, checked } = event.target;
      const output = template.querySelector(`[data-output="${name}"]`);
      if (output) output.textContent = value + event.target.dataset.unit;
      if (lengths[name]) body.style.setProperty('--t-' + lengths[name], value + 'px');
      else if (shares[name]) body.style.setProperty('--t-' + shares[name], value / 100);
      else if (name === 'font') body.style.setProperty('--t-font', fonts[value]);
      else if (name === 'compose') body.dataset.tCompose = value;
      else if (event.target.type === 'checkbox' && name !== 'customAccent') body.setAttribute('data-t-' + name, checked ? 'on' : 'off');
      if (name === 'accent') template.elements.customAccent.checked = true;
      if (name === 'accent' || name === 'customAccent') {
        const own = template.elements.customAccent.checked;
        for (const part of ['--accent', '--accent-hover', '--theme-accent-text']) own ? body.style.setProperty(part, template.elements.accent.value) : body.style.removeProperty(part);
      }
    });
  }

  // ---- Links ----
  const links = document.querySelector('[data-links-form]');
  if (links) {
    const rows = links.querySelector('.link-rows');
    links.addEventListener('click', event => {
      if (event.target.closest('[data-link-remove]')) {
        const row = event.target.closest('li');
        if (rows.children.length > 1) row.remove(); else for (const input of row.querySelectorAll('input')) input.value = '';
      }
      if (event.target.closest('[data-link-add]') && rows.children.length < 30) {
        const row = rows.lastElementChild.cloneNode(true);
        for (const input of row.querySelectorAll('input')) input.value = '';
        rows.append(row);
        row.querySelector('input').focus();
      }
    });
  }

  // ---- Search options ----
  const search = document.querySelector('[data-mail-search]');
  if (search) {
    search.querySelector('.search-options').addEventListener('toggle', event => { if (event.target.open) search.elements.from.focus(); });
    search.elements.within.addEventListener('change', () => {
      const now = new Date();
      if (!search.elements.date.value) search.elements.date.value = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    });
    search.addEventListener('submit', event => {
      if (event.defaultPrevented) return;
      // Leave empty boxes out of the address.
      const unused = [...search.elements].filter(field => field.name && field.tagName !== 'BUTTON' && !field.value);
      if (!search.elements.size.value) unused.push(search.elements.sizeop, search.elements.unit);
      if (!search.elements.date.value) unused.push(search.elements.within);
      for (const field of unused) field.disabled = true;
      setTimeout(() => { for (const field of unused) field.disabled = false; });
    });
  }

  for (const button of document.querySelectorAll('[data-copy]')) {
    button.addEventListener('click', async () => {
      const source = button.parentElement.querySelector('[data-copy-source]');
      try { await navigator.clipboard.writeText(source.value); button.textContent = 'Copied'; } catch { source.select(); }
    });
  }

  // ---- Helper on this computer ----
  const helper = document.querySelector('[data-helper-status]');
  if (helper && !helper.textContent.startsWith('Connected')) {
    const wait = async () => {
      try {
        const response = await fetch('/mail/ai/status', { cache: 'no-store', headers: { Accept: 'application/json' } });
        if (response.ok && (await response.json()).connected) { helper.innerHTML = '<strong>Connected.</strong> <a href="/mail/ai">Open AI Inbox</a>'; return; }
        if (response.status === 401) return;
      } catch { /* The next check retries. */ }
      setTimeout(wait, 4000);
    };
    setTimeout(wait, 4000);
  }

  // ---- AI Inbox ----
  if (document.querySelector('[data-ai-running]')) {
    const check = async () => {
      try {
        const response = await fetch('/mail/ai/status', { cache: 'no-store', headers: { Accept: 'application/json' } });
        if (response.status === 401 || (response.ok && !(await response.json()).running)) return location.assign('/mail/ai');
      } catch { /* The next check retries. */ }
      setTimeout(check, 3000);
    };
    setTimeout(check, 3000);
  }
})();
