import assert from 'node:assert/strict';
import test from 'node:test';
import { folderClient } from '../folders.js';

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
