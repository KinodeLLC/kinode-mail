import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile, link } from 'node:fs/promises';
import path from 'node:path';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { themes } from './themes.js';
import { loginDesigns } from './login-designs.js';

const derive = promisify(scrypt);
const root = path.dirname(fileURLToPath(import.meta.url));
export const dataDir = path.resolve(process.env.MAIL_DATA_DIR || path.join(root, 'data'));
const file = path.join(dataDir, 'config.json');
export const defaults = {
  bind: '127.0.0.1', port: 8080, origin: 'http://localhost:8080',
  imapHost: '', imapPort: 993, imapMode: 'tls',
  smtpHost: '', smtpPort: 587, smtpMode: 'starttls',
  sourceUrl: 'https://github.com/KinodeLLC/kinode-mail', name: 'Kinode Mail', theme: 'charcoal', accent: '#ff7a00',
  accentMode: 'theme', loginDesign: 'studio'
};

function hostname(value) {
  const candidate = String(value || '').trim();
  if (isIP(candidate) || (candidate.length <= 253 && candidate.split('.').every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label)))) return candidate;
  throw new Error('Enter a valid server hostname or IP address.');
}
function port(value) {
  if (!/^\d{1,5}$/.test(String(value)) || Number(value) < 1 || Number(value) > 65535) throw new Error('Ports must be between 1 and 65535.');
  return Number(value);
}
function tlsMode(value, host, mode) {
  if (['tls', 'starttls'].includes(value)) return value;
  if (value === 'plain' && mode === 'bundled-hmail' && ['127.0.0.1', 'localhost', '::1'].includes(host)) return value;
  throw new Error('Select TLS or STARTTLS.');
}
export function settings(input) {
  const origin = new URL(input.origin);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash ||
      !(origin.protocol === 'https:' || (loopback && origin.protocol === 'http:'))) throw new Error('Use a public HTTPS origin, or HTTP on localhost.');
  const source = new URL(input.sourceUrl);
  if (source.protocol !== 'https:' || source.username || source.password) throw new Error('Enter an HTTPS source code URL.');
  const name = String(input.name || '').trim();
  const theme = themes.find(option => option.id === input.theme);
  const loginDesign = input.loginDesign ?? defaults.loginDesign;
  const accent = String(input.accent ?? '').toLowerCase();
  const accentMode = input.accentMode ?? (accent === theme?.accent.toLowerCase() ? 'theme' : 'custom');
  if (!name || name.length > 64 || !/^#[0-9a-f]{6}$/.test(accent) || !theme || !['theme', 'custom'].includes(accentMode)) throw new Error('Check the site name, theme, and accent color.');
  if (!loginDesigns.some(option => option.id === loginDesign)) throw new Error('Choose a login design from the gallery.');
  const imapHost = hostname(input.imapHost), smtpHost = hostname(input.smtpHost);
  const bind = hostname(input.bind);
  if (input.mode === 'bundled-hmail' && bind !== '127.0.0.1') throw new Error('Bundled webmail listens only on 127.0.0.1. Use an HTTPS reverse proxy for public access.');
  return { bind, port: port(input.port), origin: origin.origin,
    imapHost, imapPort: port(input.imapPort), imapMode: tlsMode(input.imapMode, imapHost, input.mode),
    smtpHost, smtpPort: port(input.smtpPort), smtpMode: tlsMode(input.smtpMode, smtpHost, input.mode),
    sourceUrl: source.href, name, theme: theme.id, loginDesign, accentMode, accent: accentMode === 'theme' ? theme.accent : accent };
}
export async function passwordRecord(username, password) {
  username = String(username || '').trim();
  if (!username || username.length > 128 || password.length < 12 || password.length > 512) throw new Error('Enter an administrator name and a password of 12–512 characters.');
  const salt = randomBytes(24).toString('hex');
  const hash = (await derive(password, salt, 64)).toString('hex');
  return { username, salt, hash };
}
export async function checkPassword(record, username, password) {
  if (typeof password !== 'string' || password.length > 512) return false;
  const actual = await derive(password, record.salt, 64);
  return timingSafeEqual(actual, Buffer.from(record.hash, 'hex')) && username === record.username;
}
export async function readConfig() {
  try {
    const value = JSON.parse(await readFile(file, 'utf8'));
    const theme = themes.find(option => option.id === value.theme);
    return { loginDesign: defaults.loginDesign, accentMode: value.accent?.toLowerCase() === theme?.accent.toLowerCase() ? 'theme' : 'custom', ...value };
  }
  catch (error) { if (error.code === 'ENOENT') throw new Error('Run npm run setup to create the first administrator.'); throw error; }
}
export async function saveConfig(value, firstRun = false) {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const temp = file + '.' + randomBytes(12).toString('hex') + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    // Publish the fully written configuration exactly once during setup.
    if (firstRun) await link(temp, file);
    else await rename(temp, file);
  } finally { await unlink(temp).catch(e => { if (e.code !== 'ENOENT') throw e; }); }
}
export async function initialize(input, username, password) {
  const first = { ...settings(input), admin: await passwordRecord(username, password), encryptionKey: randomBytes(32).toString('base64') };
  await saveConfig(first, true);
}
export async function initializeBundled(input) {
  const first = { ...settings({ ...input, mode: 'bundled-hmail' }), mode: 'bundled-hmail', encryptionKey: randomBytes(32).toString('base64') };
  await saveConfig(first, true);
}
let pendingWrite = Promise.resolve();
export function updateConfig(updater) {
  const change = pendingWrite.then(async () => {
    const current = await readConfig();
    const next = { ...current, ...updater(current) };
    await saveConfig(next);
    return next;
  });
  pendingWrite = change.catch(() => {});
  return change;
}
export function transportSettings(config, protocol) {
  const implicit = config[protocol + 'Mode'] === 'tls';
  return { host: config[protocol + 'Host'], port: config[protocol + 'Port'], secure: implicit,
    ...(implicit ? {} : config[protocol + 'Mode'] === 'plain' ? protocol === 'imap' ? { doSTARTTLS: false } : { ignoreTLS: true } : protocol === 'imap' ? { doSTARTTLS: true } : { requireTLS: true }) };
}
