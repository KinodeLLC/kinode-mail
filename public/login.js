const passwordInput = document.querySelector('#mail-password');
const passwordToggle = document.querySelector('[data-toggle-password]');
const passkeyButton = document.querySelector('[data-passkey-login]');
const loginStatus = document.querySelector('[data-login-status]');
const addressInput = document.querySelector('#mail-address');
const csrf = document.querySelector('input[name="csrf"]')?.value || '';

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

passkeyButton?.addEventListener('click', async () => {
  const address = addressInput.value.trim().toLowerCase();
  if (!addressInput.checkValidity() || !address) {
    addressInput.reportValidity();
    addressInput.focus();
    return;
  }
  passkeyButton.disabled = true;
  status('Waiting for your passkey or security key…');
  try {
    const optionsJSON = await postJSON('/mail/passkeys/auth/options', { address });
    const response = await window.SimpleWebAuthnBrowser.startAuthentication({ optionsJSON });
    await postJSON('/mail/passkeys/auth/verify', { response });
    window.location.assign('/mail');
  } catch (error) {
    status(error.name === 'NotAllowedError' ? 'The passkey request was cancelled or timed out.' : error.message, 'error');
    passkeyButton.disabled = false;
  }
});
