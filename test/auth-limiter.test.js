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
  assert.deepEqual(differentIp, { allowed: false, reason: 'busy' });
});

test('distributed failures throttle one mailbox briefly across IPs', () => {
  let time = 0;
  const limiter = createAuthLimiter({ maxSubjectFailures: 2, subjectRefillMs: 1000, now: () => time });
  for (const ip of ['192.0.2.1', '192.0.2.2']) {
    const token = limiter.enter(ip, 'mail', 'victim@example.org');
    assert.equal(token.allowed, true);
    limiter.fail(token);
    limiter.release(token);
  }
  assert.deepEqual(limiter.enter('192.0.2.3', 'mail', 'victim@example.org'), { allowed: false, reason: 'busy' });
  time = 1000;
  const retry = limiter.enter('192.0.2.3', 'mail', 'victim@example.org');
  assert.equal(retry.allowed, true);
  limiter.fail(retry);
  limiter.release(retry);
  assert.deepEqual(limiter.enter('192.0.2.4', 'mail', 'victim@example.org'), { allowed: false, reason: 'busy' });
});

test('requests without an authentication failure do not spend subject tokens', () => {
  const limiter = createAuthLimiter({ maxSubjectFailures: 1 });
  const options = limiter.enter('192.0.2.1', 'passkey-auth', 'victim@example.org');
  assert.equal(options.allowed, true);
  limiter.release(options);
  const verify = limiter.enter('192.0.2.2', 'passkey-auth', 'victim@example.org');
  assert.equal(verify.allowed, true);
  limiter.release(verify);
});

test('success resets only its own realm and principal throttle', () => {
  let time = 0;
  const limiter = createAuthLimiter({ maxSubjectFailures: 2, subjectRefillMs: 1000, now: () => time });
  for (const subject of [['mail', 'victim@example.org'], ['mail', 'other@example.org'], ['admin', 'victim@example.org']]) {
    if (subject[0] !== 'mail' || subject[1] !== 'victim@example.org') time = 900;
    for (const ip of ['192.0.2.1', '192.0.2.2']) {
      const token = limiter.enter(ip, ...subject);
      assert.equal(token.allowed, true);
      limiter.fail(token);
      limiter.release(token);
    }
  }
  time = 1000;
  const valid = limiter.enter('192.0.2.3', 'mail', 'victim@example.org');
  assert.equal(valid.allowed, true);
  limiter.succeed(valid);
  limiter.release(valid);
  const next = limiter.enter('192.0.2.4', 'mail', 'victim@example.org');
  assert.equal(next.allowed, true);
  limiter.release(next);
  assert.deepEqual(limiter.enter('192.0.2.4', 'mail', 'other@example.org'), { allowed: false, reason: 'busy' });
  assert.deepEqual(limiter.enter('192.0.2.4', 'admin', 'victim@example.org'), { allowed: false, reason: 'busy' });
});

test('known browser can verify while distributed guesses remain throttled', () => {
  const limiter = createAuthLimiter({ maxSubjectFailures: 2, maxTrustedFailures: 2,
    maxSubjectInFlight: 1, maxTotalInFlight: 1, maxTrustedTotalInFlight: 1 });
  for (const ip of ['192.0.2.1', '192.0.2.2']) {
    const guess = limiter.enter(ip, 'mail', 'victim@example.org');
    assert.equal(guess.allowed, true);
    limiter.fail(guess);
    limiter.release(guess);
  }
  const unknown = () => limiter.enter('192.0.2.3', 'mail', 'victim@example.org');
  assert.deepEqual(unknown(), { allowed: false, reason: 'busy' });
  const trusted = limiter.enter('192.0.2.4', 'mail', 'victim@example.org', { trustedKey: 'known-browser' });
  assert.equal(trusted.allowed, true);
  limiter.succeed(trusted);
  limiter.release(trusted);
  assert.deepEqual(unknown(), { allowed: false, reason: 'busy' });
});

test('trusted recovery has its own small failure budget and reserved in-flight slot', () => {
  const limiter = createAuthLimiter({ maxSubjectFailures: 1, maxTrustedFailures: 2,
    maxSubjectInFlight: 1, maxTotalInFlight: 1, maxTrustedTotalInFlight: 1 });
  const unknown = limiter.enter('192.0.2.1', 'admin', 'administrator');
  assert.equal(unknown.allowed, true);
  const known = limiter.enter('192.0.2.2', 'admin', 'administrator', { trustedKey: 'known-browser' });
  assert.equal(known.allowed, true);
  assert.deepEqual(limiter.enter('192.0.2.3', 'admin', 'administrator', { trustedKey: 'other-browser' }), { allowed: false, reason: 'busy' });
  limiter.fail(unknown);
  limiter.release(unknown);
  limiter.fail(known);
  limiter.release(known);
  const second = limiter.enter('192.0.2.2', 'admin', 'administrator', { trustedKey: 'known-browser' });
  assert.equal(second.allowed, true);
  limiter.fail(second);
  limiter.release(second);
  assert.deepEqual(limiter.enter('192.0.2.2', 'admin', 'administrator', { trustedKey: 'known-browser' }), { allowed: false, reason: 'busy' });
});

test('ordinary success reopens an exhausted trusted lane without freeing unknown guesses', () => {
  const limiter = createAuthLimiter({ maxSubjectFailures: 2, maxTrustedFailures: 3 });
  const known = () => limiter.enter('192.0.2.10', 'mail', 'victim@example.org', { trustedKey: 'known-browser' });
  for (let attempt = 0; attempt < 3; attempt++) {
    const wrong = known();
    assert.equal(wrong.allowed, true);
    assert.equal(wrong.usedTrusted, true);
    limiter.fail(wrong);
    limiter.release(wrong);
  }
  const correct = known();
  assert.equal(correct.allowed, true);
  assert.equal(correct.usedTrusted, false);
  limiter.succeed(correct);
  limiter.release(correct);
  for (const ip of ['192.0.2.11', '192.0.2.12']) {
    const guess = limiter.enter(ip, 'mail', 'victim@example.org');
    assert.equal(guess.allowed, true);
    limiter.fail(guess);
    limiter.release(guess);
  }
  assert.deepEqual(limiter.enter('192.0.2.13', 'mail', 'victim@example.org'), { allowed: false, reason: 'busy' });
  const returning = known();
  assert.equal(returning.allowed, true);
  assert.equal(returning.usedTrusted, true);
  limiter.release(returning);
});

test('trusted passkey verify remains available when unknown responses exhaust its subject', () => {
  const limiter = createAuthLimiter({ maxSubjectFailures: 2 });
  for (const ip of ['192.0.2.1', '192.0.2.2']) {
    const invalid = limiter.enter(ip, 'passkey-auth', 'victim@example.org');
    assert.equal(invalid.allowed, true);
    limiter.fail(invalid);
    limiter.release(invalid);
  }
  assert.deepEqual(limiter.enter('192.0.2.3', 'passkey-auth', 'victim@example.org'), { allowed: false, reason: 'busy' });
  const known = limiter.enter('192.0.2.4', 'passkey-auth', 'victim@example.org', { trustedKey: 'known-browser' });
  assert.equal(known.allowed, true);
  limiter.succeed(known);
  limiter.release(known);
  assert.deepEqual(limiter.enter('192.0.2.5', 'passkey-auth', 'victim@example.org'), { allowed: false, reason: 'busy' });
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
