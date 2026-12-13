import assert from 'node:assert/strict';
import test from 'node:test';
import { createSessionStore } from '../session-store.js';

function harness(origin, options = {}) {
  let next = 0;
  const store = createSessionStore({ origin, randomId: () => String(++next).padStart(43, '0'), ...options });
  const request = cookie => ({ headers: { cookie: cookie || '' } });
  const response = () => ({ headers: {}, setHeader(name, value) { this.headers[name] = value; } });
  const id = res => res.headers['Set-Cookie'].split('=', 2)[1].split(';', 1)[0];
  return { store, request, response, id };
}

test('HTTPS sessions use a host-only cookie and reject duplicate cookie names', () => {
  const { store, request, response, id } = harness('https://mail.example.org');
  const first = response();
  const original = store.get(request(), first);
  const originalId = id(first);
  assert.match(first.headers['Set-Cookie'], /^__Host-kmsmail=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=1800; Secure$/);
  assert.notEqual(store.get(request(`kmsmail=${originalId}`), response()), original);
  assert.equal(store.get(request(`__Host-kmsmail=${originalId}`), response()), original);
  const duplicate = response();
  const other = store.get(request(`__Host-kmsmail=${originalId}; __Host-kmsmail=${originalId}`), duplicate);
  assert.notEqual(other, original);
  assert.notEqual(id(duplicate), originalId);
});

test('rotation invalidates the old ID while retaining mail accounts', () => {
  const { store, request, response, id } = harness('http://localhost:8080');
  const firstReq = request();
  const firstRes = response();
  firstReq.session = store.get(firstReq, firstRes);
  const oldId = id(firstRes);
  assert.match(firstRes.headers['Set-Cookie'], /^kmsmail=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=1800$/);
  const oldCsrf = firstReq.session.csrf;
  firstReq.session.mailAccounts = { 'one@example.org': { password: 'test-only' } };
  firstReq.session.mail = firstReq.session.mailAccounts['one@example.org'];
  store.rotate(firstReq, firstRes);
  const newId = id(firstRes);
  assert.notEqual(newId, oldId);
  assert.deepEqual(store.get(request(`kmsmail=${oldId}`), response(), { passive: true }), {});
  assert.equal(store.get(request(`kmsmail=${newId}`), response(), { passive: true }), firstReq.session);
  assert.equal(firstReq.session.mailAccounts['one@example.org'].password, 'test-only');
  assert.notEqual(firstReq.session.csrf, oldCsrf);
});

test('session capacity evicts anonymous entries but preserves authenticated sessions', () => {
  const { store, request, response, id } = harness('http://localhost:8080', { maxSessions: 2 });
  const authRes = response();
  const auth = store.get(request(), authRes);
  const authId = id(authRes);
  auth.admin = true;
  const anonRes = response();
  store.get(request(), anonRes);
  const anonId = id(anonRes);
  const replacement = response();
  store.get(request(), replacement);
  assert.equal(store.sessions.size, 2);
  assert.equal(store.get(request(`kmsmail=${authId}`), response(), { passive: true }), auth);
  assert.deepEqual(store.get(request(`kmsmail=${anonId}`), response(), { passive: true }), {});
  store.get(request(`kmsmail=${id(replacement)}`), response()).mail = { address: 'two@example.org' };
  assert.equal(store.get(request(), response()), null);
  assert.equal(store.sessions.size, 2);
});

test('logout reclassifies a full store session as evictable', () => {
  const { store, request, response, id } = harness('http://localhost:8080', { maxSessions: 1 });
  const firstReq = request();
  const firstRes = response();
  firstReq.session = store.get(firstReq, firstRes);
  const oldId = id(firstRes);
  firstReq.session.admin = true;
  store.reclassify(firstReq.sessionId);
  assert.equal(store.get(request(), response()), null);
  delete firstReq.session.admin;
  store.reclassify(firstReq.sessionId);
  const newRes = response();
  assert.ok(store.get(request(), newRes));
  assert.equal(store.sessions.size, 1);
  assert.notEqual(id(newRes), oldId);
  assert.deepEqual(store.get(request(`kmsmail=${oldId}`), response(), { passive: true }), {});
});

test('a mailbox has at most 32 live sessions without blocking a different mailbox', () => {
  const { store, request, response } = harness('http://localhost:8080');
  let firstId;
  for (let index = 0; index < 32; index++) {
    const req = request();
    const res = response();
    req.session = store.get(req, res);
    assert.equal(store.canAddMailbox('one@example.org', req.sessionId), true);
    req.session.mailAccounts = { 'one@example.org': { address: 'one@example.org' } };
    req.session.mail = req.session.mailAccounts['one@example.org'];
    store.rotate(req, res);
    firstId ||= req.sessionId;
  }
  const next = request();
  next.session = store.get(next, response());
  assert.equal(store.canAddMailbox('one@example.org', next.sessionId), false);
  assert.equal(store.canAddMailbox('two@example.org', next.sessionId), true);
  assert.equal(store.canAddMailbox('one@example.org', firstId), true);
});

test('mailbox session counts exclude expired sessions and include switched accounts', () => {
  let time = 0;
  const { store, request, response } = harness('http://localhost:8080', { sessionMs: 1000, now: () => time });
  const first = request();
  first.session = store.get(first, response());
  first.session.mailAccounts = { 'one@example.org': { address: 'one@example.org' } };
  first.session.mail = { address: 'two@example.org' };
  store.rotate(first, response());
  const second = request();
  store.get(second, response());
  assert.equal(store.canAddMailbox('one@example.org', second.sessionId, 1), false);
  time = 1001;
  assert.equal(store.canAddMailbox('one@example.org', second.sessionId, 1), true);
});

test('passive reads and expired entries do not allocate sessions', () => {
  let time = 0;
  const { store, request, response, id } = harness('http://localhost:8080', { sessionMs: 1000, now: () => time });
  assert.deepEqual(store.get(request(), response(), { passive: true }), {});
  assert.equal(store.sessions.size, 0);
  const res = response();
  store.get(request(), res);
  time = 1001;
  assert.deepEqual(store.get(request(`kmsmail=${id(res)}`), response(), { passive: true }), {});
  assert.equal(store.sessions.size, 0);
});
