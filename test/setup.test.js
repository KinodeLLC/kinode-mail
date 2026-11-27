import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.MAIL_DATA_DIR = await mkdtemp(path.join(tmpdir(), 'webmail-test-'));
const { defaults, initialize, readConfig, settings, transportSettings, checkPassword } = await import('../config.js');
const input = { ...defaults, imapHost: 'imap.example.org', smtpHost: 'smtp.example.org' };
after(() => rm(process.env.MAIL_DATA_DIR, { recursive: true, force: true }));

test('configuration enforces encrypted mail endpoints and a secure public origin', () => {
  assert.deepEqual(transportSettings(input, 'imap'), { host: 'imap.example.org', port: 993, secure: true });
  assert.equal(transportSettings(input, 'smtp').requireTLS, true);
  assert.equal(transportSettings({ ...input, imapMode: 'starttls' }, 'imap').doSTARTTLS, true);
  for (const patch of [{ port: 65536 }, { origin: 'http://example.org' }, { imapMode: 'plain' }, { accent: 'red' }, { sourceUrl: 'javascript:alert(1)' }]) {
    assert.throws(() => settings({ ...input, ...patch }));
  }
});
test('concurrent setup creates one administrator and never overwrites the winning key', async () => {
  const attempts = await Promise.allSettled(['one', 'two'].map(name => initialize(input, name, 'test-only-example-password')));
  assert.equal(attempts.filter(a => a.status === 'fulfilled').length, 1);
  const stored = await readConfig();
  assert.ok(await checkPassword(stored.admin, stored.admin.username, 'test-only-example-password'));
  assert.equal(await checkPassword(stored.admin, 'unknown', 'test-only-example-password'), false);
  assert.equal(await checkPassword(stored.admin, stored.admin.username, 'wrong'), false);
  const { protectPassword, unprotectPassword, relyingParty } = await import('../passkeys.js');
  const protectedValue = protectPassword('first@example.org', 'sample-mailbox-password');
  assert.equal(unprotectPassword('first@example.org', protectedValue), 'sample-mailbox-password');
  assert.throws(() => unprotectPassword('different@example.org', protectedValue));
  assert.equal(relyingParty({ get: () => 'different.example.org' }), null);
  assert.equal(relyingParty({ get: () => 'localhost:8080' }).rpID, 'localhost');
});
