import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { dataDir, readConfig } from './config.js';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const passkeyDir = path.join(dataDir, 'passkeys');
const config = await readConfig();
const origin = new URL(config.origin);
const key = Buffer.from(config.encryptionKey, 'base64');
const recordLocks = new Map();

export async function withPasskeyRecordLock(address, action) {
  const name = passkeyPath(address);
  const previous = recordLocks.get(name) || Promise.resolve();
  let unlock;
  const current = new Promise(resolve => { unlock = resolve; });
  recordLocks.set(name, current);
  await previous;
  try { return await action(); }
  finally {
    unlock();
    if (recordLocks.get(name) === current) recordLocks.delete(name);
  }
}

export function relyingParty(req) {
  if (req.get('host')?.toLowerCase() !== origin.host.toLowerCase()) return null;
  return { rpID: origin.hostname, origin: origin.origin };
}

export function passkeyPath(address) {
  return path.join(passkeyDir, createHash('sha256').update(address.toLowerCase()).digest('hex') + '.json');
}

export async function loadPasskeyRecord(address) {
  try {
    const record = JSON.parse(await readFile(passkeyPath(address), 'utf8'));
    return { version: 1, credentials: Array.isArray(record.credentials) ? record.credentials : [], secret: typeof record.secret === 'string' ? record.secret : null };
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, credentials: [], secret: null };
    throw error;
  }
}

export async function savePasskeyRecord(address, record) {
  await mkdir(passkeyDir, { recursive: true });
  const target = passkeyPath(address);
  const temp = target + '.' + randomBytes(8).toString('hex') + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(record), { mode: 0o600 });
    await rename(temp, target);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

export async function removePasskeyRecord(address) {
  await unlink(passkeyPath(address)).catch(error => { if (error.code !== 'ENOENT') throw error; });
}

function binding(address) {
  return Buffer.from(JSON.stringify([address.toLowerCase(), config.imapHost, config.imapPort, config.imapMode, config.smtpHost, config.smtpPort, config.smtpMode]));
}

export function protectPassword(address, password) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(binding(address));
  const body = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function unprotectPassword(address, secret) {
  const packed = Buffer.from(secret, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key, packed.subarray(0, 12));
  cipher.setAAD(binding(address));
  cipher.setAuthTag(packed.subarray(12, 28));
  return Buffer.concat([cipher.update(packed.subarray(28)), cipher.final()]).toString('utf8');
}
