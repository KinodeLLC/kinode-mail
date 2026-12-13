const form = document.querySelector('[data-composer]');
if (form) {
  const editor = form.querySelector('.compose-editor');
  const files = form.querySelector('input[type="file"]');
  const list = form.querySelector('.compose-files');
  const status = form.querySelector('[data-autosave-status]');
  const draftUid = form.elements.namedItem('draftUid');
  const discard = form.querySelector('[data-discard-draft]');
  const editable = ['to', 'cc', 'bcc', 'subject'].map(name => form.elements.namedItem(name));
  let revision = 0;
  let savedRevision = 0;
  let timer = null;
  let pending = null;
  let stopping = false;
  let lastEditAt = 0;

  function showStatus(message, error = false) {
    if (!status) return;
    status.textContent = message;
    status.dataset.error = error ? 'true' : 'false';
  }

  function savedStatus() {
    showStatus('Draft saved');
  }

  function queueAutosave() {
    if (stopping) return;
    clearTimeout(timer);
    showStatus('Unsaved changes');
    timer = setTimeout(() => { void autosave().catch(() => {}); }, Math.max(0, lastEditAt + 3000 - Date.now()));
  }

  function changed() {
    revision += 1;
    lastEditAt = Date.now();
    queueAutosave();
  }

  function draftPayload() {
    const payload = new FormData();
    payload.set('csrf', form.elements.namedItem('csrf').value);
    payload.set('mailbox', form.elements.namedItem('mailbox').value);
    payload.set('draftUid', draftUid.value);
    payload.set('forwardFolder', form.elements.namedItem('forwardFolder').value);
    payload.set('forwardUid', form.elements.namedItem('forwardUid').value);
    payload.set('bodyText', editor.innerText);
    payload.set('bodyHtml', editor.innerHTML);
    for (const field of editable) payload.set(field.name, field.value);
    const kept = [...form.querySelectorAll('input[name="keepAttachment"]:checked')];
    for (const input of kept) payload.append('keepAttachment', input.value);
    const selectedFiles = [...(files?.files || [])];
    for (const file of selectedFiles) payload.append('attachments', file, file.name);
    return { payload, kept, selectedFiles };
  }

  function updateSavedAttachments(kept, selectedFiles) {
    const keepSet = new Set(kept);
    for (const input of form.querySelectorAll('input[name="keepAttachment"]')) {
      if (!keepSet.has(input)) input.closest('.compose-file')?.remove();
    }
    let index = 0;
    for (const input of form.querySelectorAll('input[name="keepAttachment"]')) input.value = String(index++);
    list.querySelectorAll('.new-file').forEach(node => node.remove());
    for (const file of selectedFiles) {
      const chip = document.createElement('label');
      chip.className = 'compose-file';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.name = 'keepAttachment';
      checkbox.value = String(index++);
      checkbox.checked = true;
      checkbox.addEventListener('change', changed);
      const label = document.createElement('span');
      label.textContent = file.name;
      const size = document.createElement('small');
      size.textContent = `${Math.ceil(file.size / 1024)} KB`;
      chip.append(checkbox, label, size);
      list.append(chip);
    }
    if (files) files.value = '';
  }

  async function autosave() {
    clearTimeout(timer);
    timer = null;
    if (stopping || pending || revision === savedRevision) return pending;
    const savingRevision = revision;
    showStatus('Saving draft…');
    const { payload, kept, selectedFiles } = draftPayload();
    for (const input of form.querySelectorAll('input[name="keepAttachment"]')) input.disabled = true;
    if (files) files.disabled = true;
    pending = (async () => {
      const response = await fetch('/mail/draft/autosave', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Accept': 'application/json' },
        body: payload
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !Number.isSafeInteger(result.uid) || result.uid < 1) {
        throw new Error(result.error || 'Could not save draft. Try again.');
      }
      draftUid.value = String(result.uid);
      discard.textContent = 'Discard draft';
      updateSavedAttachments(kept, selectedFiles);
      const current = new URL(window.location.href);
      current.search = '';
      current.searchParams.set('draft', String(result.uid));
      window.history.replaceState(null, '', current);
      savedRevision = savingRevision;
      if (revision === savedRevision) savedStatus();
    })();
    try {
      await pending;
    } catch (error) {
      showStatus(error.message || 'Could not save draft. Try again.', true);
      throw error;
    } finally {
      for (const input of form.querySelectorAll('input[name="keepAttachment"]')) input.disabled = false;
      if (files) files.disabled = false;
      pending = null;
      if (!stopping && revision > savingRevision) {
        queueAutosave();
      }
    }
  }

  for (const field of editable) field.addEventListener('input', changed);
  editor.addEventListener('input', changed);
  window.addEventListener('beforeunload', event => {
    if (stopping || (revision === savedRevision && !pending)) return;
    event.preventDefault();
    event.returnValue = '';
  });

  for (const button of form.querySelectorAll('[data-format]')) {
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', () => {
      editor.focus();
      const command = button.dataset.format;
      let value = button.dataset.value || null;
      if (command === 'createLink') {
        value = window.prompt('Link address (https:// or mailto:)');
        if (!value || !/^(https?:\/\/|mailto:)/i.test(value)) return;
      }
      document.execCommand(command, false, value);
      changed();
    });
  }

  files?.addEventListener('change', () => {
    list.querySelectorAll('.new-file').forEach(node => node.remove());
    for (const file of files.files) {
      const chip = document.createElement('div');
      chip.className = 'compose-file new-file';
      chip.textContent = `${file.name} · ${Math.ceil(file.size / 1024)} KB`;
      list.append(chip);
    }
    changed();
  });
  for (const checkbox of form.querySelectorAll('input[name="keepAttachment"]')) {
    checkbox.addEventListener('change', changed);
  }

  form.addEventListener('submit', event => {
    const action = new URL(event.submitter?.formAction || form.action).pathname;
    if (pending) {
      event.preventDefault();
      stopping = true;
      const submitter = event.submitter;
      pending.then(
        () => form.requestSubmit(submitter),
        () => {
          stopping = false;
          form.requestSubmit(submitter);
        }
      );
      return;
    }
    clearTimeout(timer);
    timer = null;
    if (action === '/mail/draft/discard') {
      stopping = true;
      if (!draftUid.value) {
        event.preventDefault();
        window.location.assign('/mail?folder=INBOX');
      }
      return;
    }
    const bodyText = editor.innerText;
    const bodyHtml = editor.innerHTML;
    form.elements.namedItem('bodyText').value = bodyText;
    form.elements.namedItem('bodyHtml').value = bodyHtml;
    if (bodyText.length > 1000000 || bodyHtml.length > 1500000 || new Blob([bodyText]).size > 2 * 1024 * 1024 || new Blob([bodyHtml]).size > 2 * 1024 * 1024) {
      event.preventDefault();
      editor.setAttribute('data-error', 'This message is too large to save as one email. Your text is still here.');
      return;
    }
    if (action === '/mail/send' && !bodyText.trim()) {
      event.preventDefault();
      editor.focus();
      editor.setAttribute('data-error', 'Write a message before sending.');
      changed();
      return;
    }
    const kept = form.querySelectorAll('input[name="keepAttachment"]:checked').length;
    const chosen = files?.files || [];
    if (chosen.length + kept > 3 || [...chosen].some(file => file.size > 4 * 1024 * 1024)) {
      event.preventDefault();
      editor.setAttribute('data-error', 'Attach up to 3 files, 4 MB each.');
      changed();
      return;
    }
    editor.removeAttribute('data-error');
    stopping = true;
  });
}
