import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesComposeMailbox, snapshotMailbox } from '../compose-mailbox.js';

test('a stale compose form cannot use a colliding draft UID after switching mailboxes', () => {
  const mailboxA = { address: 'a@example.org', password: 'a-only-password' };
  const mailboxB = { address: 'b@example.org', password: 'b-only-password' };
  const session = { mail: mailboxA, mailAccounts: { [mailboxA.address]: mailboxA, [mailboxB.address]: mailboxB } };
  const draftUid = 42;
  assert.equal(matchesComposeMailbox(session, mailboxA.address), true);
  session.mail = mailboxB;
  assert.equal(matchesComposeMailbox(session, mailboxA.address), false, `A's draft ${draftUid} must not target B's draft ${draftUid}`);
  assert.equal(matchesComposeMailbox(session, mailboxB.address), true);
  assert.equal(matchesComposeMailbox(session, ''), false);
  assert.equal(matchesComposeMailbox(session, undefined), false);
  assert.equal(matchesComposeMailbox(session, [mailboxB.address]), false);
});

test('a compose request keeps its mailbox credentials after another request switches accounts', () => {
  const mailboxA = { address: 'a@example.org', password: 'a-only-password' };
  const session = { mail: mailboxA };
  const selectedMail = session.mail;
  const snapshot = snapshotMailbox(selectedMail);
  session.mail = { address: 'b@example.org', password: 'b-only-password' };
  mailboxA.password = 'changed-after-request';
  assert.deepEqual(snapshot, { address: 'a@example.org', password: 'a-only-password' });
  assert.notEqual(session.mail, selectedMail);
  assert.equal(Object.isFrozen(snapshot), true);
});
