import assert from 'node:assert/strict';
import test from 'node:test';
import { folderClient } from '../folders.js';
import { previewFolder, emptyFolder } from '../folder-actions.js';

test('provider spam folder is opened and updated via its SPECIAL-USE path', async () => {
  const roles = [{ path: 'INBOX' }, { path: 'Spam', specialUse: '\\Junk' }, { path: 'Parent', flags: new Set(['\\Noselect']) }];
  const calls = [];
  const client = await folderClient({
    list: async () => roles,
    getMailboxLock: async name => calls.push(name),
    messageMove: async (id, name) => calls.push(name)
  });
  assert.deepEqual((await client.list()).map(row => row.path), ['INBOX', 'Junk']);
  await client.getMailboxLock('Junk');
  await client.messageMove('1', 'Junk');
  assert.deepEqual(calls, ['Spam', 'Spam']);
});

function testMailbox(capabilities) {
  const folders = [
    { path: 'Trash' },
    { path: 'Papierkorb', specialUse: '\\Trash' },
    { path: 'Everything', specialUse: '\\All' }
  ];
  const box = { exists: 2, uidNext: 6, uidValidity: 10n };
  const uids = [2, 5];
  const operations = [];
  const record = name => async (...args) => {
    operations.push([name, ...args]);
    if (name === 'move' || name === 'delete') {
      const through = Number(args[0].split(':')[1]);
      uids.splice(0, uids.filter(uid => uid <= through).length);
      box.exists = uids.length;
    }
    return true;
  };
  const client = {
    mailbox: box,
    capabilities: new Set(capabilities),
    list: async () => folders,
    getMailboxLock: async () => ({ release() {} }),
    search: async (query, options) => {
      assert.deepEqual(options, { uid: true });
      assert.match(query.uid, /^1:\d+$/);
      return uids.filter(uid => uid <= Number(query.uid.split(':')[1]));
    },
    messageCopy: record('copy'),
    messageDelete: record('delete'),
    messageMove: record('move')
  };
  return { client, box, uids, operations };
}

test('an ordinary folder named Trash moves to the provider’s designated Trash', async () => {
  const { client, box, uids, operations } = testMailbox(['MOVE']);
  const preview = await previewFolder(client, 'Trash');
  assert.equal(preview.count, 2);
  assert.equal(preview.permanent, false);
  uids.push(6);
  box.uidNext++;
  box.exists++;
  assert.equal(await emptyFolder(client, preview), 2);
  assert.deepEqual(operations, [['move', '1:5', 'Papierkorb', { uid: true }]]);
  assert.deepEqual(uids, [6]);
});

test('permanent deletion only expunges UIDs covered by the preview', async () => {
  const { client, box, uids, operations } = testMailbox(['UIDPLUS']);
  const preview = await previewFolder(client, 'Papierkorb');
  assert.equal(preview.permanent, true);
  uids.push(6);
  box.uidNext++;
  box.exists++;
  assert.equal(await emptyFolder(client, preview), 2);
  assert.deepEqual(operations, [['delete', '1:5', { uid: true }]]);
  assert.deepEqual(uids, [6]);
});

test('a failed copy preserves the source when MOVE is unavailable', async () => {
  const { client, operations } = testMailbox(['UIDPLUS']);
  const preview = await previewFolder(client, 'Trash');
  client.messageCopy = async () => false;
  await assert.rejects(emptyFolder(client, preview), /copy/i);
  assert.deepEqual(operations, []);
});

test('Trash reports an error if confirmed messages remain after expunge', async () => {
  const { client } = testMailbox(['UIDPLUS']);
  const preview = await previewFolder(client, 'Papierkorb');
  client.messageDelete = async () => true;
  await assert.rejects(emptyFolder(client, preview), /still in the folder/);
});

test('replaced folders, virtual views and providers without targeted deletion are protected', async () => {
  const { client, box, operations } = testMailbox(['UIDPLUS']);
  const preview = await previewFolder(client, 'Papierkorb');
  box.uidValidity++;
  await assert.rejects(emptyFolder(client, preview), { status: 409 });
  for (const folder of ['Everything', 'All Mail', 'Starred']) {
    await assert.rejects(previewFolder(client, folder), { status: 400 });
  }
  client.capabilities.clear();
  await assert.rejects(previewFolder(client, 'Papierkorb'), { status: 422 });
  assert.deepEqual(operations, []);
});
