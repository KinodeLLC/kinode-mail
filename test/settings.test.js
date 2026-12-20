import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { blockFilter, normalizeFilter, normalizeForward, normalizePreferences, normalizeVacation, pageWindow } from '../mailbox-options.js';
import { renderSettingsPage, settingsTab } from '../settings-page.js';

const address = 'alex@example.test', password = 'Test-mailbox-password-1';
const view = { csrf: '', settings: { signature: '', ...normalizePreferences({}) }, mailbox: address, siteName: 'Example Mail', folders: [], folderName: name => name };

test('server options only appear with the bundled mail server', () => {
  assert.equal(settingsTab('filters', false), 'general');
  assert.equal(settingsTab('filters', true), 'filters');
  const endpoints = [{ use: 'IMAP', host: 'imap.example.test', port: 993, security: 'SSL/TLS' }];
  const apps = renderSettingsPage({ ...view, tab: 'forwarding', serverOptions: false, endpoints });
  assert.match(apps, /imap\.example\.test/);
  assert.doesNotMatch(apps, /settings\/forwarding|tab=filters|tab=autoreply/);
  assert.doesNotMatch(renderSettingsPage({ ...view, tab: 'security', serverOptions: false }), /settings\/password/);
  assert.match(renderSettingsPage({ ...view, tab: 'security', serverOptions: true }), /settings\/password/);
});

test('mailbox options reject unsafe forwarding, filters, and replies', () => {
  assert.throws(() => normalizeForward({ enabled: 'on', address }, address), /itself/);
  assert.throws(() => normalizeFilter({ action: 'delete' }, address), /at least one condition/);
  assert.throws(() => normalizeVacation({ on: 'on' }), /Write the automatic reply/);
  assert.throws(() => blockFilter(address, address), /your own address/);
});

test('message pages cover every message once', () => {
  const pages = [1, 2, 3].flatMap(page => pageWindow(60, 25, page).sequences);
  assert.deepEqual([...pages].sort((a, b) => a - b), Array.from({ length: 60 }, (_, index) => index + 1));
  assert.deepEqual(pageWindow(0, 25, 4).sequences, []);
});

// Enough IMAP for a mailbox with 60 plain messages in INBOX.
function fakeImap() {
  return createServer(socket => {
    let buffer = '';
    const send = text => socket.write(text + '\r\n');
    const row = n => `* ${n} FETCH (UID ${n} FLAGS (\\Seen) INTERNALDATE "01-Jan-2026 10:00:00 +0000" RFC822.SIZE 200)`;
    socket.on('error', () => {});
    send('* OK [CAPABILITY IMAP4rev1] ready');
    socket.on('data', data => {
      buffer += data;
      for (let end; (end = buffer.indexOf('\r\n')) >= 0;) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        const [tag, verb = '', ...rest] = line.split(' ');
        const command = verb.toUpperCase() === 'UID' ? rest.shift().toUpperCase() : verb.toUpperCase();
        if (command === 'CAPABILITY') send('* CAPABILITY IMAP4rev1');
        if (command === 'LOGIN' && !line.includes(password)) { send(`${tag} NO login failed`); continue; }
        if (command === 'LIST') send('* LIST (\\HasNoChildren) "/" "INBOX"');
        if (command === 'STATUS') send('* STATUS "INBOX" (MESSAGES 60 UNSEEN 0 UIDNEXT 61 UIDVALIDITY 1)');
        if (command === 'SELECT' || command === 'EXAMINE') ['* 60 EXISTS', '* 0 RECENT', '* FLAGS (\\Seen \\Flagged)', '* OK [UIDVALIDITY 1] ok', '* OK [UIDNEXT 61] ok'].forEach(send);
        if (command === 'FETCH') for (const part of rest[0].split(',')) {
          const [from, to = from] = part.split(':').map(value => value === '*' ? 60 : Number(value));
          for (let n = from; n <= to; n++) send(row(n));
        }
        if (command === 'SEARCH') send('* SEARCH');
        if (command === 'LOGOUT') send('* BYE bye');
        send(`${tag} OK done`);
      }
    });
  });
}

test('a signed-in mailbox can page through mail and save settings', async context => {
  const root = path.dirname(fileURLToPath(new URL('../server.js', import.meta.url)));
  const dataDir = await mkdtemp(path.join(tmpdir(), 'kinode-mail-settings-'));
  const imap = fakeImap().listen(0, '127.0.0.1');
  await once(imap, 'listening');
  const spare = createServer().listen(0, '127.0.0.1');
  await once(spare, 'listening');
  const port = spare.address().port;
  await new Promise(resolve => spare.close(resolve));
  const env = { ...process.env, MAIL_DATA_DIR: dataDir, KINODE_MAIL_BUNDLED_HMAIL: '1' };
  const origin = `http://127.0.0.1:${port}`;
  const setup = spawn(process.execPath, ['--input-type=module', '-e', `import { defaults, initializeBundled } from './config.js'; await initializeBundled({ ...defaults, port: ${port}, origin: '${origin}', imapHost: '127.0.0.1', imapPort: ${imap.address().port}, imapMode: 'plain', smtpHost: '127.0.0.1', smtpPort: 25, smtpMode: 'plain' });`], { cwd: root, env, stdio: 'inherit' });
  assert.equal((await once(setup, 'exit'))[0], 0);
  const server = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] });
  context.after(async () => { server.kill(); await once(server, 'exit'); imap.close(); await rm(dataDir, { recursive: true, force: true }); });
  await once(server.stdout, 'data');

  let cookie = '';
  async function request(url, form) {
    const response = await fetch(origin + url, { redirect: 'manual', method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { cookie } });
    cookie = response.headers.get('set-cookie')?.split(';')[0] || cookie;
    return { status: response.status, location: response.headers.get('location') || '', mailbox: response.headers.get('x-kinode-mailbox'), text: await response.text() };
  }
  const csrf = text => text.match(/name="csrf" value="([^"]+)"/)[1];
  const login = await request('/mail/login');
  assert.equal((await request('/mail/login', { csrf: csrf(login.text), address, password })).location, '/mail');

  const settings = await request('/mail/settings');
  assert.equal(settings.status, 200);
  assert.match(settings.text, /Messages per page/);
  const token = csrf(settings.text);
  assert.match((await request('/mail/settings/general', { csrf: token, pageSize: '25', replyDefault: 'replyall', images: 'ask' })).location, /Settings%20saved/);
  assert.match((await request('/mail/settings/signature', { csrf: token, signature: 'Alex' })).location, /Signature%20saved/);
  const general = (await request('/mail/settings')).text;
  assert.match(general, /value="25" selected/);
  assert.match(general, />Alex<\/textarea>/);
  for (const tab of ['display', 'offline', 'security']) assert.match((await request('/mail/settings?tab=' + tab)).text, new RegExp(`data-settings-tab="${tab}"`));

  const first = await request('/mail');
  assert.equal(first.mailbox, encodeURIComponent(address));
  assert.match(first.text, /Page 1 of 3/);
  assert.match(first.text, /uid=60"/);
  assert.doesNotMatch(first.text, /uid=35"/);
  const last = await request('/mail?page=3');
  assert.match(last.text, /uid=1&(?:amp;)?page=3"/);
  assert.equal(JSON.parse((await request('/mail/session')).text).mailbox, address);
  assert.equal((await request('/mail/compose')).status, 200);
  assert.equal((await request('/sw.js')).status, 200);
});
