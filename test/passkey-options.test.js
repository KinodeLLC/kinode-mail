import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(new URL('../server.js', import.meta.url)));

async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function saveFixture(directory, address, record) {
  const dir = path.join(directory, 'passkeys');
  await mkdir(dir, { recursive: true });
  const name = createHash('sha256').update(address).digest('hex') + '.json';
  await writeFile(path.join(dir, name), JSON.stringify(record));
}

test('passkey options do not reveal mailbox enrollment or credential IDs', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kinode-passkey-options-'));
  const port = await freePort();
  process.env.MAIL_DATA_DIR = directory;
  const { defaults, initialize } = await import('../config.js');
  await initialize({ ...defaults, bind: '127.0.0.1', port, origin: `http://127.0.0.1:${port}`,
    imapHost: 'imap.example.org', smtpHost: 'smtp.example.org' }, 'admin', 'test-only-example-password');
  await saveFixture(directory, 'ready@example.org', {
    credentials: [{ id: 'cmVhZHk', rpID: '127.0.0.1', transports: ['usb'] }], secret: 'fixture-secret'
  });
  await saveFixture(directory, 'unready@example.org', {
    credentials: [{ id: 'dW5yZWFkeQ', rpID: '127.0.0.1', transports: ['internal'] }], secret: null
  });
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root, env: { ...process.env, MAIL_DATA_DIR: directory },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  try {
    const deadline = Date.now() + 5000;
    while (!output.includes('Webmail listening') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
    assert.match(output, /Webmail listening/);
    const base = `http://127.0.0.1:${port}`;
    const login = await fetch(base + '/mail/login');
    const cookie = login.headers.get('set-cookie')?.split(';', 1)[0];
    const csrf = (await login.text()).match(/name="csrf" value="([^"]+)"/)?.[1];
    assert.ok(cookie && csrf);
    const optionsFor = async address => {
      const response = await fetch(base + '/mail/passkeys/auth/options', {
        method: 'POST', headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ address, csrf })
      });
      assert.equal(response.status, 200);
      return response.json();
    };
    const unknown = await optionsFor('unknown@example.org');
    const ready = await optionsFor('ready@example.org');
    const unready = await optionsFor('unready@example.org');
    assert.deepEqual(unknown.allowCredentials, []);
    assert.deepEqual({ ...ready, challenge: '' }, { ...unknown, challenge: '' });
    assert.deepEqual({ ...unready, challenge: '' }, { ...unknown, challenge: '' });
    assert.notEqual(unknown.challenge, ready.challenge);
    for (let attempt = 0; attempt < 121; attempt++) await optionsFor('unknown@example.org');
    const passwordAttempt = await fetch(base + '/mail/login', {
      method: 'POST', redirect: 'manual',
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ address: 'unknown@example.org', password: '', csrf })
    });
    assert.equal(passwordAttempt.status, 401);
    const { loadPasskeyRecord, removePasskeyRecord, savePasskeyRecord, withPasskeyRecordLock } = await import('../passkeys.js');
    await saveFixture(directory, 'race@example.org', { credentials: [{ id: 'cmFjZQ', counter: 0 }], secret: 'fixture-secret' });
    let resumeVerification;
    let recordLoaded;
    const verificationPaused = new Promise(resolve => { recordLoaded = resolve; });
    const resume = new Promise(resolve => { resumeVerification = resolve; });
    const verification = withPasskeyRecordLock('race@example.org', async () => {
      const record = await loadPasskeyRecord('race@example.org');
      recordLoaded();
      await resume;
      record.credentials[0].counter = 1;
      await savePasskeyRecord('race@example.org', record);
    });
    await verificationPaused;
    const revocation = withPasskeyRecordLock('race@example.org', () => removePasskeyRecord('race@example.org'));
    resumeVerification();
    await Promise.all([verification, revocation]);
    assert.deepEqual((await loadPasskeyRecord('race@example.org')).credentials, []);
  } finally {
    child.kill();
    await rm(directory, { recursive: true, force: true });
  }
});
