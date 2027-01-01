import { spawnSync } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import path from 'node:path';

const unsafe = detail => new Error(`Unsafe installation directory: ${detail}`);
const darwinMutationRights = new Set([
  'write', 'append', 'add_file', 'add_subdirectory', 'delete', 'delete_child',
  'writeattr', 'writeextattr', 'writesecurity', 'chown',
]);
const darwinReadRights = new Set([
  'read', 'list', 'search', 'execute', 'readattr', 'readextattr', 'readsecurity',
  'file_inherit', 'directory_inherit', 'limit_inherit', 'only_inherit', 'inherited', 'synchronize',
]);

export function assertDarwinAclSafe(listing, trustedUid) {
  const lines = listing.split(/\r?\n/).slice(1).filter(line => line.trim());
  for (const line of lines) {
    const ace = /^\s*\d+:\s+(user|group):(\S+)\s+(allow|deny)\s+(.+?)\s*$/.exec(line);
    if (!ace) throw unsafe('a parent ACL could not be verified.');
    const [, kind, principal, action, permissions] = ace;
    if (action === 'deny') continue;
    const trustedUser = kind === 'user' && (principal === '0' || principal === String(trustedUid));
    if (trustedUser) continue;
    const rights = permissions.match(/[a-z_]+/g) || [];
    if (rights.some(right => darwinMutationRights.has(right))) {
      throw unsafe('a parent ACL lets another user change it.');
    }
    if (rights.some(right => !darwinReadRights.has(right))) throw unsafe('a parent ACL could not be verified.');
  }
}

function checkDarwinAcl(directory, trustedUid) {
  const result = spawnSync('/bin/ls', ['-l', '-d', '-e', '-n', '-b', directory], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
    shell: false,
  });
  if (result.error || result.status !== 0) throw unsafe('a parent ACL could not be inspected.');
  assertDarwinAclSafe(result.stdout, trustedUid);
}

export async function checkPosixParents(target) {
  const user = BigInt(process.geteuid());
  for (let directory = path.dirname(target);; directory = path.dirname(directory)) {
    let info;
    try { info = await lstat(directory, { bigint: true }); }
    catch (error) {
      if (error.code === 'ENOENT') throw unsafe('the parent directory must already exist.');
      throw error;
    }
    if (!info.isDirectory() || info.isSymbolicLink()) throw unsafe('a parent is not a real directory.');
    if (info.uid !== 0n && info.uid !== user) throw unsafe('a parent belongs to another user.');
    if (process.platform === 'darwin') checkDarwinAcl(directory, user);
    const writable = (info.mode & 0o022n) !== 0n;
    // Sticky root-owned directories such as /tmp allow creation, but another
    // user cannot rename or remove the installer's newly created entry.
    const rootSticky = info.uid === 0n && (info.mode & 0o1000n) !== 0n;
    if (writable && !rootSticky) throw unsafe('a parent is writable by another user.');
    if (directory === path.dirname(directory)) break;
  }
}

export async function capturePosixTarget(target) {
  await checkPosixParents(target);
  const info = await lstat(target, { bigint: true });
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== BigInt(process.geteuid()) || (info.mode & 0o077n) !== 0n) {
    throw unsafe('the target is not a private directory owned by the installer.');
  }
  if (process.platform === 'darwin') checkDarwinAcl(target, info.uid);
  return { dev: info.dev, ino: info.ino };
}

export async function verifyPosixTarget(target, original) {
  const current = await capturePosixTarget(target);
  if (current.dev !== original.dev || current.ino !== original.ino) throw unsafe('the target was replaced during installation.');
}
