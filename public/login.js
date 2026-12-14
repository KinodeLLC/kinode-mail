const passwordInput = document.querySelector('#mail-password');
const passwordToggle = document.querySelector('[data-toggle-password]');
const passkeyButton = document.querySelector('[data-passkey-login]');
const loginStatus = document.querySelector('[data-login-status]');
const addressInput = document.querySelector('#mail-address');
const csrf = document.querySelector('input[name="csrf"]')?.value || '';
const passkeyHint = document.querySelector('.login-hint');
if (passkeyHint) passkeyHint.textContent = 'First time using a key? Log in with your password, then add one in Settings. On a new browser, sign in with your password once to enable a security key here.';

function cachedPasskeyIds(address) {
  try {
    const ids = JSON.parse(localStorage.getItem(`kinode-mail:passkeys:${address}`) || '[]');
    return Array.isArray(ids) ? [...new Set(ids.filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,2048}$/.test(id)))].slice(0, 10) : [];
  } catch { return []; }
}

function rememberPasskeyId(address, id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,2048}$/.test(id)) return;
  try { localStorage.setItem(`kinode-mail:passkeys:${address}`, JSON.stringify([...new Set([...cachedPasskeyIds(address), id])].slice(-10))); }
  catch { /* Passkey sign-in still works when browser storage is unavailable. */ }
}

const anotherPasskeyButton = document.createElement('button');
anotherPasskeyButton.type = 'button';
anotherPasskeyButton.className = 'login-passkey';
anotherPasskeyButton.textContent = 'Try another passkey';
anotherPasskeyButton.hidden = true;
passkeyButton?.after(anotherPasskeyButton);

passwordToggle?.addEventListener('click', () => {
  const visible = passwordInput.type === 'text';
  passwordInput.type = visible ? 'password' : 'text';
  passwordToggle.textContent = visible ? 'Show' : 'Hide';
  passwordToggle.setAttribute('aria-label', visible ? 'Show password' : 'Hide password');
});

function status(message, kind = '') {
  loginStatus.textContent = message;
  loginStatus.dataset.kind = kind;
}

async function postJSON(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, csrf }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Sign-in could not continue.');
  return result;
}

if (!window.PublicKeyCredential || !window.SimpleWebAuthnBrowser) {
  passkeyButton.disabled = true;
  passkeyButton.title = 'This browser does not support passkeys or security keys.';
}

async function signInWithPasskey(useCachedIds) {
  const address = addressInput.value.trim().toLowerCase();
  if (!addressInput.checkValidity() || !address) {
    addressInput.reportValidity();
    addressInput.focus();
    return;
  }
  passkeyButton.disabled = true;
  anotherPasskeyButton.disabled = true;
  status('Waiting for your passkey or security key…');
  try {
    const optionsJSON = await postJSON('/mail/passkeys/auth/options', { address });
    const ids = useCachedIds ? cachedPasskeyIds(address) : [];
    optionsJSON.allowCredentials = ids.map(id => ({ id, type: 'public-key' }));
    const response = await window.SimpleWebAuthnBrowser.startAuthentication({ optionsJSON });
    await postJSON('/mail/passkeys/auth/verify', { response });
    rememberPasskeyId(address, response.id);
    window.location.assign('/mail');
  } catch (error) {
    const hasCachedIds = useCachedIds && cachedPasskeyIds(address).length > 0;
    if (hasCachedIds && error.name === 'NotAllowedError') {
      anotherPasskeyButton.hidden = false;
      status('That key was unavailable or the request was cancelled. Try another passkey, or sign in with your password once to enable a security key here.', 'error');
    } else status(error.name === 'NotAllowedError' ? 'The passkey request was cancelled or timed out. On a new browser, sign in with your password once to enable a security key here.' : error.message, 'error');
    passkeyButton.disabled = false;
    anotherPasskeyButton.disabled = false;
  }
}

passkeyButton?.addEventListener('click', () => signInWithPasskey(true));
anotherPasskeyButton.addEventListener('click', () => signInWithPasskey(false));
