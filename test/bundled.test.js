import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.MAIL_DATA_DIR = await mkdtemp(path.join(tmpdir(), 'kinode-bundled-test-'));
const { defaults, initializeBundled, readConfig, settings, transportSettings } = await import('../config.js');
const { createSetupFailureLimiter, createSetupProbe, isDirectLoopback, isSetupHost } = await import('../bundled-security.js');
after(() => rm(process.env.MAIL_DATA_DIR, { recursive: true, force: true }));

test('local bundled transport supports hMailServer default listeners without allowing remote plaintext', () => {
  const local = { ...defaults, mode: 'bundled-hmail', imapHost: '127.0.0.1', imapPort: 143, imapMode: 'plain', smtpHost: '127.0.0.1', smtpPort: 25, smtpMode: 'plain' };
  assert.equal(settings(local).imapMode, 'plain');
  assert.deepEqual(transportSettings(local, 'imap'), { host: '127.0.0.1', port: 143, secure: false, doSTARTTLS: false });
  assert.deepEqual(transportSettings(local, 'smtp'), { host: '127.0.0.1', port: 25, secure: false, ignoreTLS: true });
  assert.throws(() => settings({ ...local, mode: undefined }), /TLS or STARTTLS/);
  assert.throws(() => settings({ ...local, imapHost: 'mail.example.org' }), /TLS or STARTTLS/);
  assert.throws(() => settings({ ...local, smtpHost: '192.0.2.10' }), /TLS or STARTTLS/);
  assert.throws(() => settings({ ...local, bind: '0.0.0.0' }), /only on 127.0.0.1/);
});

test('setup checks the direct socket and local host, ignoring forwarded addresses', () => {
  assert.equal(isDirectLoopback({ socket: { remoteAddress: '127.0.0.1' } }), true);
  assert.equal(isDirectLoopback({ socket: { remoteAddress: '::ffff:127.0.0.1' } }), true);
  assert.equal(isDirectLoopback({ socket: { remoteAddress: '198.51.100.10' }, headers: { 'x-forwarded-for': '127.0.0.1' } }), false);
  assert.equal(isSetupHost('127.0.0.1:8080', 8080), true);
  assert.equal(isSetupHost('mail.example.org:8080', 8080), false);
});

test('bad setup passwords have a short retry delay instead of a long lockout', () => {
  let time = 0;
  const limiter = createSetupFailureLimiter({ now: () => time });
  for (let attempt = 0; attempt < 7; attempt++) {
    limiter.fail('127.0.0.1');
    assert.equal(limiter.blocked('127.0.0.1'), false);
  }
  limiter.fail('127.0.0.1');
  assert.equal(limiter.blocked('127.0.0.1'), true);
  time = 30000;
  assert.equal(limiter.blocked('127.0.0.1'), false);
  limiter.fail('127.0.0.1');
  assert.equal(limiter.blocked('127.0.0.1'), true);
  time += 15 * 60 * 1000 + 1;
  assert.equal(limiter.blocked('127.0.0.1'), false);
  limiter.fail('127.0.0.1');
  assert.equal(limiter.blocked('127.0.0.1'), false);
  limiter.clear('127.0.0.1');
});

test('setup health probes reject overlapping work and cache both outcomes briefly', async () => {
  let time = 0, calls = 0, finish;
  const probe = createSetupProbe(() => { calls++; return new Promise(resolve => { finish = resolve; }); }, { now: () => time });
  const first = probe(), second = probe();
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(await second, null);
  finish(false);
  assert.equal(await first, false);
  assert.equal(await probe(), false);
  assert.equal(calls, 1);
  time = 5001;
  const next = probe();
  await Promise.resolve();
  assert.equal(calls, 2);
  finish(true);
  assert.equal(await next, true);
  assert.equal(await probe(), true);
  assert.equal(calls, 2);
});

test('bundled setup creates one config without saving either Administrator or mailbox password', async () => {
  const input = { ...defaults, imapHost: '127.0.0.1', imapPort: 143, imapMode: 'plain', smtpHost: '127.0.0.1', smtpPort: 25, smtpMode: 'plain' };
  const attempts = await Promise.allSettled([initializeBundled(input), initializeBundled(input)]);
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
  const stored = await readConfig();
  assert.equal(stored.mode, 'bundled-hmail');
  assert.equal(stored.admin, undefined);
  assert.equal(typeof stored.encryptionKey, 'string');
  assert.equal(stored.imapMode, 'plain');
});
