import test from 'node:test';
import assert from 'node:assert/strict';
import { findSavedDraftUid } from '../draft-uid.js';

test('uses APPENDUID when the server provides it', async () => {
  const uid = await findSavedDraftUid({}, { uid: 42, uidValidity: 123n }, '<draft@example.com>');
  assert.equal(uid, 42);
});

test('verifies a sequence-derived UID when the server omits UIDVALIDITY', async () => {
  const client = {
    async fetchOne(uid, query, options) {
      assert.equal(uid, '42');
      assert.equal(options.uid, true);
      return { uid: 42, envelope: { messageId: '<draft@example.com>' } };
    }
  };
  assert.equal(await findSavedDraftUid(client, { uid: 42 }, '<draft@example.com>'), 42);
});

test('rejects a sequence-derived UID for a different message', async () => {
  const client = {
    mailbox: { exists: 0 },
    async fetchOne() { return { uid: 42, envelope: { messageId: '<other@example.com>' } }; },
    async search() { return []; },
    async status() { return { messages: 0 }; }
  };
  await assert.rejects(findSavedDraftUid(client, { uid: 42 }, '<draft@example.com>'), /trackable UID/);
});

test('finds a newly appended hMailServer draft when APPENDUID and header search are absent', async () => {
  const examined = [];
  const client = {
    mailbox: { exists: 4 },
    async search() { return []; },
    async status() { return { messages: 4 }; },
    async fetchOne(sequence) {
      examined.push(Number(sequence));
      if (sequence === '4') return { uid: 104, envelope: { messageId: '<new-draft@example.com>' } };
      return { uid: 103, envelope: { messageId: '<older@example.com>' } };
    }
  };
  assert.equal(await findSavedDraftUid(client, {}, '<new-draft@example.com>'), 104);
  assert.deepEqual(examined, [4]);
});

test('verifies header search matches before using a UID', async () => {
  const client = {
    mailbox: { exists: 2 },
    async search(query) {
      assert.equal(query.header['Message-ID'], 'draft@example.com');
      return [101, 102];
    },
    async fetchOne(uid) {
      if (uid === '102') return { uid: 102, envelope: { messageId: '<other@example.com>' } };
      return { uid: 101, envelope: { messageId: '<draft@example.com>' } };
    }
  };
  assert.equal(await findSavedDraftUid(client, {}, '<draft@example.com>'), 101);
});

test('does not use a different message when the appended draft cannot be identified', async () => {
  const client = {
    mailbox: { exists: 1 },
    async search() { return []; },
    async status() { return { messages: 1 }; },
    async fetchOne() { return { uid: 55, envelope: { messageId: '<someone-else@example.com>' } }; }
  };
  await assert.rejects(findSavedDraftUid(client, {}, '<draft@example.com>'), /trackable UID/);
});
