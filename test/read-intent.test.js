import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const script = await readFile(new URL('../public/mail-list.js', import.meta.url), 'utf8');

function page(url, storage, markRead = null) {
  const listeners = new Map(), requests = [];
  const document = {
    body: { dataset: { mailbox: 'a@example.test' } },
    querySelector(selector) { return selector === '[data-mark-read]' ? markRead : null; },
    addEventListener(name, listener) { listeners.set(name, listener); }
  };
  const localStorage = {
    getItem(key) { return storage.get(key) ?? null; },
    setItem(key, value) { storage.set(key, value); },
    removeItem(key) { storage.delete(key); }
  };
  runInNewContext(script, {
    document, location: new URL(url), URL, JSON, Date,
    localStorage, crypto: { randomUUID: () => 'test-nonce' },
    history: { replaceState() {} },
    fetch(path, options) { requests.push({ path, options }); return Promise.resolve({ ok: true }); }
  });
  return { listeners, requests };
}

function click(pageState, link, type = 'click', trusted = true) {
  pageState.listeners.get(type)({ isTrusted: trusted, defaultPrevented: false, button: type === 'auxclick' ? 1 : 0, key: 'Enter', target: { closest: () => link } });
}

test('direct or forged message navigation cannot mark mail read', () => {
  const storage = new Map();
  const marker = { dataset: { mailbox: 'a@example.test', folder: 'INBOX', uid: '7', csrf: 'secret' } };
  assert.equal(page('https://mail.example.test/mail/message?folder=INBOX&uid=7', storage, marker).requests.length, 0);
  assert.equal(page('https://mail.example.test/mail/message?folder=INBOX&uid=7&readIntent=forged', storage, marker).requests.length, 0);
});

test('trusted UI navigation creates one exact read intent and sends a CSRF POST', async () => {
  const storage = new Map();
  const listing = page('https://mail.example.test/mail', storage);
  const link = { href: 'https://mail.example.test/mail/message?folder=INBOX&uid=7' };
  click(listing, link, 'click', false);
  assert.equal(storage.size, 0);
  click(listing, link);
  assert.match(link.href, /readIntent=test-nonce/);
  const marker = { dataset: { mailbox: 'a@example.test', folder: 'INBOX', uid: '7', csrf: 'secret' } };
  const opened = page(link.href, storage, marker);
  assert.equal(opened.requests.length, 1);
  assert.equal(opened.requests[0].path, '/mail/mark-read');
  assert.equal(opened.requests[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(opened.requests[0].options.body), { mailbox: 'a@example.test', folder: 'INBOX', uid: '7', csrf: 'secret' });
  assert.equal(storage.size, 0);
  assert.equal(page(link.href, storage, marker).requests.length, 0);
});

test('keyboard and middle-click navigation arm an intent', () => {
  for (const type of ['keydown', 'auxclick']) {
    const storage = new Map();
    const listing = page('https://mail.example.test/mail', storage);
    const link = { href: 'https://mail.example.test/mail/message?folder=INBOX&uid=8' };
    click(listing, link, type);
    const marker = { dataset: { mailbox: 'a@example.test', folder: 'INBOX', uid: '8', csrf: 'secret' } };
    assert.equal(page(link.href, storage, marker).requests.length, 1);
  }
});
