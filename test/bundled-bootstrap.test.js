import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(new URL('../bundled-start.js', import.meta.url)));
async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

test('bundled entrypoint serves local setup and closes it once configured', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kinode-setup-http-'));
  const port = await freePort();
  const unavailableHint = path.join(directory, 'missing-directory', 'launch.json');
  const child = spawn(process.execPath, ['bundled-start.js'], {
    cwd: root,
    env: { ...process.env, MAIL_DATA_DIR: directory, KINODE_MAIL_BUNDLED_HMAIL: '1', KINODE_MAIL_SETUP_PORT: String(port), KINODE_MAIL_LAUNCH_FILE: unavailableHint },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  try {
    const deadline = Date.now() + 5000;
    while (!output.includes('setup listening') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
    assert.match(output, /setup listening/);
    assert.match(output, /Could not update Kinode Mail shortcut target/);
    const base = `http://127.0.0.1:${port}`;
    const health = await fetch(base + '/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, phase: 'setup' });
    const setup = await fetch(base + '/setup');
    assert.equal(setup.status, 200);
    const html = await setup.text();
    assert.match(html, /hMailServer Administrator password/);
    const denied = await fetch(base + '/setup', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'csrf=wrong' });
    assert.equal(denied.status, 403);
    const csrf = html.match(/name="csrf" value="([^"]+)"/)?.[1];
    assert.ok(csrf);
    const invalid = await fetch(base + '/setup', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrf, adminPassword: 'test-only', domain: 'invalid', address: 'a@invalid', mailboxPassword: 'test-only-password' }) });
    assert.equal(invalid.status, 400);
    for (let attempt = 0; attempt < 8; attempt++) {
      const malformed = await fetch(base + '/setup', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrf, adminPassword: 'test-only', domain: 'invalid' }) });
      assert.equal(malformed.status, 400, 'malformed setup input must not lock out the local administrator');
    }
    process.env.MAIL_DATA_DIR = directory;
    const { defaults, initializeBundled } = await import('../config.js');
    await initializeBundled({ ...defaults, imapHost: '127.0.0.1', imapMode: 'plain', imapPort: 143, smtpHost: '127.0.0.1', smtpMode: 'plain', smtpPort: 25 });
    const closed = await fetch(base + '/setup');
    assert.equal(closed.status, 410);
  } finally {
    child.kill();
    await rm(directory, { recursive: true, force: true });
  }
});
