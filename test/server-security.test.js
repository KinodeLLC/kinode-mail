import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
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

test('health stays stateless and admin login replaces its anonymous session', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kinode-security-http-'));
  const port = await freePort();
  process.env.MAIL_DATA_DIR = directory;
  const { defaults, initialize } = await import('../config.js');
  await initialize({ ...defaults, bind: '127.0.0.1', port, origin: `http://localhost:${port}`,
    imapHost: 'imap.example.org', smtpHost: 'smtp.example.org' }, 'admin', 'test-only-example-password');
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
    const health = await fetch(base + '/health');
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('set-cookie'), null);
    const login = await fetch(base + '/admin/login');
    const oldCookie = login.headers.get('set-cookie')?.split(';', 1)[0];
    const csrf = (await login.text()).match(/name="csrf" value="([^"]+)"/)?.[1];
    assert.ok(oldCookie && csrf);
    const success = await fetch(base + '/admin/login', {
      method: 'POST', redirect: 'manual',
      headers: { cookie: oldCookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'admin', password: 'test-only-example-password', csrf })
    });
    assert.equal(success.status, 302);
    assert.match(success.headers.getSetCookie().find(value => value.startsWith('kmsknown=')) || '', /^kmsknown=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=/);
    const newCookie = success.headers.get('set-cookie')?.split(';', 1)[0];
    assert.ok(newCookie && newCookie !== oldCookie);
    const oldSession = await fetch(base + '/admin', { headers: { cookie: oldCookie }, redirect: 'manual' });
    assert.equal(oldSession.status, 302);
    assert.equal(oldSession.headers.get('location'), '/admin/login');
    const newSession = await fetch(base + '/admin', { headers: { cookie: newCookie } });
    assert.equal(newSession.status, 200);
    assert.match(await newSession.text(), /Webmail administration/);
  } finally {
    child.kill();
    await rm(directory, { recursive: true, force: true });
  }
});
