import { lstat } from 'node:fs/promises';
import path from 'node:path';

const unsafe = detail => new Error(`Unsafe installation directory: ${detail}`);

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
  return { dev: info.dev, ino: info.ino };
}

export async function verifyPosixTarget(target, original) {
  const current = await capturePosixTarget(target);
  if (current.dev !== original.dev || current.ino !== original.ino) throw unsafe('the target was replaced during installation.');
}
