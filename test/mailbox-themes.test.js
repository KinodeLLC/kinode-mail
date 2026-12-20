import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { connectFile, createBridgeToken, finishBridgeJob, makeDigest, nextBridgeJob, normalizeAi, normalizeLinks, parseDigest, readBridgeToken, visibleDigest } from '../mail-ai.js';
import { DEFAULT_TEMPLATE, activeTheme, colorThemes, isTheme, mailboxThemeCss, normalizeAppearance, normalizeTemplate, photoThemes } from '../mail-themes.js';
import { categorize, htmlText, messageDetails, snippetText } from '../message-snippet.js';
import { listInfo } from '../modern-reader.js';

const owner = 'a'.repeat(64);

test('every photo theme ships its pictures and every theme has styles', () => {
  for (const theme of photoThemes) for (const size of ['', '-small']) assert.ok(existsSync(new URL(`../public/themes/${theme.id}${size}.webp`, import.meta.url)), theme.id);
  for (const theme of [...photoThemes, ...colorThemes]) assert.match(mailboxThemeCss(normalizeAppearance({ theme: theme.id })), /--theme-reader:/);
  assert.equal(mailboxThemeCss(normalizeAppearance({})), '');
  assert.equal(activeTheme(normalizeAppearance({ layout: 'modern' })).id, 'light');
});

test('appearance settings ignore unknown themes and missing photos', () => {
  assert.equal(normalizeAppearance({ theme: '"}body{display:none}' }).theme, 'default');
  assert.equal(normalizeAppearance({ theme: 'my-photo' }).theme, 'default');
  assert.equal(normalizeAppearance({ theme: 'my-photo', photo: 5 }).theme, 'my-photo');
  assert.equal(isTheme('my-photo', { photo: 0 }), false);
});

test('template values stay inside their limits', () => {
  const form = normalizeTemplate({ textSize: '99', rowHeight: 'x', font: 'url(x)', accent: '#ABCDEF', customAccent: 'on', snippets: 'on' }, true);
  assert.equal(form.textSize, 18);
  assert.equal(form.rowHeight, DEFAULT_TEMPLATE.rowHeight);
  assert.equal(form.font, 'standard');
  assert.equal(form.accent, '#abcdef');
  assert.deepEqual([form.snippets, form.rail], [true, false]);
  assert.equal(normalizeTemplate({ accent: '#abcdef;}' }).accent, '');
  assert.deepEqual(normalizeTemplate(form), form);
});

test('links only open web addresses', () => {
  assert.deepEqual(normalizeLinks([{ name: 'Home', url: 'example.test' }, { url: 'javascript:alert(1)' }, { url: 'https://user:pass@example.test' }]), [{ name: 'Home', url: 'https://example.test/' }]);
});

test('messages are sorted into categories', () => {
  const list = new Map([['list-unsubscribe', '']]);
  assert.equal(categorize({ from: 'sam@example.test', subject: 'Lunch?' }), '');
  assert.equal(categorize({ from: 'news@shop.example.test', subject: 'Save 20% off', headers: list }), 'promotions');
  assert.equal(categorize({ from: 'noreply@shop.example.test', subject: 'Your order has shipped', headers: list }), 'purchases');
  assert.equal(categorize({ from: 'notifications@example.test', subject: 'Build finished' }), 'updates');
  assert.equal(categorize({ from: 'x@linkedin.com', subject: 'Hello' }), 'social');
});

test('previews read as plain text', () => {
  assert.equal(snippetText(htmlText('<style>p{}</style><p>One&nbsp;&amp; two</p><p>Three <a href="https://example.test">four</a></p>')), 'One & two Three four');
  assert.equal(snippetText('See https://example.test/a?b now'), 'See now');
});

test('message details are read once', async () => {
  let fetches = 0;
  const client = { usable: true, mailbox: { path: 'INBOX', uidValidity: 7n }, fetchAll: async () => { fetches++; return [{ uid: 3, source: Buffer.from('From: a@example.test\r\nSubject: Hi\r\n\r\nHello there'), bodyStructure: {} }]; } };
  assert.equal((await messageDetails(client, 'alex@example.test', [3])).get(3).snippet, 'Hello there');
  await messageDetails(client, 'alex@example.test', [3]);
  assert.equal(fetches, 1);
  await messageDetails(client, 'other@example.test', [3]);
  assert.equal(fetches, 2);
});

test('unsubscribe links must be web or mail addresses', () => {
  const mail = list => ({ headers: new Map([['list', list]]) });
  assert.equal(listInfo(mail({ unsubscribe: { url: 'javascript:alert(1)' } })).href, '');
  assert.equal(listInfo(mail({ unsubscribe: { url: 'https://example.test/u' } })).href, 'https://example.test/u');
  assert.match(listInfo(mail({ unsubscribe: { mail: 'stop@example.test?subject=stop' } })).href, /^\/mail\/compose\?to=stop%40example\.test&subject=stop$/);
});

test('AI answers are checked against the messages that were sent', () => {
  const rows = [{ uid: 9, subject: 'Bill' }];
  const digest = parseDigest('Here you go: {"todos":[{"title":"Pay","detail":"Due","action":"delete","messages":[1,4]},{"title":"Made up","messages":[7]}],"topics":[]}', rows);
  assert.equal(digest.todos.length, 1);
  assert.equal(digest.todos[0].action, 'view');
  assert.deepEqual(digest.todos[0].messages, [{ folder: 'INBOX', uid: 9, subject: 'Bill' }]);
  assert.throws(() => parseDigest('no idea', rows), /could not be read/);
  const [item] = digest.todos;
  assert.equal(visibleDigest({ ...digest, hidden: { [item.id]: 0 } }).todos.length, 0);
  assert.equal(visibleDigest({ ...digest, hidden: { [item.id]: 100 } }, 50).todos.length, 0);
  assert.equal(visibleDigest({ ...digest, hidden: { [item.id]: 100 } }, 150).todos.length, 1);
});

test('the connect file only carries a checked address and code', () => {
  const { token } = createBridgeToken(owner);
  const file = connectFile('https://mail.example.test', token);
  assert.ok(file.includes(`echo {"site":"https://mail.example.test","code":"${token}"}`));
  assert.ok(file.split('\r\n').length > 10);
  assert.throws(() => connectFile('https://mail.example.test&calc', token));
  assert.throws(() => connectFile('https://mail.example.test', token + '&calc'));
});

test('the helper needs its own code and answers its own jobs', async () => {
  const { token, stored } = createBridgeToken(owner);
  assert.equal(readBridgeToken('Bearer ' + token).matches(stored), true);
  assert.equal(readBridgeToken('Bearer ' + createBridgeToken(owner).token).matches(stored), false);
  assert.equal(readBridgeToken('Bearer nope'), null);
  const ai = normalizeAi({ mode: 'plan', provider: 'claude', bridge: stored });
  await assert.rejects(makeDigest({ ai, owner: 'b'.repeat(64), rows: [{ uid: 1 }] }), /not connected/);
  const waiting = nextBridgeJob(owner, 1000);
  const answer = makeDigest({ ai, owner, rows: [{ uid: 1, subject: 'Hi' }] });
  const job = await waiting;
  assert.equal(finishBridgeJob('b'.repeat(64), { id: job.id, text: '{}' }), false);
  assert.equal(finishBridgeJob(owner, { id: job.id, text: '{"todos":[],"topics":[{"title":"Hello","summary":"Hi","messages":[1]}]}' }), true);
  assert.equal((await answer).topics[0].title, 'Hello');
});
