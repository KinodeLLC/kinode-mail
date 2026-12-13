import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthLimiter } from '../auth-limiter.js';

test('authentication work is reserved before async checks across IPs and principals', () => {
  const limiter = createAuthLimiter({ maxTotalInFlight: 2, maxSubjectInFlight: 2 });
  const first = limiter.enter('192.0.2.1', 'mail', 'one@example.org');
  assert.equal(first.allowed, true);
  assert.deepEqual(limiter.enter('192.0.2.1', 'mail', 'one@example.org'), { allowed: false, reason: 'busy' });
  const second = limiter.enter('192.0.2.2', 'mail', 'one@example.org');
  assert.equal(second.allowed, true);
  assert.deepEqual(limiter.enter('192.0.2.3', 'mail', 'one@example.org'), { allowed: false, reason: 'busy' });
  assert.deepEqual(limiter.enter('192.0.2.3', 'admin', 'administrator'), { allowed: false, reason: 'busy' });
  limiter.release(first);
  limiter.release(first);
  const other = limiter.enter('192.0.2.3', 'admin', 'administrator');
  assert.equal(other.allowed, true);
  limiter.release(other);
  limiter.release(second);
});

test('a mailbox success cannot clear guesses against another mailbox or admin', () => {
  const limiter = createAuthLimiter();
  for (let attempt = 0; attempt < 8; attempt++) {
    const token = limiter.enter('192.0.2.1', 'mail', 'victim@example.org');
    assert.equal(token.allowed, true);
    limiter.fail(token);
    limiter.release(token);
  }
  assert.deepEqual(limiter.enter('192.0.2.1', 'mail', 'victim@example.org'), { allowed: false, reason: 'limit' });
  const ownMailbox = limiter.enter('192.0.2.1', 'mail', 'own@example.org');
  assert.equal(ownMailbox.allowed, true);
  limiter.succeed(ownMailbox);
  limiter.release(ownMailbox);
  const admin = limiter.enter('192.0.2.1', 'admin', 'administrator');
  assert.equal(admin.allowed, true);
  limiter.succeed(admin);
  limiter.release(admin);
  assert.deepEqual(limiter.enter('192.0.2.1', 'mail', 'victim@example.org'), { allowed: false, reason: 'limit' });
  const differentIp = limiter.enter('192.0.2.2', 'mail', 'victim@example.org');
  assert.equal(differentIp.allowed, true);
  limiter.release(differentIp);
});

test('global IP attempt ceiling survives successes and principal changes', () => {
  let time = 0;
  const limiter = createAuthLimiter({ maxIpAttempts: 3, windowMs: 1000, now: () => time });
  for (let attempt = 0; attempt < 3; attempt++) {
    const token = limiter.enter('192.0.2.1', 'mail', `name${attempt}@example.org`);
    assert.equal(token.allowed, true);
    limiter.succeed(token);
    limiter.release(token);
  }
  assert.deepEqual(limiter.enter('192.0.2.1', 'admin', 'administrator'), { allowed: false, reason: 'limit' });
  assert.equal(limiter.enter('192.0.2.2', 'admin', 'administrator').allowed, true);
  time = 1001;
  assert.equal(limiter.enter('192.0.2.1', 'admin', 'administrator').allowed, true);
});
