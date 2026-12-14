import assert from 'node:assert/strict';
import test from 'node:test';
import { createImapAdmission, createUnreadPoller, ImapBusyError } from '../imap-work.js';

function held() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}

test('IMAP admission is reserved before work and releases on failure', async () => {
  const admission = createImapAdmission({ maxActive: 2, maxPerMailbox: 1 });
  const first = held(), second = held();
  const a = admission.run('a@example.test', () => first.promise);
  let constructed = false;
  await assert.rejects(admission.run('A@example.test', async () => { constructed = true; return 1; }), ImapBusyError);
  assert.equal(constructed, false);
  const b = admission.run('b@example.test', () => second.promise);
  await assert.rejects(admission.run('c@example.test', async () => 1), ImapBusyError);
  first.release(1);
  assert.equal(await a, 1);
  assert.equal(await admission.run('a@example.test', async () => 3), 3);
  second.release(2);
  assert.equal(await b, 2);
  await assert.rejects(admission.run('a@example.test', async () => { throw new Error('connection failed'); }), /connection failed/);
  assert.equal(await admission.run('a@example.test', async () => 4), 4);
});

test('per-mailbox admission stays accurate when jobs finish out of order', async () => {
  const admission = createImapAdmission({ maxActive: 3, maxPerMailbox: 2 });
  const first = held(), second = held(), third = held();
  const a = admission.run('a@example.test', () => first.promise);
  const b = admission.run('a@example.test', () => second.promise);
  await assert.rejects(admission.run('a@example.test', async () => 0), ImapBusyError);
  first.release(1);
  assert.equal(await a, 1);
  const c = admission.run('a@example.test', () => third.promise);
  await assert.rejects(admission.run('a@example.test', async () => 0), ImapBusyError);
  second.release(2);
  third.release(3);
  assert.equal(await b, 2);
  assert.equal(await c, 3);
});

test('unread polling coalesces per session, caches briefly, and caps active jobs', async () => {
  let now = 100;
  const poller = createUnreadPoller({ maxActive: 1, ttlMs: 15000, now: () => now });
  const session = {}, other = {}, pending = held();
  let calls = 0;
  const load = () => { calls++; return pending.promise; };
  const a = poller.read(session, 'a', load);
  const b = poller.read(session, 'a', load);
  assert.equal(a, b);
  await assert.rejects(poller.read(other, 'b', async () => 1), ImapBusyError);
  pending.release({ a: 1 });
  assert.deepEqual(await a, { a: 1 });
  assert.equal(calls, 1);
  assert.deepEqual(await poller.read(session, 'a', async () => { throw new Error('should be cached'); }), { a: 1 });
  now += 15001;
  assert.deepEqual(await poller.read(session, 'a', async () => ({ a: 2 })), { a: 2 });
  assert.deepEqual(await poller.read(session, 'b', async () => ({ b: 3 })), { b: 3 });
});
