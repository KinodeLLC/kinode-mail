import assert from 'node:assert/strict';
import test from 'node:test';
import { createTrustedBrowserStore } from '../trusted-browser.js';

test('only a successful issuance binds a secure host cookie to its principal', () => {
  let time = 0;
  const id = 'a'.repeat(43);
  const store = createTrustedBrowserStore({ secure: () => true, ttlMs: 1000,
    now: () => time, randomId: () => id });
  const response = { cookies: [], append(name, value) { assert.equal(name, 'Set-Cookie'); this.cookies.push(value); } };
  const newBrowser = { headers: { cookie: '' } };
  assert.equal(store.claim(newBrowser, 'admin', 'administrator'), undefined);
  assert.equal(store.issue(newBrowser, response, 'admin', 'administrator'), true);
  assert.match(response.cookies[0], /^__Host-kmsknown=a{43}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=1; Secure$/);
  const knownBrowser = { headers: { cookie: `__Host-kmsknown=${id}` } };
  assert.equal(store.claim(knownBrowser, 'admin', 'administrator'), id);
  assert.equal(store.claim(knownBrowser, 'mail', 'administrator'), undefined);
  assert.equal(store.claim(knownBrowser, 'admin', 'other'), undefined);
  assert.equal(store.claim({ headers: { cookie: `__Host-kmsknown=${id}; __Host-kmsknown=${id}` } }, 'admin', 'administrator'), undefined);
  time = 1001;
  assert.equal(store.claim(knownBrowser, 'admin', 'administrator'), undefined);
});

test('mailbox reset revokes only its binding in a known browser', () => {
  const ids = ['a'.repeat(43), 'b'.repeat(43)];
  const store = createTrustedBrowserStore({ secure: () => true, randomId: () => ids.shift() });
  const response = { cookies: [], append(_name, value) { this.cookies.push(value); } };
  store.issue({ headers: { cookie: '' } }, response, 'mail', 'first@example.org', ['passkey-auth']);
  const browser = { headers: { cookie: '__Host-kmsknown=' + 'a'.repeat(43) } };
  assert.equal(store.claim(browser, 'passkey-auth', 'first@example.org'), 'a'.repeat(43));
  store.issue(browser, response, 'mail', 'second@example.org');
  store.revoke('mail', 'first@example.org');
  store.revoke('passkey-auth', 'first@example.org');
  assert.equal(store.claim(browser, 'mail', 'first@example.org'), undefined);
  assert.equal(store.claim(browser, 'passkey-auth', 'first@example.org'), undefined);
  assert.equal(store.claim(browser, 'mail', 'second@example.org'), 'a'.repeat(43));
});

test('known browser records are capped and expire', () => {
  let time = 0;
  const ids = ['a'.repeat(43), 'b'.repeat(43)];
  const store = createTrustedBrowserStore({ secure: () => true, maxBrowsers: 1, ttlMs: 1000,
    now: () => time, randomId: () => ids.shift() });
  const response = { append() {} };
  const browser = { headers: { cookie: '' } };
  assert.equal(store.issue(browser, response, 'mail', 'first@example.org'), true);
  assert.equal(store.issue(browser, response, 'mail', 'second@example.org'), false);
  time = 1001;
  assert.equal(store.issue(browser, response, 'mail', 'second@example.org'), true);
});
