const passkeyList = document.querySelector('[data-passkey-list]');
const passkeyFeedback = document.querySelector('[data-passkey-feedback]');
const passkeyPassword = document.querySelector('#passkey-password');
const passkeyCsrf = document.querySelector('input[name="csrf"]')?.value || '';
const passkeyAddress = document.body.dataset.mailbox?.trim().toLowerCase();

async function loadPasskeys() {
  const response = await fetch('/mail/passkeys', { credentials: 'same-origin' });
  if (!response.ok) throw new Error('Could not load saved keys.');
  const { credentials } = await response.json();
  if (passkeyAddress && Array.isArray(credentials)) {
    const ids = [...new Set(credentials.filter(key => key.rpID === location.hostname && typeof key.id === 'string' && /^[A-Za-z0-9_-]{1,2048}$/.test(key.id)).map(key => key.id))].slice(0, 10);
    try { localStorage.setItem(`kinode-mail:passkeys:${passkeyAddress}`, JSON.stringify(ids)); }
    catch { /* Security key sign-in may need a password on this browser. */ }
  }
  return credentials;
}

if (!passkeyList && passkeyAddress) loadPasskeys().catch(() => {});

if (passkeyList) {
  function feedback(message, isError = false) {
    passkeyFeedback.textContent = message;
    passkeyFeedback.dataset.kind = isError ? 'error' : '';
  }

  async function postJSON(url, body) {
    const response = await fetch(url, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, csrf: passkeyCsrf }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not finish this action.');
    return result;
  }

  async function refreshKeys() {
    const credentials = await loadPasskeys();
    passkeyList.replaceChildren();
    if (!credentials.length) {
      const empty = document.createElement('p');
      empty.textContent = 'No passkeys or security keys added yet.';
      passkeyList.append(empty);
      return;
    }
    for (const key of credentials) {
      const row = document.createElement('div');
      row.className = 'passkey-row';
      const info = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = key.name;
      const detail = document.createElement('small');
      const added = key.createdAt ? new Date(key.createdAt).toLocaleDateString() : 'Earlier';
      detail.textContent = `${key.rpID} · Added ${added}`;
      info.append(name, detail);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${key.name} added ${added}`);
      remove.addEventListener('click', async () => {
        remove.disabled = true;
        try { await postJSON('/mail/passkeys/remove', { id: key.id }); feedback('Key removed.'); await refreshKeys(); }
        catch (error) { feedback(error.message, true); remove.disabled = false; }
      });
      row.append(info, remove);
      passkeyList.append(row);
    }
  }

  for (const button of document.querySelectorAll('[data-add-passkey]')) {
    if (!window.PublicKeyCredential || !window.SimpleWebAuthnBrowser) {
      button.disabled = true;
      button.title = 'This browser does not support passkeys or security keys.';
      continue;
    }
    button.addEventListener('click', async () => {
      const password = passkeyPassword.value;
      if (!password) { feedback('Enter your mailbox password first.', true); passkeyPassword.focus(); return; }
      button.disabled = true;
      feedback('Waiting for your device…');
      try {
        const optionsJSON = await postJSON('/mail/passkeys/register/options', { password, kind: button.dataset.addPasskey });
        const response = await window.SimpleWebAuthnBrowser.startRegistration({ optionsJSON });
        await postJSON('/mail/passkeys/register/verify', { response });
        passkeyPassword.value = '';
        feedback('Key added. You can use it at the next sign-in.');
        await refreshKeys();
      } catch (error) {
        feedback(error.name === 'NotAllowedError' ? 'Key setup was cancelled or timed out.' : error.message, true);
      } finally {
        button.disabled = false;
      }
    });
  }
  refreshKeys().catch(error => feedback(error.message, true));
}
