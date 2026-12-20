import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseSearch, searchBack, searchWords } from '../mail-search.js';
import { searchableImap, testMessage } from './helpers/searchable-imap.js';

const password = 'Test-mailbox-password-1', address = 'alex@example.test';

test('search fields are limited to known values', () => {
  assert.equal(parseSearch({ q: '  ', sizeop: 'larger', folder: 'INBOX' }), null);
  assert.deepEqual(parseSearch({ size: '5', unit: 'TB', sizeop: 'x', date: '2026-02-31' }), { size: 5, unit: 'MB', sizeop: 'larger' });
  assert.deepEqual(searchWords('one "two three" four'), ['one', 'two three', 'four']);
  assert.equal(searchBack('https://example.test'), '');
  assert.match(searchBack('folder=INBOX&search=1&from=sam&page=2'), /^\/mail\?folder=INBOX&search=1&from=sam&page=2$/);
});

test('the search form finds mail across folders', async context => {
  const folders = {
    INBOX: [testMessage(1, { subject: 'Old bill', from: 'Power <bills@power.example.test>', day: '2025-06-01' }), testMessage(2, { subject: 'New bill', from: 'Power <bills@power.example.test>', text: 'overdue notice', day: '2026-01-10', seen: false }), testMessage(3, { subject: 'Photos', file: 'lake.jpg', day: '2026-01-12' }), testMessage(4, { subject: 'Big one', text: 'x'.repeat(5000), day: '2026-01-13' })],
    Archive: [testMessage(2, { subject: 'Filed bill', text: 'overdue', day: '2026-01-11' })],
    Junk: [testMessage(9, { subject: 'Junk bill', day: '2026-01-11' })], Trash: [], Sent: [], Drafts: []
  };
  const root = path.dirname(fileURLToPath(new URL('../server.js', import.meta.url)));
  const dataDir = await mkdtemp(path.join(tmpdir(), 'kinode-mail-search-'));
  const imap = searchableImap({ password, folders }).listen(0, '127.0.0.1');
  await once(imap, 'listening');
  const spare = createServer().listen(0, '127.0.0.1');
  await once(spare, 'listening');
  const port = spare.address().port;
  await new Promise(resolve => spare.close(resolve));
  const env = { ...process.env, MAIL_DATA_DIR: dataDir, KINODE_MAIL_BUNDLED_HMAIL: '1' }, origin = `http://127.0.0.1:${port}`;
  const setup = spawn(process.execPath, ['--input-type=module', '-e', `import { defaults, initializeBundled } from './config.js'; await initializeBundled({ ...defaults, port: ${port}, origin: '${origin}', imapHost: '127.0.0.1', imapPort: ${imap.address().port}, imapMode: 'plain', smtpHost: '127.0.0.1', smtpPort: 25, smtpMode: 'plain' });`], { cwd: root, env, stdio: 'inherit' });
  assert.equal((await once(setup, 'exit'))[0], 0);
  const server = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] });
  context.after(async () => { server.kill(); await once(server, 'exit'); imap.close(); await rm(dataDir, { recursive: true, force: true }); });
  await once(server.stdout, 'data');
  let cookie = '';
  const request = async (url, form) => {
    const response = await fetch(origin + url, { redirect: 'manual', method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form), headers: { cookie } });
    cookie = response.headers.get('set-cookie')?.split(';')[0] || cookie;
    return { status: response.status, text: await response.text() };
  };
  const csrf = text => text.match(/name="csrf" value="([^"]+)"/)[1];
  await request('/mail/login', { csrf: csrf((await request('/mail/login')).text), address, password });
  await request('/mail/settings/layout', { csrf: csrf((await request('/mail/settings')).text), layout: 'modern' });
  const subjects = async query => [...(await request('/mail?search=1&' + query)).text.matchAll(/<span class="message-subject">([^<]+)/g)].map(match => match[1]).sort();

  assert.deepEqual(await subjects('folder=All+Mail&q=bill'), ['Filed bill', 'New bill', 'Old bill']);
  assert.deepEqual(await subjects('folder=Everywhere&q=bill'), ['Filed bill', 'Junk bill', 'New bill', 'Old bill']);
  assert.deepEqual(await subjects('folder=INBOX&subject=bill&from=power'), ['New bill', 'Old bill']);
  assert.deepEqual(await subjects('folder=All+Mail&subject=bill&has=overdue'), ['Filed bill', 'New bill']);
  assert.deepEqual(await subjects('folder=All+Mail&subject=bill&not=overdue'), ['Old bill']);
  assert.deepEqual(await subjects('folder=All+Mail&attach=on'), ['Photos']);
  assert.deepEqual(await subjects('folder=All+Mail&size=4&unit=KB&sizeop=larger'), ['Big one']);
  assert.deepEqual(await subjects('folder=All+Mail&date=2026-01-10&within=1d'), ['Filed bill', 'New bill']);
  assert.deepEqual(await subjects('folder=All+Mail&q=nothinghere'), []);

  const results = (await request('/mail?search=1&folder=INBOX&subject=new')).text;
  const href = results.match(/class="message-row[^"]*" href="([^"]+)"/)[1].replace(/&amp;/g, '&');
  const opened = await request(href);
  assert.equal(opened.status, 200);
  assert.match(opened.text, /href="\/mail\?folder=INBOX&amp;search=1&amp;subject=new" title="Back"/);
});
