import express from 'express';
import helmet from 'helmet';
import { ImapFlow } from 'imapflow';
import sanitizeHtml from 'sanitize-html';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import multer from 'multer';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { loadPasskeyRecord, protectPassword, relyingParty, removePasskeyRecord, savePasskeyRecord, unprotectPassword, withPasskeyRecordLock } from './passkeys.js';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { installAdmin } from './admin.js';
import { hmail } from './bundled-hmail.js';
import { mailboxHmail } from './mailbox-hmail.js';
import { loginDesigns, resolveLoginDesign } from './login-designs.js';
import { dataDir, readConfig, transportSettings } from './config.js';
import { readerColors } from './themes.js';
import { renderMessageHtml } from './message-render.js';
import { folderClient } from './folders.js';
import { installFolderActions, localHmailEmpty, trashFolder } from './folder-actions.js';
import { findSavedDraftUid } from './draft-uid.js';
import { createSessionStore } from './session-store.js';
import { createAuthLimiter } from './auth-limiter.js';
import { createTrustedBrowserStore } from './trusted-browser.js';
import { matchesComposeMailbox, snapshotMailbox } from './compose-mailbox.js';
import { MessageLimitError, createMessageWorkLimiter, fetchBoundedMessage, parseBoundedMessage } from './message-limits.js';
import { ImapBusyError, createImapAdmission, createUnreadPoller } from './imap-work.js';
import { budgetEnvelopeRows, ENVELOPE_IMAP_LIMITS, EnvelopeLimitError, fetchBoundedEnvelopeRows } from './envelope-budget.js';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { activeTheme, isTheme, mailboxReaderColors, mailboxThemeCss, normalizeAppearance, normalizeTemplate, templateData, templateStyle } from './mail-themes.js';
import { CATEGORIES, CATEGORY_SCAN, messageDetails } from './message-snippet.js';
import { API_PROVIDERS, AiError, DIGEST_MESSAGES, MAX_LINKS, PLAN_PROVIDERS, bridgeConnected, connectFile, createBridgeToken, finishBridgeJob, listModels, makeDigest, nextBridgeJob, normalizeAi, normalizeDigest, normalizeLinks, readBridgeToken, validModel, visibleDigest } from './mail-ai.js';
import { parseSearch, searchBack, searchForm, searchQuery, searchUids } from './mail-search.js';
import { aiInboxPage, modernReader, modernTopIcons } from './modern-reader.js';
import { glyph, menuButton, modernFolderGlyph, modernRail, modernRow, modernSection, modernSidebar, modernToolbar } from './modern-layout.js';
import { SERVER_OPTION_TABS, renderSettingsPage, settingsTab } from './settings-page.js';
import { OptionError, PAGE_SIZES, blockFilter, normalizeFilter, normalizeForward, normalizeOptions, normalizePreferences, normalizeVacation, pageWindow } from './mailbox-options.js';

const app = express();
const here = path.dirname(fileURLToPath(import.meta.url));
const config = await readConfig();
const bundled = config.mode === 'bundled-hmail';
if (bundled && process.env.KINODE_MAIL_BUNDLED_HMAIL !== '1') throw new Error('Bundled hMailServer mode must start through bundled-start.js.');
const sessionStore = createSessionStore({ origin: config.origin });
const { sessions } = sessionStore;
const authLimiter = createAuthLimiter();
const trustedBrowsers = createTrustedBrowserStore({ secure: () => config.origin.startsWith('https:') });
const passkeyChallengeLimiter = createAuthLimiter({ maxIpAttempts: 600 });
const messageWork = createMessageWorkLimiter();
const imapAdmission = createImapAdmission();
const unreadPoller = createUnreadPoller();
const addressRe = /^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 3, fields: 20, fieldSize: 2 * 1024 * 1024, parts: 24 } }).array('attachments', 3);
const mailboxSettingsDir = path.join(dataDir, 'mailbox-settings');

app.set('trust proxy', 'loopback');
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], scriptSrc: ["'self'"], imgSrc: ["'self'", 'data:'], frameSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"] } } }));
app.use(express.urlencoded({ extended: false, limit: '32kb' }));
app.use(express.json({ limit: '4mb' }));
app.use('/app.css', express.static(path.join(here, 'public', 'app.css'), { maxAge: 0 }));
app.use('/composer.css', express.static(path.join(here, 'public', 'composer.css'), { maxAge: 0 }));
app.use('/composer.js', express.static(path.join(here, 'public', 'composer.js'), { maxAge: 0 }));
app.use('/preferences.css', express.static(path.join(here, 'public', 'preferences.css'), { maxAge: 0 }));
app.use('/preferences.js', express.static(path.join(here, 'public', 'preferences.js'), { maxAge: 0 }));
app.use('/ribbon.css', express.static(path.join(here, 'public', 'ribbon.css'), { maxAge: 0 }));
app.use('/ribbon.js', express.static(path.join(here, 'public', 'ribbon.js'), { maxAge: 0 }));
app.use('/accounts.css', express.static(path.join(here, 'public', 'accounts.css'), { maxAge: 0 }));
app.use('/accounts.js', express.static(path.join(here, 'public', 'accounts.js'), { maxAge: 0 }));
app.use('/mail-list.css', express.static(path.join(here, 'public', 'mail-list.css'), { maxAge: 0 }));
app.use('/message-view.css', express.static(path.join(here, 'public', 'message-view.css'), { maxAge: 0 }));
app.use('/mail-list.js', express.static(path.join(here, 'public', 'mail-list.js'), { maxAge: 0 }));
app.use('/mail-alerts.js', express.static(path.join(here, 'public', 'mail-alerts.js'), { maxAge: 0 }));
app.use('/folder-actions.js', express.static(path.join(here, 'public', 'folder-actions.js'), { maxAge: 0 }));
app.use('/login.css', express.static(path.join(here, 'public', 'login.css'), { maxAge: 0 }));
app.use('/login-designs.css', express.static(path.join(here, 'public', 'login-designs.css'), { maxAge: 0 }));
app.use('/login.js', express.static(path.join(here, 'public', 'login.js'), { maxAge: 0 }));
app.use('/passkey-settings.js', express.static(path.join(here, 'public', 'passkey-settings.js'), { maxAge: 0 }));
for (const file of ['settings.css', 'settings.js', 'shortcuts.js', 'offline.js', 'sw.js', 'modern.css', 'theme-picker.js', 'original.js']) app.use('/' + file, express.static(path.join(here, 'public', file), { maxAge: 0 }));
app.use('/themes', express.static(path.join(here, 'public', 'themes'), { maxAge: '1d', index: false }));
app.get('/webauthn-browser.js', (req, res) => res.sendFile(path.join(here, 'node_modules', '@simplewebauthn', 'browser', 'dist', 'bundle', 'index.umd.min.js')));
function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function url(value) { return encodeURIComponent(value); }
function random() { return randomBytes(32).toString('base64url'); }
function mailboxSettingsPath(address) { return path.join(mailboxSettingsDir, createHash('sha256').update(address.toLowerCase()).digest('hex') + '.json'); }
function themePhotoPath(address) { return mailboxSettingsPath(address).replace(/\.json$/, '.jpg'); }
async function loadMailboxSettings(address) { try { const data = JSON.parse(await readFile(mailboxSettingsPath(address), 'utf8')); return { signature: String(data.signature || '').slice(0, 2000), ...normalizePreferences(data), ...normalizeAppearance(data), ai: normalizeAi(data.ai), links: normalizeLinks(data.links) }; } catch { return { signature: '', ...normalizePreferences({}), ...normalizeAppearance(), ai: normalizeAi(), links: [] }; } }
async function saveMailboxSettings(address, changes) { const settings = { ...await loadMailboxSettings(address), ...changes }; await mkdir(mailboxSettingsDir, { recursive: true }); await writeFile(mailboxSettingsPath(address), JSON.stringify(settings), { mode: 0o600 }); return settings; }
function csrfInput(req) { return `<input type="hidden" name="csrf" value="${esc(req.session.csrf)}">`; }
function layout(req, title, body, message = '') {
  const nav = `<a href="/">Home</a>${req.session.mail ? '<a href="/mail">Webmail</a>' : ''}${req.session.admin ? '<a href="/admin">Admin</a>' : ''}`;
  const notice = message ? `<p class="${message.startsWith('Error:') ? 'error' : 'success'}">${esc(message)}</p>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#101115"><link rel="icon" href="/site-logo"><title>${esc(title)} · ${esc(config.name)}</title><link rel="stylesheet" href="/app.css?v=20261212-inboxscroll1"><link rel="stylesheet" href="/brand.css"><link rel="stylesheet" href="/appearance.css"></head><body class="page-body"><header class="site-header"><a class="brand" href="/"><img src="/site-logo" alt=""><span>${esc(config.name)}</span></a><nav>${nav}<a href="/source">Source code</a></nav></header><main class="page-main"><h1>${esc(title)}</h1>${notice}${body}</main></body></html>`;
}
function sendPage(req, res, title, body, message, status = 200) { res.status(status).type('html').send(layout(req, title, body, message)); }
function checkCsrf(req, res, next) {
  if (!req.body?.csrf || req.body.csrf !== req.session.csrf) return sendPage(req, res, 'Request denied', '<p>Refresh the page and try again.</p>', '', 403);
  next();
}
function checkJsonCsrf(req, res, next) {
  if (!req.body?.csrf || req.body.csrf !== req.session.csrf) return res.status(403).json({ error: 'Session expired. Refresh the page and try again.' });
  next();
}
async function requireAdmin(req, res, next) {
  if (!req.session.admin || (bundled && !req.session.adminPassword)) return res.redirect('/admin/login');
  if (bundled) {
    try { await hmail('ping', req.session.adminPassword); }
    catch { delete req.session.admin; delete req.session.adminPassword; sessionStore.reclassify(req.sessionId); return res.redirect('/admin/login'); }
  }
  next();
}
function requireMail(req, res, next) { if (!req.session.mail) return res.redirect('/mail/login'); next(); }
function requireMailJson(req, res, next) { if (!req.session.mail) return res.status(401).json({ error: 'Session expired. Log in again.' }); next(); }
function authLimit(realm, principal, json, handler, limiter = authLimiter, allowTrusted = false) {
  return async (req, res) => {
    const name = principal(req);
    const trustedKey = allowTrusted ? trustedBrowsers.claim(req, realm, name) : undefined;
    const attempt = limiter.enter(req.ip, realm, name, { trustedKey });
    if (!attempt.allowed) {
      const message = attempt.reason === 'busy' ? 'Too many sign-ins in progress. Try again shortly.' : 'Too many attempts. Try again in 15 minutes.';
      return json ? res.status(429).json({ error: message }) : sendPage(req, res, 'Too many attempts', `<p>${message}</p>`, '', 429);
    }
    req.authAttempt = attempt;
    try { await handler(req, res); }
    finally { limiter.release(attempt); }
  };
}
function countFail(req) { authLimiter.fail(req.authAttempt); }
function clearFail(req) { authLimiter.succeed(req.authAttempt); }
async function revokeMailboxSessions(address, deleted = false) {
  await withPasskeyRecordLock(address, async () => {
    for (const [id, session] of sessions) {
      delete session.mailAccounts?.[address];
      if (session.mail?.address === address) delete session.mail;
      if (session.passkeyAuthentication?.address === address) delete session.passkeyAuthentication;
      if (session.passkeyRegistration?.address === address) delete session.passkeyRegistration;
      sessionStore.reclassify(id);
    }
    await removePasskeyRecord(address);
    trustedBrowsers.revoke('mail', address);
    trustedBrowsers.revoke('passkey-auth', address);
  });
  if (deleted) for (const file of [mailboxSettingsPath(address), themePhotoPath(address), aiDigestPath(address)]) await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });
}

function imap(mail, limits = {}) {
  const client = new ImapFlow({ ...transportSettings(config, 'imap'), ...limits, auth: { user: mail.address, pass: mail.password }, logger: false, socketTimeout: 15000 });
  client.on('error', () => {});
  return client;
}
async function withImap(mail, fn, limits = {}) {
  return imapAdmission.run(mail.address, async () => {
    const client = imap(mail, limits);
    await client.connect();
    try { if (fn) return await fn(await folderClient(client)); }
    finally { await client.logout().catch(() => {}); }
  });
}
function validAddress(v) { return addressRe.test(v) && v.length <= 254; }
function loginPage(req, title, address = '', message = '', designId) {
  const design = resolveLoginDesign(designId ?? config.loginDesign);
  const preview = designId !== undefined;
  const name = esc(config.name);
  const alert = message ? `<p class="login-error" role="alert">${esc(message)}</p>` : '';
  const origin = new URL(config.origin);
  const host = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) ? '' : esc(origin.host);
  const fieldOptions = preview ? 'readonly autocomplete="off"' : '';
  const story = design === 'studio'
    ? '<h2>Your mail.<br>Your server.</h2><p>Read and send mail for the addresses on your mail server.</p>'
    : '';
  const scripts = preview ? '' : '<script src="/webauthn-browser.js" defer></script><script src="/login.js" defer></script>';
  const formOpen = preview ? '<div class="login-form" role="form" aria-label="Mailbox login preview">' : `<form class="login-form" method="post" action="/mail/login">${csrfInput(req)}`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="/site-logo"><title>${esc(title)} · ${name}</title>
<link rel="stylesheet" href="/login.css"><link rel="stylesheet" href="/brand.css"><link rel="stylesheet" href="/login-designs.css">${scripts}
</head><body data-login-design="${design}"><div class="login-shell">
<aside class="login-brand"><a class="login-brand-link" href="/"><img src="/site-logo" alt=""><span>${name}</span></a>
<div class="login-brand-story"><img class="login-mark" src="/site-logo" alt="">${story}</div>
<p class="login-brand-foot">${host || (design === 'studio' ? name : '')}</p></aside>
<main class="login-main"><div class="login-main-inner">
<div class="login-heading"><h1>${esc(title)}</h1><p class="login-intro">Use your full email address to continue.</p></div>
<div class="login-fields">${alert}${formOpen}
<div><label for="mail-address">Email address</label><input id="mail-address" type="email" name="address" value="${esc(address)}" ${fieldOptions || 'autocomplete="username"'} placeholder="you@example.com" required></div>
<div><div class="login-password-head"><label for="mail-password">Password</label><button type="button" data-toggle-password aria-label="Show password">Show</button></div>
<input id="mail-password" type="password" name="password" ${fieldOptions || 'autocomplete="current-password"'} required></div>
<button class="login-primary" type="${preview ? 'button' : 'submit'}">Log in</button>${preview ? '</div>' : '</form>'}
<div class="login-divider">or</div><button class="login-passkey" type="button" data-passkey-login><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="12" r="4"/><path d="M12 12h9m-3 0v3m-3-3v2"/></svg>Use a passkey or security key</button>
<p class="login-hint">First time using a key? Log in with your password, then add one in Settings.</p><p class="login-status" data-login-status aria-live="polite"></p></div>
<nav class="login-footer" aria-label="Site links"><a class="login-return" href="/admin">Administration</a><a class="login-return" href="/source">Source code</a></nav>
</div></main></div></body></html>`;
}
function sendLoginPage(req, res, title, address = '', message = '', status = 200) { res.status(status).type('html').send(loginPage(req, title, address, message)); }

// The helper on a person's own computer signs in with its own code, so these
// come before browser sessions.
async function helperOwner(req, res) {
  const token = readBridgeToken(req.get('authorization'));
  let stored = '';
  if (token) try { stored = normalizeAi(JSON.parse(await readFile(path.join(mailboxSettingsDir, token.owner + '.json'), 'utf8')).ai).bridge; } catch { /* Treated as an unknown code. */ }
  if (token?.matches(stored)) return token.owner;
  res.status(401).json({ error: 'Unknown code' });
  return null;
}
app.post('/mail-helper/next', async (req, res) => {
  const owner = await helperOwner(req, res);
  if (!owner) return;
  const job = await nextBridgeJob(owner);
  if (job) res.set('Cache-Control', 'no-store').json(job); else res.sendStatus(204);
});
app.post('/mail-helper/result', async (req, res) => {
  const owner = await helperOwner(req, res);
  if (owner) res.json({ ok: finishBridgeJob(owner, req.body || {}) });
});
app.get('/mail-helper.mjs', (req, res) => res.download(path.join(here, 'public', 'mail-helper.mjs')));
app.get('/health', (req, res) => res.json({ ok: true }));
app.get('/', (req, res) => res.redirect('/mail/login'));
app.use((req, res, next) => {
  const passive = ['/mail/list-updates', '/mail/inbox-status', '/mail/account-unread'].includes(req.path);
  req.session = sessionStore.get(req, res, { passive });
  if (!req.session) return res.status(503).type('text').send('Too many active sessions. Try again later.');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET' && req.session.mail && req.path.startsWith('/mail')) res.setHeader('X-Kinode-Mailbox', encodeURIComponent(req.session.mail.address));
  next();
});
installAdmin(app, { config, esc, csrfInput, checkCsrf, authLimit, countFail, clearFail, requireAdmin, sendPage, revokeMailboxSessions, rotateSession: sessionStore.rotate, reclassifySession: sessionStore.reclassify, markTrustedBrowser: trustedBrowsers.issue });
app.get('/admin/preview/login/:design', requireAdmin, (req, res) => {
  if (!loginDesigns.some(design => design.id === req.params.design)) return res.sendStatus(404);
  return res.type('html').send(loginPage(req, 'Sign in to your mailbox', '', '', req.params.design));
});
app.get('/mail/login', (req, res) => req.session.mail && req.query.add !== '1' ? res.redirect('/mail') : sendLoginPage(req, res, req.session.mail ? 'Add a mailbox' : 'Sign in to your mailbox', String(req.query.address || '').slice(0, 254)));
function finishMailLogin(req, res, address, password) {
  req.session.mailAccounts ||= {};
  if (!req.session.mailAccounts[address] && Object.keys(req.session.mailAccounts).length >= 10) delete req.session.mailAccounts[Object.keys(req.session.mailAccounts)[0]];
  req.session.mailAccounts[address] = { address, password };
  req.session.mail = req.session.mailAccounts[address];
  sessionStore.rotate(req, res);
  clearFail(req);
  trustedBrowsers.issue(req, res, 'mail', address, ['passkey-auth']);
}
app.post('/mail/login', checkCsrf, authLimit('mail', req => req.body.address, false, async (req, res) => {
  const address = String(req.body.address || '').trim().toLowerCase(), password = String(req.body.password || '');
  if (!validAddress(address) || !password) return sendLoginPage(req, res, 'Sign in to your mailbox', address, 'Check the email address and password, then try again.', 401);
  try {
    await withImap({ address, password });
    if (!sessionStore.canAddMailbox(address, req.sessionId)) return sendLoginPage(req, res, 'Sign in to your mailbox', address, 'Too many active sessions for this mailbox. Sign out on another device and try again.', 429);
    finishMailLogin(req, res, address, password);
    try {
      await withPasskeyRecordLock(address, async () => {
        const record = await loadPasskeyRecord(address);
        if (record.credentials.length) { record.secret = await protectPassword(address, password); await savePasskeyRecord(address, record); }
      });
    } catch { console.error('Could not refresh passkey mailbox access'); }
    res.redirect('/mail');
  }
  catch (error) { if (error instanceof ImapBusyError) return sendLoginPage(req, res, 'Sign in to your mailbox', address, error.message, 503); countFail(req); sendLoginPage(req, res, 'Sign in to your mailbox', address, 'Check the email address and password, then try again.', 401); }
}, undefined, true));
app.get('/mail/passkeys', requireMailJson, async (req, res) => {
  const record = await loadPasskeyRecord(req.session.mail.address);
  res.json({ credentials: record.credentials.map(({ id, name, rpID, createdAt }) => ({ id, name, rpID, createdAt })) });
});
app.post('/mail/passkeys/register/options', requireMailJson, checkJsonCsrf, authLimit('mail', req => req.session.mail.address, true, async (req, res) => {
  const rp = relyingParty(req);
  if (!rp) return res.status(400).json({ error: 'Use the configured public origin to add a passkey.' });
  const address = req.session.mail.address;
  const password = String(req.body.password || '');
  if (!password || password.length > 1024) return res.status(400).json({ error: 'Enter your mailbox password to add a key.' });
  try { await withImap({ address, password }); }
  catch (error) { if (error instanceof ImapBusyError) return res.status(503).json({ error: error.message }); countFail(req); return res.status(401).json({ error: 'The mailbox password was incorrect.' }); }
  clearFail(req);
  req.session.mail.password = password;
  const record = await loadPasskeyRecord(address);
  if (record.credentials.length >= 10) return res.status(400).json({ error: 'This mailbox already has 10 passkeys or security keys.' });
  const kind = req.body.kind === 'securityKey' ? 'securityKey' : 'passkey';
  const options = await generateRegistrationOptions({
    rpName: config.name, rpID: rp.rpID,
    userID: createHash('sha256').update(address).digest(), userName: address, userDisplayName: address,
    attestationType: 'none',
    excludeCredentials: record.credentials.filter(key => key.rpID === rp.rpID).map(key => ({ id: key.id, transports: key.transports })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    preferredAuthenticatorType: kind === 'securityKey' ? 'securityKey' : 'localDevice',
  });
  req.session.passkeyRegistration = { address, kind, ...rp, challenge: options.challenge, expires: Date.now() + 5 * 60 * 1000 };
  res.json(options);
}));
app.post('/mail/passkeys/register/verify', requireMailJson, checkJsonCsrf, authLimit('passkey-register', req => req.session.mail.address, true, async (req, res) => {
  const address = req.session.mail.address;
  try {
    await withPasskeyRecordLock(address, async () => {
      const pending = req.session.passkeyRegistration;
      delete req.session.passkeyRegistration;
      if (!pending || pending.expires < Date.now() || pending.address !== req.session.mail?.address) return res.status(400).json({ error: 'Passkey setup expired. Try again.' });
      const rp = relyingParty(req);
      if (!rp || rp.rpID !== pending.rpID) return res.status(400).json({ error: 'Passkey setup must finish on the same mail address.' });
      const result = await verifyRegistrationResponse({ response: req.body.response, expectedChallenge: pending.challenge, expectedOrigin: pending.origin, expectedRPID: pending.rpID, requireUserVerification: true });
      if (!result.verified || !result.registrationInfo) throw new Error('Registration was not verified');
      const { credential } = result.registrationInfo;
      const record = await loadPasskeyRecord(pending.address);
      if (record.credentials.some(key => key.id === credential.id)) return res.status(409).json({ error: 'This key is already registered.' });
      record.credentials.push({ id: credential.id, name: pending.kind === 'securityKey' ? 'Security key' : 'Passkey', rpID: pending.rpID, publicKey: Buffer.from(credential.publicKey).toString('base64url'), counter: credential.counter, transports: credential.transports || [], createdAt: new Date().toISOString() });
      record.secret = await protectPassword(pending.address, req.session.mail.password);
      await savePasskeyRecord(pending.address, record);
      clearFail(req);
      res.json({ ok: true });
    });
  } catch { countFail(req); res.status(400).json({ error: 'Could not verify this passkey or security key. Try again.' }); }
}));
app.post('/mail/passkeys/auth/options', checkJsonCsrf, authLimit('passkey-auth', req => req.body.address, true, async (req, res) => {
  const rp = relyingParty(req);
  const address = String(req.body.address || '').trim().toLowerCase();
  if (!rp || !validAddress(address)) return res.status(400).json({ error: 'Enter a valid mailbox address.' });
  const options = await generateAuthenticationOptions({ rpID: rp.rpID, allowCredentials: [], userVerification: 'required' });
  req.session.passkeyAuthentication = { address, ...rp, challenge: options.challenge, expires: Date.now() + 5 * 60 * 1000 };
  res.json(options);
}, passkeyChallengeLimiter));
app.post('/mail/passkeys/auth/verify', checkJsonCsrf, authLimit('passkey-auth', req => req.session.passkeyAuthentication?.address, true, async (req, res) => {
  const address = req.session.passkeyAuthentication?.address;
  if (!address) return res.status(400).json({ error: 'Passkey sign-in expired. Try again.' });
  try {
    await withPasskeyRecordLock(address, async () => {
      const pending = req.session.passkeyAuthentication;
      delete req.session.passkeyAuthentication;
      if (!pending || pending.address !== address || pending.expires < Date.now()) return res.status(400).json({ error: 'Passkey sign-in expired. Try again.' });
      const rp = relyingParty(req);
      if (!rp || rp.rpID !== pending.rpID) return res.status(400).json({ error: 'Finish signing in on the same mail address.' });
      const record = await loadPasskeyRecord(address);
      const key = record.credentials.find(item => item.id === req.body.response?.id && item.rpID === pending.rpID);
      if (!key || !record.secret) throw new Error('Passkey unavailable');
      const result = await verifyAuthenticationResponse({ response: req.body.response, expectedChallenge: pending.challenge, expectedOrigin: pending.origin, expectedRPID: pending.rpID, credential: { id: key.id, publicKey: Buffer.from(key.publicKey, 'base64url'), counter: key.counter, transports: key.transports }, requireUserVerification: true });
      if (!result.verified) throw new Error('Passkey not verified');
      key.counter = result.authenticationInfo.newCounter;
      await savePasskeyRecord(address, record);
      const password = await unprotectPassword(address, record.secret);
      try { await withImap({ address, password }); }
      catch { return res.status(401).json({ error: 'The mailbox password changed. Log in with your password to restore passkey access.' }); }
      if (!sessionStore.canAddMailbox(address, req.sessionId)) return res.status(429).json({ error: 'Too many active sessions for this mailbox. Sign out on another device and try again.' });
      finishMailLogin(req, res, address, password);
      res.json({ ok: true });
    });
  } catch (error) { if (error instanceof ImapBusyError) return res.status(503).json({ error: error.message }); countFail(req); res.status(401).json({ error: 'Could not verify this passkey or security key.' }); }
}, undefined, true));
app.post('/mail/passkeys/remove', requireMailJson, checkJsonCsrf, async (req, res) => {
  const id = String(req.body.id || '');
  const address = req.session.mail.address;
  await withPasskeyRecordLock(address, async () => {
    const record = await loadPasskeyRecord(address);
    const remaining = record.credentials.filter(key => key.id !== id);
    if (remaining.length === record.credentials.length) return res.status(404).json({ error: 'Passkey not found.' });
    if (remaining.length) { record.credentials = remaining; await savePasskeyRecord(address, record); }
    else await removePasskeyRecord(address);
    res.json({ ok: true });
  });
});
app.post('/mail/switch', requireMail, checkCsrf, (req, res) => {
  const address = String(req.body.address || '').trim().toLowerCase();
  const account = req.session.mailAccounts?.[address];
  if (!validAddress(address) || !account) return res.redirect('/mail');
  req.session.mail = account;
  res.redirect('/mail');
});
app.post('/mail/logout', checkCsrf, (req, res) => {
  if (req.session.mail) delete req.session.mailAccounts?.[req.session.mail.address];
  req.session.mail = Object.values(req.session.mailAccounts || {})[0];
  if (!req.session.mail) delete req.session.mail;
  sessionStore.reclassify(req.sessionId);
  res.redirect(req.session.mail ? '/mail' : '/mail/login');
});
app.post('/mail/logout-all', checkCsrf, (req, res) => {
  delete req.session.mail;
  delete req.session.mailAccounts;
  sessionStore.reclassify(req.sessionId);
  res.redirect('/mail/login');
});
const paths = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m16 16 5 5"/>',
  compose: '<path d="M12 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="m16 4 4 4-9 9-4 1 1-4 8-10Z"/>',
  inbox: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 13h5l2 3h4l2-3h5"/>',
  sent: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2m3 0-1 15H6L5 6"/><path d="M10 10v7m4-7v7"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2 6"/><path d="M20 4v7h-7"/>',
  reply: '<path d="m9 10-6 5 6 5"/><path d="M3 15h10a7 7 0 0 1 7 7"/>',
  arrow: '<path d="m15 18-6-6 6-6"/>',
  attach: '<path d="m8 12 6-6a4 4 0 0 1 6 6l-8 8a6 6 0 0 1-9-9l8-8"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/>'
  ,archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9m-10 4h6"/>'
  ,shield: '<path d="M12 2 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5l-8-3Z"/><path d="M12 8v5m0 3h.01"/>'
  ,ban: '<circle cx="12" cy="12" r="9"/><path d="M5.6 18.4 18.4 5.6"/>'
  ,forward: '<path d="m15 4 7 7-7 7v-4H8a6 6 0 0 0-6 6v-5a8 8 0 0 1 8-8h5V4Z"/>'
  ,move: '<path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="m10 13 2 2 3-4"/>'
  ,flag: '<path d="M5 22V3m0 1h14l-3 5 3 5H5"/>'
  ,clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6l4 2"/>'
  ,print: '<path d="M6 9V3h12v6M6 18H4V9h16v9h-2M6 15h12v6H6z"/>'
  ,undo: '<path d="M8 8 3 12l5 4"/><path d="M3 12h10a7 7 0 0 1 0 14"/>'
  ,check: '<path d="m4 12 5 5L20 6"/>'
  ,tag: '<path d="M3 11V4h8l10 10-7 7L3 11Z"/><circle cx="8" cy="8" r="1"/>'
  ,sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19"/>'
  ,pane: '<rect x="2" y="3" width="20" height="18" rx="2"/><path d="M9 3v18"/>'
  ,density: '<path d="M4 5h16M4 10h16M4 15h16M4 20h16"/>'
  ,zoom: '<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6M10 7v6m-3-3h6"/>'
  ,users: '<circle cx="8" cy="8" r="3"/><circle cx="17" cy="9" r="2"/><path d="M2 20v-2a6 6 0 0 1 12 0v2m2-6a5 5 0 0 1 6 5v1"/>'
  ,menu: '<path d="M3 6h18M3 12h18M3 18h18"/>'
  ,apps: '<path d="M4 4h3v3H4zM10.5 4h3v3h-3zM17 4h3v3h-3zM4 10.5h3v3H4zM10.5 10.5h3v3h-3zM17 10.5h3v3h-3zM4 17h3v3H4zM10.5 17h3v3h-3zM17 17h3v3h-3z"/>'
  ,star: '<path d="m12 2 3.1 6.3 7 .9-5.1 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5.1-5 7-.9L12 2Z"/>'
};
function icon(name, size = 18) { return `<svg class="icon" data-icon="${name}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.folder}</svg>`; }
function folderName(name) { const n = name.toLowerCase(); return n === 'inbox' ? 'Inbox' : n === 'sent' ? 'Sent' : n === 'trash' || n === 'deleted items' ? 'Trash' : n === 'junk' ? 'Spam' : name; }
function folderIcon(name) { const n = name.toLowerCase(); return n === 'inbox' ? 'inbox' : n === 'sent' ? 'sent' : n === 'drafts' ? 'compose' : n === 'trash' ? 'trash' : n === 'starred' ? 'star' : n === 'archive' ? 'archive' : 'folder'; }
function dateGroup(date) { const d = new Date(date), today = new Date(); if (d.toDateString() === today.toDateString()) return 'Today'; const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1); if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'; return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric' }); }
function shortDate(date) { const d = new Date(date); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
async function ensureFolders(client) {
  const folders = await client.list();
  const missing = ['Sent', 'Drafts', 'Trash', 'Junk', 'Archive'].filter(name => !folders.some(f => f.path.toLowerCase() === name.toLowerCase()));
  if (!missing.length) return folders;
  for (const name of missing) {
    try { await client.mailboxCreate(name); }
    catch (error) {
      if (!(await client.list()).some(f => f.path.toLowerCase() === name.toLowerCase())) throw error;
    }
  }
  return client.list();
}
// Sorting needs every UID in the folder, so very large folders keep plain
// newest-first pages.
const MAX_SORTED_MESSAGES = 30000;
async function withDetails(client, mail, view, rows) {
  if (!view.modern || !rows.length) return rows;
  const details = await messageDetails(client, mail.address, rows.map(row => row.uid));
  return rows.map(row => ({ ...row, details: details.get(row.uid) }));
}
async function searchPage(client, mail, folders, folder, view, pageSize) {
  const all = folder === 'All Mail', skip = view.search.everywhere ? ['drafts'] : ['drafts', 'junk', 'trash'];
  const places = folders.filter(entry => all ? !skip.includes(entry.path.toLowerCase()) && !entry.flags?.has('\\Noselect') : entry.path.toLowerCase() === folder.toLowerCase());
  const messages = [];
  let count = 0, paging = { page: 1, pages: 1 };
  for (const entry of places) {
    const lock = await client.getMailboxLock(entry.path, { readOnly: true });
    try {
      if (!client.mailbox.exists) continue;
      const uids = await searchUids(client, view.search, list => messageDetails(client, mail.address, list));
      count += uids.length;
      if (!all) paging = pageWindow(uids.length, pageSize, view.page);
      const shown = all ? uids.slice(0, pageSize) : uids.slice(Math.max(0, paging.from - 1), paging.to);
      if (shown.length) messages.push(...await withDetails(client, mail, view, await fetchBoundedEnvelopeRows(client, shown, { uid: true, sourceFolder: entry.path })));
    } finally { lock.release(); }
  }
  messages.sort((a, b) => new Date(b.internalDate || 0) - new Date(a.internalDate || 0));
  if (all) paging = { page: 1, pages: 1, from: count ? 1 : 0, to: Math.min(count, pageSize) };
  return { count, messages: budgetEnvelopeRows(messages.slice(0, pageSize)), paging };
}
async function modernFolderPage(client, mail, folder, view, pageSize) {
  const newest = list => [...(list || [])].sort((a, b) => b - a);
  let ids = newest(await client.search({ all: true }, { uid: true })), unreadCount = 0;
  if (view.category) {
    const recent = ids.slice(0, CATEGORY_SCAN);
    const details = await messageDetails(client, mail.address, recent);
    ids = recent.filter(uid => details.get(uid)?.category === view.category);
  } else if (view.unreadFirst && folder.toLowerCase() === 'inbox') {
    const unseen = new Set((await client.search({ seen: false }, { uid: true })) || []);
    unreadCount = ids.filter(uid => unseen.has(uid)).length;
    ids = [...ids.filter(uid => unseen.has(uid)), ...ids.filter(uid => !unseen.has(uid))];
  }
  const paging = pageWindow(ids.length, pageSize, view.page);
  const shown = ids.slice(Math.max(0, paging.from - 1), paging.to);
  const rows = shown.length ? await withDetails(client, mail, view, await fetchBoundedEnvelopeRows(client, shown, { uid: true })) : [];
  const byUid = new Map(rows.map(row => [row.uid, row]));
  return { count: ids.length, unreadCount, messages: budgetEnvelopeRows(shown.map(uid => byUid.get(uid)).filter(Boolean)), paging };
}
async function folderData(mail, folder, view = {}) {
  const pageSize = PAGE_SIZES.includes(view.pageSize) ? view.pageSize : 75;
  const recentSequences = count => pageWindow(count, pageSize, 1).sequences;
  return withImap(mail, async client => {
    const folders = await ensureFolders(client);
    const virtual = folder === 'Starred' || folder === 'All Mail';
    if (!virtual && !folders.some(f => f.path.toLowerCase() === folder.toLowerCase())) throw new Error('Folder not found');
    const unread = {};
    for (const entry of folders) {
      try { unread[entry.path.toLowerCase()] = (await client.status(entry.path, { unseen: true })).unseen || 0; }
      catch { unread[entry.path.toLowerCase()] = 0; }
    }
    if (view.search && folder !== 'Starred') return { folders, unread, search: view.search, ...await searchPage(client, mail, folders, folder, view, pageSize) };
    if (virtual) {
      const messages = [];
      let count = 0;
      for (const entry of folders.filter(item => !['junk', 'trash'].includes(item.path.toLowerCase()) && (folder === 'Starred' || item.path.toLowerCase() !== 'drafts'))) {
        const lock = await client.getMailboxLock(entry.path, { readOnly: true });
        try {
          if (folder === 'Starred') {
            const ids = await client.search({ flagged: true }, { uid: true });
            count += ids.length;
            if (ids.length) messages.push(...await withDetails(client, mail, view, await fetchBoundedEnvelopeRows(client, ids.slice(-pageSize), { uid: true, sourceFolder: entry.path })));
          } else {
            const exists = client.mailbox.exists;
            count += exists;
            if (exists) messages.push(...await withDetails(client, mail, view, await fetchBoundedEnvelopeRows(client, recentSequences(exists), { sourceFolder: entry.path })));
          }
        } finally { lock.release(); }
      }
      messages.sort((a, b) => new Date(b.internalDate || 0) - new Date(a.internalDate || 0));
      return { folders, count, unread, messages: budgetEnvelopeRows(messages.slice(0, pageSize)), paging: { page: 1, pages: 1 } };
    }
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const count = client.mailbox.exists;
      if (view.modern && count && count <= MAX_SORTED_MESSAGES) return { folders, unread, ...await modernFolderPage(client, mail, folder, view, pageSize) };
      const paging = pageWindow(count, pageSize, view.page);
      const messages = count ? await withDetails(client, mail, view, await fetchBoundedEnvelopeRows(client, paging.sequences)) : [];
      return { folders, count, unread, messages: budgetEnvelopeRows(messages.reverse()), paging };
    } finally { lock.release(); }
  }, ENVELOPE_IMAP_LIMITS);
}
function mailSearch(req, settings) { return settings?.layout === 'modern' && ['/mail', '/mail/list-updates'].includes(req.path) ? parseSearch(req.query) : null; }
function mailCategory(req, folder) { return !req.query.search && folder.toLowerCase() === 'inbox' && CATEGORIES.some(([id]) => id === req.query.category) ? req.query.category : ''; }
async function mailboxView(req, folder, mail = req.session.mail) {
  const settings = await loadMailboxSettings(mail.address);
  const data = await folderData(mail, folder, {
    pageSize: settings.pageSize, page: Number(req.query.page), modern: settings.layout === 'modern',
    unreadFirst: settings.template.order === 'unread', category: mailCategory(req, folder), search: mailSearch(req, settings)
  });
  data.settings = settings;
  return data;
}
function cleanComposeHtml(html) {
  return sanitizeHtml(String(html || ''), {
    allowedTags: ['p', 'div', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li', 'blockquote', 'a', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'code', 'hr'],
    allowedAttributes: { a: ['href'], '*': ['style'] },
    allowedSchemes: ['https', 'http', 'mailto'],
    allowedStyles: { '*': {
      'font-weight': [/^(?:normal|bold|[1-9]00)$/i],
      'font-size': [/^(?:[8-9]|[1-3][0-9]|4[0-8])px$/i],
      'font-family': [/^[a-z0-9"',\s-]{1,160}$/i],
      'font-style': [/^(?:normal|italic)$/i],
      'text-decoration': [/^(?:none|underline|line-through)$/i],
      'text-align': [/^(?:left|center|right|justify)$/i],
      'margin-top': [/^\d{1,2}px$/],
      'margin-right': [/^\d{1,2}px$/],
      'margin-bottom': [/^\d{1,2}px$/],
      'margin-left': [/^\d{1,2}px$/],
      'color': [/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i, /^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/i],
      'background-color': [/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i, /^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/i]
    } }
  });
}
function composeView(req, folder, compose, mail) {
  const existing = (compose.attachments || []).map((a, i) => `<label class="compose-file"><input type="checkbox" name="keepAttachment" value="${i}" checked><span>${icon('attach', 16)} ${esc(a.filename || `Attachment ${i + 1}`)}</span><small>${Math.ceil(a.size / 1024)} KB</small></label>`).join('');
  return `<div class="reader-top compose-header"><a class="compose-close" href="/mail" title="Close" aria-label="Close">${glyph('close', 18)}</a><div><p class="reader-kicker">${compose.draftUid ? 'Saved draft' : 'New message'}</p><h2>${compose.draftUid ? 'Edit draft' : 'Compose'}</h2></div></div>
    <form class="compose-form" method="post" action="/mail/send" enctype="multipart/form-data" data-composer>${csrfInput(req)}<input type="hidden" name="mailbox" value="${esc(mail.address)}"><input type="hidden" name="draftUid" value="${esc(compose.draftUid || '')}"><input type="hidden" name="forwardFolder" value="${esc(compose.forwardFolder || '')}"><input type="hidden" name="forwardUid" value="${esc(compose.forwardUid || '')}"><input type="hidden" name="bodyText"><input type="hidden" name="bodyHtml">
      <div class="compose-actions compose-actions-top"><button class="primary-action" type="submit">${icon('sent', 17)} Send</button><button class="tool-button" type="submit" formaction="/mail/draft">Save draft</button><button class="tool-button danger-tool" type="submit" formaction="/mail/draft/discard" data-discard-draft>${compose.draftUid ? 'Discard draft' : 'Discard'}</button><span class="compose-autosave-status" role="status" aria-live="polite" data-autosave-status>${compose.draftUid ? 'Draft saved' : ''}</span></div>
      <div class="compose-line"><span>From</span><strong>${esc(mail.address)}</strong></div>
      <label class="compose-line"><span>To</span><input name="to" type="text" autocomplete="off" value="${esc(compose.to || '')}" placeholder="name@example.com"></label>
      <label class="compose-line"><span>Cc</span><input name="cc" type="text" autocomplete="off" value="${esc(compose.cc || '')}" placeholder="Add carbon copy recipients"></label>
      <label class="compose-line"><span>Bcc</span><input name="bcc" type="text" autocomplete="off" value="${esc(compose.bcc || '')}" placeholder="Add private recipients"></label>
      <label class="compose-line"><span>Subject</span><input name="subject" value="${esc(compose.subject || '')}" maxlength="300" placeholder="Add a subject"></label>
      <div class="format-toolbar" role="toolbar" aria-label="Message formatting"><button type="button" data-format="bold" title="Bold"><b>B</b></button><button type="button" data-format="italic" title="Italic"><i>I</i></button><button type="button" data-format="underline" title="Underline"><u>U</u></button><span class="format-divider"></span><button type="button" data-format="insertUnorderedList" title="Bullet list">≡</button><button type="button" data-format="insertOrderedList" title="Numbered list">1.</button><button type="button" data-format="createLink" title="Insert link">Link</button><button type="button" data-format="formatBlock" data-value="blockquote" title="Quote">❞</button><span class="format-divider"></span><label class="attach-button">${icon('attach', 16)} Attach files<input type="file" name="attachments" multiple></label><small>Up to 3 files, 4 MB each</small></div>
      <div class="compose-editor" contenteditable="true" role="textbox" aria-label="Message body" data-placeholder="Write your message here…">${cleanComposeHtml(compose.html || (compose.text ? `<p>${esc(compose.text).replace(/\n/g, '<br>')}</p>` : ''))}</div>
      <div class="compose-files" aria-live="polite">${existing}</div><div class="compose-actions compose-actions-bottom"><button class="primary-action" type="submit">${icon('sent', 17)} Send message</button><button class="tool-button" type="submit" formaction="/mail/draft">Save draft</button></div>
    </form>`;
}
function messageControls(req, folder, data, selected) {
  const uid = selected.uid;
  const flagged = selected.mail._flags?.has('\\Flagged');
  const destinations = data.folders.filter(f => f.path.toLowerCase() !== folder.toLowerCase()).map(f => `<option value="${esc(f.path)}">${esc(folderName(f.path))}</option>`).join('');
  return `<form class="message-tools" method="post" action="/mail/action">${csrfInput(req)}<input type="hidden" name="folder" value="${esc(folder)}"><input type="hidden" name="uid" value="${uid}">
    ${folder.toLowerCase() === 'trash' || folder.toLowerCase() === 'junk' ? '<button name="action" value="inbox">Move to Inbox</button>' : '<button name="action" value="archive">Archive</button><button name="action" value="junk">Junk</button>'}
    <button name="action" value="unread">Mark unread</button><button name="action" value="${flagged ? 'unflag' : 'flag'}">${flagged ? 'Remove flag' : 'Flag'}</button>
    <label>Move to <select name="target">${destinations}</select></label><button name="action" value="move">Move</button></form>`;
}
function ribbonChrome(req, folder, data, selected) {
  const uid = selected?.uid;
  const canRespond = Boolean(selected && folder.toLowerCase() !== 'drafts');
  const disabled = (label, glyph, reason = 'Select a message first') => `<button class="ribbon-command" type="button" disabled title="${esc(reason)}">${icon(glyph, 24)}<span>${esc(label)}</span></button>`;
  const link = (label, glyph, href) => `<a class="ribbon-command" href="${href}">${icon(glyph, 24)}<span>${esc(label)}</span></a>`;
  const command = (label, glyph, action, endpoint = '/mail/action') => {
    if (!selected) return disabled(label, glyph);
    return `<form method="post" action="${endpoint}">${csrfInput(req)}<input type="hidden" name="folder" value="${esc(folder)}"><input type="hidden" name="uid" value="${uid}"><button class="ribbon-command" ${endpoint === '/mail/action' ? `name="action" value="${esc(action)}"` : ''}>${icon(glyph, 24)}<span>${esc(label)}</span></button></form>`;
  };
  const group = (name, items, extraClass = '') => `<section class="ribbon-group ${extraClass}" aria-label="${esc(name)}"><div class="ribbon-items">${items}</div><div class="ribbon-caption">${esc(name)}</div></section>`;
  const moveOptions = data.folders.filter(entry => entry.path.toLowerCase() !== folder.toLowerCase()).map(entry => `<option value="${esc(entry.path)}">${esc(folderName(entry.path))}</option>`).join('');
  const move = selected ? `<form class="ribbon-move" method="post" action="/mail/action">${csrfInput(req)}<input type="hidden" name="folder" value="${esc(folder)}"><input type="hidden" name="uid" value="${uid}"><button class="ribbon-command" name="action" value="move">${icon('move', 24)}<span>Move</span></button><select name="target" aria-label="Move to folder">${moveOptions}</select></form>` : disabled('Move', 'move');
  const flagged = selected?.mail._flags?.has('\\Flagged');
  const quickSteps = selected ? `<details class="ribbon-quick"><summary>${icon('check', 23)}<span>Quick steps</span></summary><form method="post" action="/mail/action">${csrfInput(req)}<input type="hidden" name="folder" value="${esc(folder)}"><input type="hidden" name="uid" value="${uid}"><button name="action" value="archive">Archive message</button>${folder.toLowerCase() === 'trash' ? '' : `<button name="action" value="${folder.toLowerCase() === 'junk' ? 'inbox' : 'junk'}">${folder.toLowerCase() === 'junk' ? 'Not Spam' : 'Spam'}</button>`}<button name="action" value="unread">Mark unread</button></form></details>` : disabled('Quick steps', 'check');
  const markAll = ['starred', 'all mail'].includes(folder.toLowerCase()) ? disabled('Mark all as read', 'check', 'Mark all as read is unavailable in this combined view') : `<form method="post" action="/mail/mark-all-read">${csrfInput(req)}<input type="hidden" name="folder" value="${esc(folder)}"><button class="ribbon-command">${icon('check', 24)}<span>Mark all<br>as read</span></button></form>`;
  const readUnread = selected ? `<form method="post" action="/mail/bulk">${csrfInput(req)}<input type="hidden" name="folder" value="${esc(folder)}"><input type="hidden" name="item" value="${esc(url(folder) + ':' + uid)}"><button class="ribbon-command" name="action" value="${selected.mail._flags?.has('\\Seen') ? 'unread' : 'read'}" title="${selected.mail._flags?.has('\\Seen') ? 'Mark unread' : 'Mark read'}">${icon('inbox', 24)}<span>Read /<br>Unread</span></button></form>` : disabled('Read / Unread', 'inbox');
  const sender = String(selected?.mail.from?.value?.[0]?.address || '').toLowerCase();
  const block = !bundled ? disabled('Block', 'shield', 'Sender blocking is not available with this mail server') : selected && validAddress(sender) && sender !== req.session.mail.address
    ? `<form method="post" action="/mail/settings/blocked">${csrfInput(req)}<input type="hidden" name="address" value="${esc(sender)}"><button class="ribbon-command" title="Send new mail from ${esc(sender)} to Spam">${icon('shield', 24)}<span>Block</span></button></form>`
    : disabled('Block', 'shield', selected ? 'This sender cannot be blocked' : 'Select a message first');
  const home = [
    group('New', link('New', 'compose', '/mail/compose'), 'ribbon-new'),
    group('Restore', (selected && folder.toLowerCase() === 'trash' ? command('Restore', 'undo', 'inbox') : disabled('Restore', 'undo', 'Select a message in Trash to restore it')) + disabled('Restore all', 'undo', 'Restore all is not available'), 'ribbon-restore'),
    group('Delete', disabled('Stop ignoring', 'ban', 'Conversation ignoring is not available') + block + command('Delete', 'trash', '', '/mail/delete') + command('Archive', 'archive', 'archive'), 'ribbon-delete'),
    group('Report', (folder.toLowerCase() === 'trash' || folder.toLowerCase() === 'junk' ? disabled('Report junk', 'ban', folder.toLowerCase() === 'trash' ? 'Move this message out of Trash first' : 'This message is already in Spam') : command('Report junk', 'ban', 'junk')) + disabled('Report phishing', 'shield', 'Phishing reporting is not configured'), 'ribbon-report'),
    group('Respond', (canRespond ? link('Reply', 'reply', `/mail/compose?mode=reply&folder=${url(folder)}&uid=${uid}`) : disabled('Reply', 'reply')) + (canRespond ? link('Reply all', 'reply', `/mail/compose?mode=replyall&folder=${url(folder)}&uid=${uid}`) : disabled('Reply all', 'reply')) + (canRespond ? link('Forward', 'forward', `/mail/compose?mode=forward&folder=${url(folder)}&uid=${uid}`) : disabled('Forward', 'forward')) + disabled('Meeting', 'users', 'Calendar is not available'), 'ribbon-respond'),
    group('Move', disabled('Sweep', 'archive', 'Sweep rules are not available') + move + (bundled ? link('Rules', 'folder', '/mail/settings?tab=filters') : disabled('Rules', 'folder', 'Mailbox rules are not available with this mail server')), 'ribbon-move-group'),
    group('Quick steps', quickSteps, 'ribbon-quick-group'),
    group('Tags', readUnread + disabled('Categorize', 'tag', 'Categories are not available') + command(flagged ? 'Unflag' : 'Flag', 'flag', flagged ? 'unflag' : 'flag') + disabled('Snooze', 'clock', 'Snooze is not available') + disabled('Policy', 'shield', 'Retention policies require an organization service'), 'ribbon-tags'),
    group('Print', selected ? `<button class="ribbon-command" type="button" data-print-message>${icon('print', 24)}<span>Print</span></button>` : disabled('Print', 'print')),
    group('Add-ins', disabled('More apps', 'apps', 'No additional apps are connected')),
    group('Find', disabled('Discover groups', 'users', 'Groups require an organization service')),
    group('Undo', disabled('Undo', 'undo', 'Undo is not available'))
  ].join('');
  const view = [
    group('Settings', link('View settings', 'settings', '/mail/settings')),
    group('Messages', disabled('Conversations', 'inbox', 'Conversation grouping is not available') + disabled('Message preview', 'density', 'Body previews are not available') + markAll + `<button class="ribbon-command" type="button" data-view-action="zoom" title="Increase the mail view size">${icon('zoom', 24)}<span>Zoom</span></button>`),
    group('Layout', `<button class="ribbon-command" type="button" data-view-action="light" title="Toggle the light reading pane">${icon('sun', 24)}<span>Light pane</span></button>` + link('Sync', 'refresh', `/mail?folder=${url(folder)}`) + `<button class="ribbon-command" type="button" data-view-action="ribbon">${icon('menu', 24)}<span>Ribbon</span></button>` + `<button class="ribbon-command" type="button" data-view-action="folderPane">${icon('pane', 24)}<span>Folder pane</span></button>` + `<button class="ribbon-command" type="button" data-view-action="readingPane">${icon('pane', 24)}<span>Reading pane</span></button>` + disabled('My day', 'clock', 'Calendar is not available') + `<button class="ribbon-command" type="button" data-view-action="density">${icon('density', 24)}<span>Density</span></button>`),
    group('Reader', disabled('Immersive reader', 'inbox', 'Immersive reader is not available'))
  ].join('');
  const fileMenu = `<details class="ribbon-file"><summary>File</summary><div><a href="/mail/settings">Settings</a><a href="/admin/login">Administration</a><form method="post" action="/mail/logout">${csrfInput(req)}<button>Sign out</button></form></div></details>`;
  return `<div class="mail-tabs"><button type="button" class="ribbon-pane-toggle" aria-controls="mail-folders" data-view-action="folderPane" aria-label="Toggle folder pane">${icon('menu', 17)}</button>${fileMenu}<button type="button" data-ribbon-tab="home" class="active">Home</button><button type="button" data-ribbon-tab="view">View</button><a href="/mail/help">Help</a></div><div class="mail-ribbon"><div class="mail-ribbon-panel" data-ribbon-panel="home">${home}</div><div class="mail-ribbon-panel" data-ribbon-panel="view" hidden>${view}</div></div>`;
}
function accountUnreadBadge(address, unread = 0) {
  const count = Number(unread) || 0;
  return `<span class="account-unread" data-account-unread="${esc(address)}" aria-label="${count} unread messages"${count ? '' : ' hidden'}>${count > 99 ? '99+' : count || ''}</span>`;
}
function accountSwitcher(req, currentUnread = 0, settings = null) {
  const current = req.session.mail.address;
  const otherAccounts = Object.values(req.session.mailAccounts || {}).filter(account => account.address !== current);
  const signedIn = otherAccounts.map(account => `<form method="post" action="/mail/switch" data-session-address="${esc(account.address)}">${csrfInput(req)}<input type="hidden" name="address" value="${esc(account.address)}"><button class="account-row" type="submit"><span class="account-avatar small">${esc(account.address[0].toUpperCase())}</span><span class="account-copy"><strong>${esc(account.address)}</strong><small>Switch to this mailbox</small></span>${accountUnreadBadge(account.address)}</button></form>`).join('');
  return `<div class="top-account">${settings?.layout === 'modern' ? modernTopIcons({ esc, links: settings.links }) : ''}<a class="top-settings" href="/mail/settings" title="View settings" aria-label="View settings">${icon('settings', 18)}</a><details class="account-switcher"><summary title="Switch mailbox" aria-label="Open account menu"><span class="account-avatar small">${esc(current[0].toUpperCase())}</span></summary><div class="account-popover"><div class="account-popover-head"><strong>Mailboxes</strong><button type="button" data-close-account aria-label="Close account menu">×</button></div><div class="account-current"><span class="account-avatar">${esc(current[0].toUpperCase())}</span><span class="account-copy"><strong>${esc(current)}</strong><small>Current mailbox</small></span>${accountUnreadBadge(current, currentUnread)}</div><div class="account-list" data-signed-in-accounts>${signedIn ? `<div class="account-list-title">Signed in</div>${signedIn}` : ''}</div><div class="account-list" data-remembered-accounts></div>${settings?.layout === 'modern' ? '<a class="account-action" href="/mail/settings?tab=security">Manage this mailbox</a>' : ''}<a class="account-action" href="/mail/login?add=1"><span class="account-action-icon">+</span>Add another account</a><form method="post" action="/mail/logout">${csrfInput(req)}<button class="account-action" type="submit">Sign out of this mailbox</button></form><form method="post" action="/mail/logout-all">${csrfInput(req)}<button class="account-action" type="submit">Sign out of all accounts</button></form></div></details></div>`;
}
function modernSnapshot(req, folder, data, messages, query, selectedUid) {
  const paging = data.paging || { page: 1, pages: 1 };
  const category = mailCategory(req, folder);
  const extra = data.search ? `&back=${url(`folder=${url(data.search.everywhere ? 'Everywhere' : folder)}${searchQuery(data.search)}${paging.page > 1 ? `&page=${paging.page}` : ''}`)}` : `${query ? `&q=${url(query)}` : ''}${paging.page > 1 ? `&page=${paging.page}` : ''}${category ? `&category=${category}` : ''}`;
  const total = data.unreadCount || 0, from = paging.from || 1, number = value => value.toLocaleString('en-US');
  const split = !query && total > 0;
  const list = [];
  let section = '';
  messages.forEach((m, index) => {
    const next = split ? from + index <= total ? 'unread' : 'rest' : '';
    if (next !== section) {
      const last = from + messages.length - 1;
      list.push(next === 'unread'
        ? modernSection('Unread', `${number(from)}–${number(Math.min(last, total))} of ${number(total)}`, 'unread')
        : modernSection('Everything else', `${number(Math.max(1, from - total))}–${number(last - total)} of ${number(data.count - total)}`, 'rest'));
      section = next;
    }
    const sender = m.envelope?.from?.[0] || {}, sourceFolder = m.sourceFolder || folder, item = esc(url(sourceFolder) + ':' + m.uid), details = m.details || {};
    const flagged = m.flags?.has('\\Flagged'), unread = !m.flags?.has('\\Seen'), draft = sourceFolder.toLowerCase() === 'drafts';
    const name = draft ? 'Draft' : sender.name || sender.address || 'Unknown sender', subject = m.envelope?.subject || '(no subject)', date = m.internalDate || Date.now();
    const fields = `${csrfInput(req)}<input type="hidden" name="folder" value="${esc(sourceFolder)}">`;
    const starLabel = flagged ? 'Remove star' : 'Star message';
    const star = `<form class="row-star" method="post" action="/mail/action">${fields}<input type="hidden" name="uid" value="${m.uid}"><button name="action" value="${flagged ? 'unflag' : 'flag'}" title="${starLabel}" aria-label="${starLabel}" class="${flagged ? 'is-starred' : ''}">${glyph('star')}</button></form>`;
    const quick = (value, label, icon) => `<button name="action" value="${value}" title="${label}" aria-label="${label}">${glyph(icon)}</button>`;
    const actions = `<form class="row-actions" method="post" action="/mail/bulk">${fields}<input type="hidden" name="item" value="${item}">${quick('archive', 'Archive', 'archive')}${quick('delete', 'Delete', 'trash')}${unread ? quick('read', 'Mark as read', 'read') : quick('unread', 'Mark as unread', 'unread')}</form>`;
    const row = modernRow({
      sender: name, subject, snippet: details.snippet, category: details.category, attachments: details.attachments, important: details.important, unread,
      selected: m.uid === selectedUid && sourceFolder === folder, time: shortDate(date), iso: new Date(date).toISOString(),
      href: draft ? `/mail/compose?draft=${m.uid}` : `/mail/message?folder=${url(sourceFolder)}&uid=${m.uid}${extra}`
    }, { esc, star });
    list.push(`<div class="message-item${unread ? ' is-unread' : ''}"${next ? ` data-section="${next}"` : ''}><input class="message-select" type="checkbox" name="item" value="${item}" form="bulk-form" data-message-select aria-label="Select ${esc(subject)} from ${esc(name)}">${row}${actions}</div>`);
  });
  const empty = data.search ? 'No messages matched your search.' : query ? 'No recent messages match your search.' : category ? `Nothing here in your ${CATEGORY_SCAN} most recent messages.` : 'Nothing in this folder yet.';
  const count = query ? `${messages.length} matching recent messages` : messages.length && paging.from ? `${number(paging.from)}–${number(paging.to)} of ${number(data.count)}` : `${number(data.count)} messages`;
  return { rows: list.join('') || `<div class="list-empty">${empty}</div>`, count, unread: data.unread };
}
function listSnapshot(req, folder, data, query, selectedUid) {
  if (data.search) query = '';
  const messages = query ? data.messages.filter(m => `${m.envelope?.subject || ''} ${addressText(m.envelope?.from)}`.toLowerCase().includes(query.toLowerCase())) : data.messages;
  if (data.settings?.layout === 'modern') return modernSnapshot(req, folder, data, messages, query, selectedUid);
  const list = [];
  let group = '';
  const paging = data.paging || { page: 1, pages: 1 };
  const pageParam = paging.page > 1 ? `&page=${paging.page}` : '';
  for (const m of messages) {
    const nextGroup = dateGroup(m.internalDate || Date.now());
    if (nextGroup !== group) { list.push(`<div class="date-group">${esc(nextGroup)}</div>`); group = nextGroup; }
    const from = m.envelope?.from?.[0] || {};
    const sender = from.name || from.address || 'Unknown sender';
    const initials = sender.trim().slice(0, 2).toUpperCase();
    const hue = [...sender].reduce((n, c) => n + c.charCodeAt(0), 0) % 360;
    const sourceFolder = m.sourceFolder || folder;
    const flagged = m.flags?.has('\\Flagged');
    const messageHref = sourceFolder.toLowerCase() === 'drafts' ? `/mail/compose?draft=${m.uid}` : `/mail/message?folder=${url(sourceFolder)}&uid=${m.uid}${query ? `&q=${url(query)}` : ''}${pageParam}`;
    list.push(`<div class="message-item"><input class="message-select" type="checkbox" name="item" value="${esc(url(sourceFolder) + ':' + m.uid)}" form="bulk-form" data-message-select aria-label="Select ${esc(m.envelope?.subject || 'message')} from ${esc(sender)}"><form class="row-star" method="post" action="/mail/action">${csrfInput(req)}<input type="hidden" name="folder" value="${esc(sourceFolder)}"><input type="hidden" name="uid" value="${m.uid}"><button name="action" value="${flagged ? 'unflag' : 'flag'}" title="${flagged ? 'Remove star' : 'Star message'}" aria-label="${flagged ? 'Remove star' : 'Star message'}" class="${flagged ? 'is-starred' : ''}">${icon('star', 17)}</button></form><a class="message-row${m.uid === selectedUid && sourceFolder === folder ? ' selected' : ''}${m.flags?.has('\\Seen') ? '' : ' unread'}" href="${messageHref}"><span class="avatar" style="--avatar-hue:${hue}">${esc(initials)}</span><span class="message-copy"><span class="message-top"><strong>${esc(sender)}</strong><time datetime="${esc(new Date(m.internalDate || Date.now()).toISOString())}">${esc(shortDate(m.internalDate || Date.now()))}</time></span><span class="message-subject">${esc(m.envelope?.subject || '(no subject)')}</span><span class="message-preview">${esc(from.address || 'Message') }</span></span></a></div>`);
  }
  const rows = list.join('') || `<div class="list-empty">${query ? 'No recent messages match your search.' : 'Nothing in this folder yet.'}</div>`;
  const count = query ? `${messages.length} matching recent messages` : paging.pages > 1 ? `${paging.from}–${paging.to} of ${data.count} messages` : `${data.count} messages`;
  return { rows, count, unread: data.unread };
}
function folderActionControls(req, trashPath) {
  const fields = csrfInput(req) + `<input type="hidden" name="mailbox" value="${esc(req.session.mail.address)}"><input type="hidden" name="folder">`;
  return `<div id="folder-action-menu" role="menu" aria-label="Folder options" hidden>
    <a role="menuitem" tabindex="-1" data-folder-open target="_blank" rel="noopener">Open in new tab</a>
    <button type="submit" form="folder-read-form" role="menuitem" tabindex="-1">Mark all as read</button>
    <button type="button" role="menuitem" tabindex="-1" data-folder-empty>Empty folder…</button>
  </div>
  <form id="folder-read-form" method="post" action="/mail/mark-all-read" hidden>${fields}</form>
  <dialog id="folder-empty-dialog" aria-labelledby="folder-empty-title" aria-describedby="folder-empty-status">
    <form method="post" action="/mail/folders/empty" data-trash-path="${esc(trashPath || 'Trash')}">${fields}<input type="hidden" name="token">
      <h2 id="folder-empty-title">Empty folder?</h2>
      <p id="folder-empty-status" aria-live="polite"></p>
      <div class="folder-dialog-actions"><button type="button" data-folder-cancel autofocus>Cancel</button><button type="submit" disabled>Move to Trash</button></div>
    </form>
  </dialog>`;
}
function mailWorkspace(req, folder, data, selected = null, compose = null, settingsView = null, composeMail = req.session.mail) {
  let query = String(req.query.q || '').slice(0, 100).trim();
  const snapshot = listSnapshot(req, folder, data, query, selected?.uid);
  if (data.search) query = '';
  const modern = data.settings?.layout === 'modern', category = mailCategory(req, folder);
  const standardFolders = ['INBOX', 'Sent', 'Drafts', 'Archive', 'Junk', 'Trash'];
  const trashPath = trashFolder(data.folders)?.path;
  const entries = new Map(data.folders.map(entry => [entry.path, entry]));
  const folderLink = requestedName => {
    const entry = entries.get(requestedName) || (standardFolders.includes(requestedName) && data.folders.find(item => item.path.toLowerCase() === requestedName.toLowerCase()));
    const name = entry?.path || requestedName;
    const virtual = name === 'Starred' || name === 'All Mail' || ['\\All', '\\Flagged'].includes(entry?.specialUse) || entry?.flags?.has('\\Noselect');
    const active = !settingsView && !category && name.toLowerCase() === folder.toLowerCase();
    const label = esc(folderName(name));
    const unread = data.unread[name.toLowerCase()];
    return `<div class="folder-row${active ? ' current-folder' : ''}"><a class="folder-link${active ? ' active' : ''}" href="/mail?folder=${url(name)}" aria-label="${label}"${active ? ' aria-current="page"' : ''}>${modern ? modernFolderGlyph(name) : icon(folderIcon(name), 18)}<span>${label}</span>${unread ? `<small>${unread}</small>` : ''}</a>
      <button type="button" class="folder-options" data-folder-options="${esc(name)}" data-folder-label="${label}"${virtual ? ' data-folder-view' : ''}${name === trashPath ? ' data-is-trash' : ''} aria-label="Options for ${label}" title="Options for ${label}" aria-controls="folder-action-menu" aria-haspopup="menu" aria-expanded="false">•••</button></div>`;
  };
  const primaryLinks = ['INBOX', 'All Mail', 'Starred', 'Sent', 'Drafts'].map(folderLink).join('');
  const moreLinks = ['Archive', 'Junk', 'Trash'].map(folderLink).join('');
  const customLinks = data.folders.filter(entry => !standardFolders.some(name => name.toLowerCase() === entry.path.toLowerCase())).map(entry => folderLink(entry.path)).join('');
  const bulkToolbar = `<form id="bulk-form" class="bulk-toolbar" method="post" action="/mail/bulk" data-bulk-form>${csrfInput(req)}<input type="hidden" name="folder" value="${esc(folder)}"><label class="select-all-label" title="Select all shown messages"><input type="checkbox" data-select-all aria-label="Select all shown messages"></label><span class="bulk-count" data-selected-count>0 selected</span><div class="bulk-actions"><button name="action" value="archive" title="Archive selected" aria-label="Archive selected" disabled>${icon('archive', 17)}</button><button name="action" value="delete" title="Delete selected" aria-label="Delete selected" disabled>${icon('trash', 17)}</button><button name="action" value="read" title="Mark selected as read" aria-label="Mark selected as read" disabled>${icon('check', 17)}</button><button name="action" value="unread" title="Mark selected as unread" aria-label="Mark selected as unread" disabled>${icon('inbox', 17)}</button><button name="action" value="junk" title="Move selected to Spam" aria-label="Move selected to Spam" disabled>${icon('ban', 17)}</button><button name="action" value="flag" title="Star selected" aria-label="Star selected" disabled>${icon('star', 17)}</button></div></form>`;
  const paging = data.paging || { page: 1, pages: 1 };
  const pageLink = (label, page, rel) => page >= 1 && page <= paging.pages ? `<a rel="${rel}" href="/mail?folder=${url(folder)}${page > 1 ? `&page=${page}` : ''}">${label}</a>` : `<span aria-disabled="true">${label}</span>`;
  const pager = paging.pages > 1 && !query ? `<nav class="list-pager" aria-label="Message pages">${pageLink('‹ Newer', paging.page - 1, 'prev')}<span>Page ${paging.page} of ${paging.pages}</span>${pageLink('Older ›', paging.page + 1, 'next')}</nav>` : '';
  const pageHref = page => `/mail?folder=${url(data.search?.everywhere ? 'Everywhere' : folder)}${searchQuery(data.search)}${category ? `&category=${category}` : ''}${page > 1 ? `&page=${page}` : ''}`;
  const name = folder.toLowerCase();
  const listHtml = modern ? `<section class="mail-list" data-mail-folder="${esc(folder)}" data-category="${category}"${data.search ? ' data-search-results' : ''} data-page="${paging.page}" data-selected-uid="${selected?.uid || ''}">${modernToolbar({ csrf: csrfInput(req), folder, esc, url, paging: { page: paging.page, pages: query ? 1 : paging.pages, label: snapshot.count }, junk: name === 'junk', trash: name === 'trash', pageHref })}<div class="list-scroll">${snapshot.rows}</div></section>` : `<section class="mail-list" data-mail-folder="${esc(folder)}" data-page="${paging.page}" data-selected-uid="${selected?.uid || ''}"><div class="list-heading"><div><h1>${esc(folderName(folder))}</h1><span data-message-count>${snapshot.count}</span></div><a class="icon-button" href="/mail?folder=${url(folder)}" title="Refresh">${icon('refresh')}</a></div>${bulkToolbar}<div class="list-scroll">${snapshot.rows}</div>${pager}</section>`;
  const sidebar = modern ? modernSidebar({ csrf: csrfInput(req), folderLink, folder, category, customLinks, aiActive: settingsView?.id === 'ai' }) : `<aside id="mail-folders" class="mail-sidebar"><a class="sidebar-compose" href="/mail/compose">${icon('compose', 19)}<span>Compose</span></a><nav class="folder-nav primary-folders">${primaryLinks}</nav><details class="sidebar-more" ${['archive', 'junk', 'trash'].includes(folder.toLowerCase()) ? 'open' : ''}><summary>${icon('menu', 17)}<span>More</span></summary><nav class="folder-nav">${moreLinks}</nav></details><div class="sidebar-labels-head"><strong>Labels</strong><details class="label-create"><summary title="Create label" aria-label="Create label">+</summary><form method="post" action="/mail/folders">${csrfInput(req)}<label>New label<input name="name" maxlength="40" required placeholder="Project name"></label><button type="submit">Create</button></form></details></div><nav class="folder-nav label-nav">${customLinks || '<p class="label-empty">No labels yet</p>'}</nav><div class="sidebar-bottom"><a href="/mail/settings">${icon('settings', 17)} Settings</a>${req.session.admin ? `<a href="/admin">${icon('settings', 17)} Administration</a>` : ''}<form method="post" action="/mail/logout">${csrfInput(req)}<button>${icon('arrow', 17)} Sign out</button></form></div></aside>`;
  let reader;
  if (compose) {
    reader = composeView(req, folder, compose, composeMail);
  } else if (selected) {
    const m = selected.mail;
    const attachments = m.attachments.map((a, i) => `<a class="attachment" href="/mail/attachment?folder=${url(folder)}&uid=${selected.uid}&index=${i}">${icon('attach', 17)} <span>${esc(a.filename || `Attachment ${i + 1}`)}</span><small>${Math.ceil(a.size / 1024)} KB</small></a>`).join('');
    const replyTo = (m.from?.value || [])[0]?.address || '';
    const alwaysImages = data.settings?.images === 'always';
    const imagesShown = req.query.images === '1' || (alwaysImages && req.query.images !== '0');
    const imageNotice = imagesShown ? `External images are shown for this message. <a href="/mail/message?folder=${url(folder)}&uid=${selected.uid}${alwaysImages ? '&images=0' : ''}">Hide images</a>` : `External images are hidden for this message. <a href="/mail/message?folder=${url(folder)}&uid=${selected.uid}&images=1">Show images</a>`;
    const content = m.html ? `<div class="html-message"><div class="image-notice">${imageNotice}</div><iframe title="Message content" sandbox="allow-popups" referrerpolicy="no-referrer" src="/mail/render?folder=${url(folder)}&uid=${selected.uid}${imagesShown ? '&images=1' : ''}"></iframe></div>` : `<div class="reader-text">${esc(m.text || '')}</div>`;
    const messageUrl = `folder=${url(folder)}&uid=${selected.uid}`;
    const replyUrl = `/mail/compose?mode=reply&${messageUrl}`;
    const forwardUrl = `/mail/compose?mode=forward&${messageUrl}`;
    const replyAll = data.settings?.replyDefault === 'replyall';
    const quickReplyUrl = replyAll ? `/mail/compose?mode=replyall&${messageUrl}` : replyUrl;
    const quickReplyLabel = replyAll ? 'Reply all' : 'Reply';
    const flagged = m._flags?.has('\\Flagged');
    const messageAction = (label, action, endpoint = '/mail/action', glyph = '') => `<form method="post" action="${endpoint}">${csrfInput(req)}<input type="hidden" name="folder" value="${esc(folder)}"><input type="hidden" name="uid" value="${selected.uid}"><button${endpoint === '/mail/action' ? ` name="action" value="${action}"` : ''}${glyph ? ` aria-label="${label}" title="${label}"` : ''}>${glyph ? icon(glyph, 17) : label}</button></form>`;
    const detailRow = (label, value) => value ? `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>` : '';
    const senderDetails = `<details class="sender-details"><summary aria-label="Show message details">To ${esc(addressText(m.to?.value) || req.session.mail.address)} <span aria-hidden="true">⌄</span></summary><dl>${detailRow('From', addressText(m.from?.value))}${detailRow('To', addressText(m.to?.value))}${detailRow('Cc', addressText(m.cc?.value))}${detailRow('Bcc', addressText(m.bcc?.value))}${detailRow('Reply to', addressText(m.replyTo?.value))}${detailRow('Date', m.date?.toLocaleString())}${detailRow('Subject', m.subject || '(no subject)')}${detailRow('Message ID', m.messageId)}</dl></details>`;
    const moreActions = `<details class="message-more"><summary aria-label="More message actions" title="More message actions">•••</summary><div class="message-more-list"><a href="${replyUrl}">Reply</a><a href="${forwardUrl}">Forward</a>${messageAction('Delete', '', '/mail/delete')}${messageAction('Mark as unread', 'unread')}${folder.toLowerCase() === 'junk' || folder.toLowerCase() === 'trash' ? messageAction('Move to Inbox', 'inbox') : messageAction('Report spam', 'junk')}<button type="button" data-print-message>Print</button><a href="/mail/original?${messageUrl}&download=1">Download message</a><a href="/mail/original?${messageUrl}" target="_blank" rel="noopener">Show original</a></div></details>`;
    const senderLine = `<div class="sender-line"><span class="avatar large" style="--avatar-hue:${[...replyTo].reduce((n,c)=>n+c.charCodeAt(0),0)%360}">${esc((m.from?.value?.[0]?.name || replyTo || '?').slice(0,2).toUpperCase())}</span><div class="sender-meta"><strong>${esc(addressText(m.from?.value))}</strong>${senderDetails}</div><div class="sender-right"><time>${esc(m.date?.toLocaleString() || '')}</time>${messageAction(flagged ? 'Unstar' : 'Star', flagged ? 'unflag' : 'flag', '/mail/action', 'star')}<a href="${quickReplyUrl}" aria-label="${quickReplyLabel}" title="${quickReplyLabel}">${icon('reply', 17)}</a>${moreActions}</div></div>`;
    const footer = `<div class="reader-footer"><a href="${quickReplyUrl}">${icon('reply', 17)} ${quickReplyLabel}</a><a href="${forwardUrl}">${icon('forward', 17)} Forward</a></div>`;
    const modernMessage = () => {
      const index = data.messages.findIndex(row => row.uid === selected.uid && (row.sourceFolder || folder) === folder);
      const page = data.paging?.page || 1, pages = data.paging?.pages || 1;
      const step = row => row && `/mail/message?folder=${url(row.sourceFolder || folder)}&uid=${row.uid}${category ? `&category=${category}` : ''}${page > 1 ? `&page=${page}` : ''}`;
      const place = index < 0 ? '' : `${((data.paging?.from || 1) + index).toLocaleString('en-US')} of ${data.count.toLocaleString('en-US')}`;
      const back = searchBack(req.query.back);
      const kind = CATEGORIES.find(([id]) => id === data.messages[index]?.details?.category);
      return modernReader({
        esc, url, csrf: csrfInput(req), folder, folderLabel: folderName(folder), uid: selected.uid, mail: m, flagged, content, messageUrl, serverFilters: bundled,
        attachments: attachments ? `<div class="attachments">${attachments}</div>` : '', category: name === 'inbox' && kind ? { id: kind[0], label: kind[1] } : null,
        backHref: back || pageHref(page), destinations: data.folders.filter(f => f.path.toLowerCase() !== name).map(f => ({ path: f.path, label: folderName(f.path) })), me: req.session.mail.address.toLowerCase(),
        position: back ? '' : place, newer: index > 0 ? step(data.messages[index - 1]) : index === 0 && page > 1 ? pageHref(page - 1) : '',
        older: index >= 0 && index < data.messages.length - 1 ? step(data.messages[index + 1]) : index >= 0 && page < pages ? pageHref(page + 1) : ''
      });
    };
    if (modern) reader = modernMessage();
    else reader = `<div class="reader-top"><a class="mobile-back" href="/mail?folder=${url(folder)}">${icon('arrow', 17)} Back to ${esc(folderName(folder))}</a><p class="reader-kicker">${esc(folderName(folder))}</p><h2>${esc(m.subject || '(no subject)')}</h2><div class="reader-actions">${folder.toLowerCase() === 'drafts' ? `<a class="tool-button" href="/mail/compose?draft=${selected.uid}">${icon('compose', 17)} Edit draft</a>` : `<a class="tool-button" href="${replyUrl}">${icon('reply', 17)} Reply</a><a class="tool-button" href="/mail/compose?mode=replyall&${messageUrl}">Reply all</a><a class="tool-button" href="${forwardUrl}">Forward</a>`}<form method="post" action="/mail/delete">${csrfInput(req)}<input type="hidden" name="folder" value="${esc(folder)}"><input type="hidden" name="uid" value="${selected.uid}"><button class="tool-button danger-tool">${icon('trash', 17)} Delete</button></form></div></div>${messageControls(req, folder, data, selected)}${senderLine}${attachments ? `<div class="attachments">${attachments}</div>` : ''}${content}${footer}`;
  } else {
    reader = `<div class="reader-empty"><div class="empty-art"><div class="empty-letter"></div><div class="empty-envelope"></div></div><h2>Select a message to read</h2><p>Choose an email from the list, or start a new one.</p><a class="empty-compose" href="/mail/compose">${icon('compose', 17)} New message</a></div>`;
  }
  if (selected && req.path === '/mail/message' && !selected.mail._flags?.has('\\Seen')) reader = `<span hidden data-mark-read data-folder="${esc(folder)}" data-uid="${selected.uid}" data-mailbox="${esc(req.session.mail.address)}" data-csrf="${esc(req.session.csrf)}"></span>` + reader;
  const notice = req.query.message && !settingsView ? `<div class="mail-notice">${esc(String(req.query.message).slice(0, 180))}</div>` : '';
  const toolbar = modern ? '' : ribbonChrome(req, folder, data, selected);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#101115"><link rel="icon" href="/site-logo"><title>${esc(settingsView ? settingsView.title || 'Settings' : compose ? 'Compose' : selected?.mail.subject || folderName(folder))} · ${esc(config.name)}</title><link rel="stylesheet" href="/app.css?v=20261219-themes1"><link rel="stylesheet" href="/preferences.css?v=20261219-themes1"><link rel="stylesheet" href="/settings.css?v=20261219-inline1"><link rel="stylesheet" href="/ribbon.css?v=20261219-themes1"><link rel="stylesheet" href="/accounts.css?v=20261219-themes1"><link rel="stylesheet" href="/mail-list.css?v=20261219-themes1">${compose ? '<link rel="stylesheet" href="/composer.css?v=20261211-composescroll2">' : ''}<link rel="stylesheet" href="/message-view.css?v=20261219-themes1"><link rel="stylesheet" href="/brand.css"><link id="mailbox-theme" rel="stylesheet" href="/mailbox-theme.css?v=${esc([data.settings.theme, data.settings.layout, data.settings.photo, data.settings.template.accent.slice(1)].join('-'))}">${modern || settingsView ? '<link rel="stylesheet" href="/modern.css?v=20261219-search1">' : ''}</head><body class="work-body${selected || compose ? ' has-reader' : ''}${settingsView ? ' settings-open' : ''}${compose ? ' is-composing' : ''}" data-layout="${data.settings.layout}" data-theme-kind="${activeTheme(data.settings)?.kind || 'default'}"${modern ? ` style='${templateStyle(data.settings.template)}'${templateData(data.settings.template)}` : ''} data-mailbox="${esc(req.session.mail.address)}" data-site-name="${esc(config.name)}"><div class="mail-app"><header class="mail-topbar">${modern ? menuButton : ''}<a class="brand" href="/mail"><img src="/site-logo" alt=""><span>${esc(config.name)}</span></a>${modern ? searchForm({ esc, search: data.search, folder, folders: data.folders.map(entry => entry.path), folderName, serverFilters: bundled }) : `<form class="mail-search" method="get" action="/mail">${icon('search', 19)}<input type="hidden" name="folder" value="${esc(folder)}"><input name="q" value="${esc(query)}" placeholder="Search recent messages" aria-label="Search recent messages"></form>`}${accountSwitcher(req, data.unread.inbox || 0, data.settings)}</header>${toolbar}${notice}<div class="mail-columns">${sidebar}${settingsView?.page ? settingsView.page : settingsView ? renderSettingsPage({ ...settingsView, filterFill: req.query, aiState: { connected: bridgeConnected(ownerId(req.session.mail.address)), models: aiModels.get(req.session.mail.address.toLowerCase()) }, serverOptions: bundled, endpoints: mailAppEndpoints(), siteName: config.name, mailbox: req.session.mail.address, csrf: csrfInput(req), settings: data.settings, folders: data.folders.map(entry => entry.path), folderName, message: req.query.message }) : `${listHtml}<section class="reader-pane">${reader}</section>`}${modern ? modernRail() : ''}</div></div>${folderActionControls(req, trashPath)}<script src="/preferences.js?v=20261219-settings1" defer></script><script src="/settings.js?v=20261219-settings1" defer></script><script src="/theme-picker.js?v=20261219-connect1" defer></script><script src="/ribbon.js?v=20261212-messageview1" defer></script><script src="/accounts.js?v=20261212-accountunread1" defer></script><script src="/webauthn-browser.js" defer></script><script src="/passkey-settings.js?v=20261126-passkeys1" defer></script><script src="/folder-actions.js?v=20261127" defer></script><script src="/mail-list.js?v=20261219-search1" defer></script><script src="/mail-alerts.js?v=20261219-settings1" defer></script><script src="/shortcuts.js?v=20261219-settings1" defer></script>${compose ? '<script src="/composer.js?v=20261211-autosave2" defer></script>' : ''}<script src="/offline.js?v=20261219-themes1" defer></script></body></html>`;
}
app.get('/mail', requireMail, async (req, res) => { const folder = String(req.query.folder || 'INBOX').replace(/^Everywhere$/, 'All Mail'); const data = await mailboxView(req, folder); res.type('html').send(mailWorkspace(req, folder, data)); });
app.get('/mail/inbox-status', requireMailJson, async (req, res) => {
  const mail = req.session.mail;
  if (req.get('X-Kinode-Mailbox') !== encodeURIComponent(mail.address)) return res.sendStatus(409);
  const status = await withImap(mail, client => client.status('INBOX', { uidNext: true, uidValidity: true }));
  if (mail !== req.session.mail) return res.sendStatus(409);
  res.set('Cache-Control', 'no-store').json({ uidNext: status.uidNext, uidValidity: String(status.uidValidity) });
});
app.get('/mail/account-unread', requireMailJson, async (req, res) => {
  const current = req.session.mail;
  if (req.get('X-Kinode-Mailbox') !== encodeURIComponent(current.address)) return res.sendStatus(409);
  const accounts = Object.values(req.session.mailAccounts || {}).filter(account => account?.address && account.password).slice(0, 10);
  const key = accounts.map(account => account.address).join('\0');
  const entries = await unreadPoller.read(req.session, key, async () => {
    const result = [];
    for (const account of accounts) {
      try {
        const status = await withImap(account, client => client.status('INBOX', { unseen: true }));
        result.push([account.address, Number(status.unseen) || 0]);
      } catch { result.push([account.address, null]); }
    }
    return result;
  });
  if (current !== req.session.mail) return res.sendStatus(409);
  res.set('Cache-Control', 'no-store').json({ counts: Object.fromEntries(entries) });
});
app.get('/mail/list-updates', requireMailJson, async (req, res) => {
  const mail = req.session.mail;
  if (req.get('X-Kinode-Mailbox') !== encodeURIComponent(mail.address)) return res.sendStatus(409);
  const folder = String(req.query.folder || 'INBOX');
  const query = String(req.query.q || '').slice(0, 100).trim();
  const data = await mailboxView(req, folder);
  if (mail !== req.session.mail) return res.sendStatus(409);
  res.json(listSnapshot(req, folder, data, query, Number(req.query.uid)));
});
const optionWork = new Set(), aiModels = new Map();
const serverOptionMessages = new Set(['Enter one valid forwarding address', 'A mailbox cannot forward to itself', 'Automatic reply is too long', 'Write the automatic reply before turning it on', 'Choose a valid last day', 'Invalid auto-reply expiry date', 'This mailbox already has the maximum of 100 filters', 'Invalid forwarding address', 'Invalid destination folder', 'Filter not found', 'Password must be at least 12 characters']);
async function mailboxOption(mail, action, values = {}) {
  if (!bundled) throw new OptionError('This setting is not available with this mail server');
  const key = mail.address.toLowerCase();
  if (optionWork.has(key) || optionWork.size >= 4) throw new OptionError('The mail server is still saving another change. Try again in a moment.');
  optionWork.add(key);
  try { return await mailboxHmail(action, mail, values); }
  catch (error) {
    const known = [...serverOptionMessages].find(message => String(error?.message || '').includes(message));
    if (known) throw new OptionError(known);
    throw error;
  }
  finally { optionWork.delete(key); }
}
async function confirmMailboxPassword(req, mail) {
  const password = String(req.body.currentPassword || '');
  if (!password || password.length > 1024) throw new OptionError('Enter your mailbox password to confirm this change');
  const attempt = authLimiter.enter(req.ip, 'mail', mail.address, { trustedKey: trustedBrowsers.claim(req, 'mail', mail.address) });
  if (!attempt.allowed) throw new OptionError(attempt.reason === 'busy' ? 'Too many sign-ins in progress. Try again shortly.' : 'Too many attempts. Try again in 15 minutes.');
  try {
    await withImap({ address: mail.address, password }, async () => {});
    authLimiter.succeed(attempt);
  } catch (error) {
    if (error instanceof ImapBusyError) throw new OptionError(error.message);
    authLimiter.fail(attempt);
    throw new OptionError('The mailbox password was incorrect');
  } finally { authLimiter.release(attempt); }
  return password;
}
// Mail apps can use the configured listeners unless webmail reaches them over
// loopback, which says nothing about the public hostname.
function mailAppEndpoints() {
  if (['127.0.0.1', 'localhost', '::1'].includes(config.imapHost) || ['127.0.0.1', 'localhost', '::1'].includes(config.smtpHost)) return [];
  return [['IMAP', 'imap'], ['SMTP (sending)', 'smtp']].map(([use, protocol]) => ({ use, host: config[protocol + 'Host'], port: config[protocol + 'Port'], security: config[protocol + 'Mode'] === 'tls' ? 'SSL/TLS' : 'STARTTLS' }));
}
function settingsRedirect(res, tab, message) { res.redirect(303, `/mail/settings?tab=${tab}&message=${url(message)}`); }
function optionRoute(tab, handler) {
  return async (req, res) => {
    try { settingsRedirect(res, tab, await handler(req, req.session.mail)); }
    catch (error) {
      if (!(error instanceof OptionError)) console.error('Mailbox setting failed:', error?.message || error);
      settingsRedirect(res, tab, 'Error: ' + (error instanceof OptionError ? error.message : 'The mail server did not accept that change. Try again in a moment.'));
    }
  };
}
app.get('/mail/settings', requireMail, async (req, res) => {
  const mail = req.session.mail;
  const tab = settingsTab(String(req.query.tab || ''), bundled);
  const serverOptions = !bundled || !SERVER_OPTION_TABS.includes(tab) ? {} : mailboxOption(mail, 'get-options').then(
    data => ({ options: normalizeOptions(data) }),
    error => {
      if (!(error instanceof OptionError)) console.error('Could not read mailbox options:', error?.message || error);
      return { optionsError: error instanceof OptionError ? error.message : 'Try again in a moment.' };
    });
  const [data, loaded] = await Promise.all([mailboxView(req, 'INBOX'), serverOptions]);
  if (req.session.mail !== mail) return res.redirect('/mail/settings');
  res.type('html').send(mailWorkspace(req, 'INBOX', data, null, null, { tab, ...loaded }));
});
app.get('/mail/session', requireMailJson, (req, res) => res.json({ mailbox: req.session.mail.address, csrf: req.session.csrf }));
app.get('/mail/help', requireMail, (req, res) => sendPage(req, res, 'Mail help', '<section class="card"><h2>Using webmail</h2><p><a href="/source">Source code</a></p><p>Choose a folder and message, then use the Home ribbon to reply, forward, archive, move, flag, or delete it. The View ribbon changes the layout on this device. Open Settings to change how webmail looks and works for you, including your signature.</p><p>Commands that need a selected message become available when you open one. Gray commands require features that are not connected to this mail server.</p><p><a class="button" href="/mail">Back to mail</a></p></section>'));
app.post('/mail/settings/signature', requireMail, checkCsrf, optionRoute('general', async (req, mail) => {
  const signature = String(req.body.signature || '').replace(/\r\n/g, '\n').trim();
  if (signature.length > 2000) throw new OptionError('Keep the signature under 2,000 characters');
  await saveMailboxSettings(mail.address, { signature });
  return 'Signature saved';
}));
app.get('/mailbox-theme.css', async (req, res) => {
  res.type('css').set('Cache-Control', 'no-cache');
  if (!req.session.mail) return res.send('');
  const settings = await loadMailboxSettings(req.session.mail.address);
  const preview = String(req.query.theme || '');
  res.send(mailboxThemeCss(settings, preview && isTheme(preview, { photo: 1 }) ? preview : settings.theme));
});
app.get('/mail/theme-photo', requireMail, async (req, res) => {
  let photo;
  try { photo = await readFile(themePhotoPath(req.session.mail.address)); } catch { return res.sendStatus(404); }
  res.type('jpeg').set('Cache-Control', 'private, max-age=86400').set('X-Content-Type-Options', 'nosniff').send(photo);
});
const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1, fields: 4, fieldSize: 4096, parts: 6 } }).single('photo');
app.post('/mail/settings/theme', requireMail, photoUpload, checkCsrf, optionRoute('themes', async (req, mail) => {
  const theme = String(req.body.theme || ''), changes = { theme };
  if (theme === 'my-photo' && req.file) {
    const image = req.file.buffer;
    if (image.length < 4 || image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff) throw new OptionError('Choose a photo your browser can open');
    await mkdir(mailboxSettingsDir, { recursive: true });
    await writeFile(themePhotoPath(mail.address), image, { mode: 0o600 });
    changes.photo = Date.now();
  }
  const photo = changes.photo || (await loadMailboxSettings(mail.address)).photo;
  if (!isTheme(theme, { photo })) throw new OptionError('Choose a theme from the list');
  await saveMailboxSettings(mail.address, changes);
  return 'Theme saved';
}));
app.post('/mail/settings/theme/remove-photo', requireMail, checkCsrf, optionRoute('themes', async (req, mail) => {
  const settings = await loadMailboxSettings(mail.address);
  await saveMailboxSettings(mail.address, { photo: 0, theme: settings.theme === 'my-photo' ? 'default' : settings.theme });
  await unlink(themePhotoPath(mail.address)).catch(error => { if (error.code !== 'ENOENT') throw error; });
  return 'Your photo was deleted';
}));
app.post('/mail/settings/layout', requireMail, checkCsrf, optionRoute('themes', async (req, mail) => {
  const layout = req.body.layout === 'modern' ? 'modern' : 'classic';
  await saveMailboxSettings(mail.address, { layout });
  return layout === 'modern' ? 'Modern layout is on. Customize it in the template editor below.' : 'Classic layout is on';
}));
app.post('/mail/settings/template', requireMail, checkCsrf, optionRoute('themes', async (req, mail) => {
  await saveMailboxSettings(mail.address, { template: req.body.reset ? normalizeTemplate() : normalizeTemplate(req.body, true) });
  return req.body.reset ? 'Template is back to the standard look' : 'Template saved';
}));
function aiDigestPath(address) { return mailboxSettingsPath(address).replace(/\.json$/, '.ai.json'); }
const ownerId = address => path.basename(mailboxSettingsPath(address), '.json');
const aiWork = new Map();
async function loadDigest(address) { try { return normalizeDigest(JSON.parse(await readFile(aiDigestPath(address), 'utf8'))); } catch { return null; } }
async function saveDigest(address, digest) { await mkdir(mailboxSettingsDir, { recursive: true }); await writeFile(aiDigestPath(address), JSON.stringify(digest), { mode: 0o600 }); }
async function aiMessages(mail) {
  return withImap(mail, async client => {
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    try {
      const count = client.mailbox.exists;
      if (!count) return [];
      const cutoff = Date.now() - 21 * 86400000;
      const rows = (await fetchBoundedEnvelopeRows(client, pageWindow(count, DIGEST_MESSAGES, 1).sequences)).filter(row => new Date(row.internalDate).getTime() > cutoff).reverse();
      const details = await messageDetails(client, mail.address, rows.map(row => row.uid));
      return rows.map(row => ({ uid: row.uid, from: addressText(row.envelope.from), subject: row.envelope.subject, date: new Date(row.internalDate).toISOString(), unread: !row.flags?.has('\\Seen'), text: details.get(row.uid)?.text || '' }));
    } finally { lock.release(); }
  }, ENVELOPE_IMAP_LIMITS);
}
function startDigest(mail, ai) {
  const key = mail.address.toLowerCase();
  if (aiWork.get(key)?.running) return;
  if ([...aiWork.values()].filter(work => work.running).length >= 4) { aiWork.set(key, { error: 'AI Inbox is busy. Try again in a minute.' }); return; }
  aiWork.set(key, { running: true });
  (async () => {
    const secret = ai.mode === 'api' ? await unprotectPassword('ai-key:' + key, ai.secret) : '';
    const digest = await makeDigest({ ai, key: secret, owner: ownerId(mail.address), rows: await aiMessages(mail) });
    await saveDigest(mail.address, { ...digest, updated: Date.now(), hidden: {} });
    aiWork.delete(key);
  })().catch(error => {
    if (!(error instanceof AiError)) console.error('AI Inbox failed:', error?.message || error);
    aiWork.set(key, { error: error instanceof AiError ? error.message : 'AI Inbox could not finish. Try again in a moment.' });
  });
}
app.get('/mail/ai', requireMail, async (req, res) => {
  const mail = req.session.mail, data = await mailboxView(req, 'INBOX');
  if (req.session.mail !== mail) return res.redirect('/mail/ai');
  const work = aiWork.get(mail.address.toLowerCase()) || {}, digest = await loadDigest(mail.address), ai = data.settings.ai;
  if (work.error) aiWork.delete(mail.address.toLowerCase());
  const name = mail.address.split('@')[0].replace(/[._+-].*$/, '').replace(/^./, letter => letter.toUpperCase());
  const page = aiInboxPage({ esc, csrf: csrfInput(req), name, ai, digest: digest && visibleDigest(digest), running: Boolean(work.running), error: work.error, ready: ai.mode !== 'plan' || bridgeConnected(ownerId(mail.address)) });
  res.type('html').send(mailWorkspace(req, 'INBOX', data, null, null, { page, title: 'AI Inbox', id: 'ai' }));
});
app.get('/mail/ai/status', requireMailJson, async (req, res) => {
  const { ai } = await loadMailboxSettings(req.session.mail.address);
  res.json({ running: Boolean(aiWork.get(req.session.mail.address.toLowerCase())?.running), connected: ai.mode === 'plan' && bridgeConnected(ownerId(req.session.mail.address)) });
});
app.post('/mail/ai/refresh', requireMail, checkCsrf, async (req, res) => {
  const { ai } = await loadMailboxSettings(req.session.mail.address);
  if (ai.mode !== 'off') startDigest(req.session.mail, ai);
  res.redirect(303, '/mail/ai');
});
app.post('/mail/ai/item', requireMail, checkCsrf, async (req, res) => {
  const digest = await loadDigest(req.session.mail.address), id = String(req.body.id || '');
  if (digest && [...digest.todos, ...digest.topics].some(item => item.id === id)) {
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(8, 0, 0, 0);
    digest.hidden[id] = req.body.action === 'later' ? tomorrow.getTime() : 0;
    await saveDigest(req.session.mail.address, digest);
  }
  res.redirect(303, '/mail/ai');
});
app.post('/mail/settings/ai', requireMail, checkCsrf, optionRoute('ai', async (req, mail) => {
  const address = mail.address, current = (await loadMailboxSettings(address)).ai, mode = String(req.body.mode || '');
  if (mode === 'off') {
    await saveMailboxSettings(address, { ai: {} });
    await unlink(aiDigestPath(address)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    return 'AI Inbox is off. Its key and saved summary were deleted.';
  }
  const provider = String(req.body.provider || ''), model = String(req.body.model || '').trim(), key = String(req.body.key || '').trim();
  const known = (mode === 'plan' ? PLAN_PROVIDERS : mode === 'api' ? API_PROVIDERS : []).find(item => item.id === provider);
  if (!known) throw new OptionError('Choose an AI service from the list');
  if (model && !validModel(model)) throw new OptionError('Check the model name');
  if (mode === 'plan') {
    if (known.needsModel && !model) throw new OptionError(`Enter the model to use in ${known.label}`);
    await saveMailboxSettings(address, { ai: { mode, provider, model, bridge: current.bridge } });
    return 'Saved. Connect your computer below to finish.';
  }
  const kept = current.mode === 'api' && current.provider === provider ? current.secret : '';
  if (!key && !kept) throw new OptionError(`Enter your ${known.label} API key`);
  if (key.length > 400 || /[^\x21-\x7e]/.test(key)) throw new OptionError('That does not look like an API key');
  let models;
  try { models = await listModels(provider, key || await unprotectPassword('ai-key:' + address.toLowerCase(), kept)); }
  catch (error) { if (error instanceof AiError) throw new OptionError(error.message); throw error; }
  const secret = key ? await protectPassword('ai-key:' + address.toLowerCase(), key) : kept;
  await saveMailboxSettings(address, { ai: { mode, provider, model, secret } });
  aiModels.set(address.toLowerCase(), models);
  if (!model) return 'Key accepted. Now pick a model and save again.';
  return 'AI Inbox is ready. Open it from the folder list.';
}));
app.post('/mail/settings/ai/connect', requireMail, checkCsrf, async (req, res) => {
  const mail = req.session.mail, { ai } = await loadMailboxSettings(mail.address);
  if (ai.mode !== 'plan') return settingsRedirect(res, 'ai', 'Error: Choose an AI plan first');
  const bridge = createBridgeToken(ownerId(mail.address)), origin = `${req.protocol}://${req.get('host')}`;
  let file = '';
  if (req.body.system !== 'other') try { file = connectFile(origin, bridge.token); } catch (error) { return settingsRedirect(res, 'ai', 'Error: ' + error.message); }
  await saveMailboxSettings(mail.address, { ai: { ...ai, bridge: bridge.stored } });
  if (file) return res.set('Cache-Control', 'no-store').attachment('Connect AI Inbox.cmd').type('application/octet-stream').send(file);
  const data = await mailboxView(req, 'INBOX');
  if (req.session.mail !== mail) return res.redirect('/mail/settings?tab=ai');
  res.type('html').send(mailWorkspace(req, 'INBOX', data, null, null, { tab: 'ai', bridgeToken: bridge.token, origin }));
});
app.post('/mail/settings/links', requireMail, checkCsrf, optionRoute('links', async (req, mail) => {
  const names = [].concat(req.body.name || []), urls = [].concat(req.body.url || []);
  const filled = urls.map((value, index) => ({ name: names[index], url: value })).filter(item => String(item.url || '').trim());
  const links = normalizeLinks(filled);
  if (links.length < Math.min(filled.length, MAX_LINKS)) throw new OptionError('Check the web addresses. Each one should look like example.com');
  await saveMailboxSettings(mail.address, { links });
  return links.length ? 'Links saved. Find them under the dots at the top right.' : 'Your links were removed';
}));
app.post('/mail/settings/general', requireMail, checkCsrf, optionRoute('general', async (req, mail) => {
  await saveMailboxSettings(mail.address, normalizePreferences(req.body));
  return 'Settings saved';
}));
app.post('/mail/settings/forwarding', requireMail, checkCsrf, optionRoute('forwarding', async (req, mail) => {
  const next = normalizeForward(req.body, mail.address);
  const current = normalizeOptions(await mailboxOption(mail, 'get-options')).forward;
  if (next.enabled && (!current.enabled || current.address.toLowerCase() !== next.address)) await confirmMailboxPassword(req, mail);
  await mailboxOption(mail, 'set-forward', next);
  return next.enabled ? `New mail is now forwarded to ${next.address}` : 'Forwarding is off';
}));
app.post('/mail/settings/autoreply', requireMail, checkCsrf, optionRoute('autoreply', async (req, mail) => {
  const next = normalizeVacation(req.body);
  await mailboxOption(mail, 'set-vacation', next);
  return next.on ? 'Automatic reply is on' : 'Automatic reply is off';
}));
app.post('/mail/settings/filters', requireMail, checkCsrf, optionRoute('filters', async (req, mail) => {
  const folders = req.body.action === 'move' ? (await withImap(mail, client => client.list())).map(entry => entry.path) : [];
  const filter = normalizeFilter(req.body, mail.address, folders);
  if (filter.actions.some(action => action.type === 2)) await confirmMailboxPassword(req, mail);
  await mailboxOption(mail, 'add-rule', filter);
  return 'Filter created. It applies to new mail from now on.';
}));
app.post('/mail/settings/blocked', requireMail, checkCsrf, optionRoute('filters', async (req, mail) => {
  const filter = blockFilter(req.body.address, mail.address);
  const sender = filter.name.slice(filter.name.indexOf(': ') + 2);
  const current = normalizeOptions(await mailboxOption(mail, 'get-options'));
  if (current.blocked.some(item => item.address.toLowerCase() === sender)) return `${sender} is already blocked`;
  await mailboxOption(mail, 'add-rule', filter);
  return `Blocked ${sender}. New mail from this address goes to Spam.`;
}));
for (const [route, done] of [['/mail/settings/filters/delete', 'Filter deleted'], ['/mail/settings/blocked/delete', 'Sender unblocked']]) {
  app.post(route, requireMail, checkCsrf, optionRoute('filters', async (req, mail) => {
    const id = Number(req.body.id);
    if (!Number.isSafeInteger(id) || id < 1) throw new OptionError('Filter not found');
    await mailboxOption(mail, 'delete-rule', { id });
    return done;
  }));
}
app.post('/mail/settings/password', requireMail, checkCsrf, optionRoute('security', async (req, mail) => {
  const next = String(req.body.newPassword || '');
  if (next.length < 12 || next.length > 128 || /[\r\n\0]/.test(next)) throw new OptionError('Use a new password of 12 to 128 characters');
  if (next !== String(req.body.confirmPassword || '')) throw new OptionError('The new passwords did not match');
  const current = await confirmMailboxPassword(req, mail);
  if (next === current) throw new OptionError('Choose a password you are not already using');
  const address = mail.address;
  await mailboxOption({ address, password: current }, 'set-own-password', { newPassword: next });
  await withPasskeyRecordLock(address, async () => {
    for (const [id, session] of sessions) {
      if (session === req.session) continue;
      delete session.mailAccounts?.[address];
      if (session.mail?.address === address) delete session.mail;
      if (session.passkeyAuthentication?.address === address) delete session.passkeyAuthentication;
      if (session.passkeyRegistration?.address === address) delete session.passkeyRegistration;
      sessionStore.reclassify(id);
    }
    mail.password = next;
    trustedBrowsers.revoke('mail', address);
    trustedBrowsers.revoke('passkey-auth', address);
    const record = await loadPasskeyRecord(address);
    if (record.credentials.length) {
      try { record.secret = await protectPassword(address, next); }
      catch { record.secret = null; console.error('Could not refresh passkey mailbox access'); }
      await savePasskeyRecord(address, record);
    }
  });
  return 'Password changed. Other devices signed in to this mailbox have been signed out.';
}));
function addressText(list) { return (list || []).map(x => x.name ? `${x.name} <${x.address}>` : x.address).join(', '); }
async function getParsed(mail, folder, uid) {
  return messageWork.run(mail.address, () => withImap(mail, async client => {
    const lock = await client.getMailboxLock(folder);
    try { const message = await fetchBoundedMessage(client, uid, { flags: true }); const parsed = await parseBoundedMessage(message.source); parsed._flags = message.flags || new Set(); return parsed; }
    finally { lock.release(); }
  }));
}
async function getRawSource(mail, folder, uid, parse = false) {
  return messageWork.run(mail.address, () => withImap(mail, async client => {
    const lock = await client.getMailboxLock(folder);
    try {
      const message = await fetchBoundedMessage(client, uid);
      return { source: message.source, parsed: parse ? await parseBoundedMessage(message.source) : null };
    } finally { lock.release(); }
  }));
}
app.get('/mail/message', requireMail, async (req, res) => {
  const folder = String(req.query.folder || 'INBOX'), uid = Number(req.query.uid);
  if (!Number.isSafeInteger(uid) || uid < 1) throw new Error('Invalid message');
  if (folder.toLowerCase() === 'drafts') return res.redirect(`/mail/compose?draft=${uid}`);
  const m = await getParsed(req.session.mail, folder, uid);
  const data = await mailboxView(req, folder);
  res.type('html').send(mailWorkspace(req, folder, data, { uid, mail: m }));
});
app.post('/mail/mark-read', requireMailJson, checkJsonCsrf, async (req, res) => {
  const mail = req.session.mail;
  const folder = String(req.body.folder || 'INBOX');
  const uid = Number(req.body.uid);
  if (req.body.mailbox !== mail.address || !Number.isSafeInteger(uid) || uid < 1 || folder.length > 255) return res.sendStatus(400);
  await withImap(mail, async client => {
    const lock = await client.getMailboxLock(folder);
    try {
      if (req.session.mail !== mail) return;
      await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
    } finally { lock.release(); }
  });
  if (req.session.mail !== mail) return res.sendStatus(409);
  res.sendStatus(204);
});
app.get('/mail/original', requireMail, async (req, res) => {
  const folder = String(req.query.folder || 'INBOX'), uid = Number(req.query.uid);
  if (!Number.isSafeInteger(uid) || uid < 1) throw new Error('Invalid message');
  const { source, parsed } = await getRawSource(req.session.mail, folder, uid, req.query.download !== '1');
  res.set('Cache-Control', 'no-store').set('X-Content-Type-Options', 'nosniff');
  if (req.query.download === '1') {
    res.set('Content-Disposition', `attachment; filename="message-${uid}.eml"`);
    return res.type('message/rfc822').send(source);
  }
  const checks = String([].concat(parsed.headers.get('authentication-results') || [])[0] || '');
  const spf = /^\s*(\w+)/.exec(String([].concat(parsed.headers.get('received-spf') || [])[0] || ''))?.[1] || /\bspf=(\w+)/i.exec(checks)?.[1] || '';
  const detailRows = [
    ['Message ID', parsed.messageId || ''],
    ['Created at:', parsed.date ? parsed.date.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''],
    ['From:', addressText(parsed.from?.value)], ['To:', addressText(parsed.to?.value)], ['Subject:', parsed.subject || ''],
    ['SPF:', spf.toUpperCase()], ['DKIM:', (/\bdkim=(\w+)/i.exec(checks)?.[1] || '').toUpperCase()], ['DMARC:', (/\bdmarc=(\w+)/i.exec(checks)?.[1] || '').toUpperCase()]
  ].filter(([, value]) => value).map(([label, value]) => `<tr><th scope="row">${esc(label)}</th><td>${esc(value)}</td></tr>`).join('');
  const href = `/mail/original?folder=${url(folder)}&uid=${uid}`;
  const previewLimit = 512 * 1024;
  const preview = source.subarray(0, previewLimit).toString('utf8');
  const truncated = source.length > previewLimit;
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; base-uri 'none'; form-action 'none'");
  res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Original message · ${esc(config.name)}</title><style>html{color-scheme:light}body{margin:0;background:#eee;color:#000;font:16px/1.4 Arial,sans-serif}main{background:#fff;border-bottom:1px solid #bbb}main>div,section{box-sizing:border-box;width:min(80%,2036px);margin:auto}h1{margin:0;padding:18px 25px;font-size:20px;font-weight:400}table{border-collapse:collapse;width:100%;border:1px solid #ddd}tr{border-bottom:1px solid #ddd}th,td{padding:10px 20px;text-align:left;vertical-align:top;font-weight:400;overflow-wrap:anywhere}th{width:265px}tr:first-child td{color:#188038}.actions{display:flex;align-items:center;justify-content:space-between;padding:42px 36px 34px 45px;font-size:14px}a{color:#15c;text-decoration:none}button{padding:11px 7px;border:1px solid #3079ed;border-radius:2px;background:#4d90fe;color:#fff;font:bold 11px Arial,sans-serif;cursor:pointer}section{margin:26px auto;background:#fff;border:1px solid #ddd;border-radius:4px;padding:38px 29px}pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;color:#555;font:13px/17px Consolas,"Courier New",monospace}small{display:block;margin-top:20px;color:#555}@media(max-width:700px){main>div,section{width:100%}th{width:90px}}</style></head><body><main><div><h1>Original Message</h1><table>${detailRows}</table><div class="actions"><a href="${esc(href)}&download=1">Download Original</a><button type="button" data-copy-original>Copy to clipboard</button></div></div></main><section><pre>${esc(preview)}</pre>${truncated ? '<small>Only the first 512 KB is shown. Download the original for the rest.</small>' : ''}</section><script src="/original.js"></script></body></html>`);
});
app.get('/mail/render', requireMail, async (req, res) => {
  const folder = String(req.query.folder || 'INBOX'), uid = Number(req.query.uid);
  if (!Number.isSafeInteger(uid) || uid < 1) throw new Error('Invalid message');
  const m = await getParsed(req.session.mail, folder, uid);
  const dark = req.query.theme === 'dark';
  const palette = (dark && mailboxReaderColors(await loadMailboxSettings(req.session.mail.address), false)) || readerColors(config.theme, config.accent, !dark);
  const rendered = renderMessageHtml(m, { dark: !palette.light });
  const html = m.html ? rendered.body : `<pre>${esc(m.text || '')}</pre>`;
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', `default-src 'none'; img-src data:${req.query.images === '1' ? ' https:' : ''}; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`);
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;color-scheme:${palette.light ? 'light' : 'dark'};background:${dark ? 'transparent' : '#fff'};color:${palette.text};font:15px/1.5 Arial,sans-serif;overflow-wrap:anywhere}body{padding:24px}table{max-width:100%}img{max-width:100%}a{color:${palette.link}}</style>${rendered.styles}</head><body>${html}</body></html>`);
});
app.get('/mail/attachment', requireMail, async (req, res) => {
  const folder = String(req.query.folder || 'INBOX'), uid = Number(req.query.uid), index = Number(req.query.index);
  if (!Number.isSafeInteger(uid) || uid < 1 || !Number.isSafeInteger(index) || index < 0) throw new Error('Invalid attachment');
  const m = await getParsed(req.session.mail, folder, uid), a = m.attachments[index];
  if (!a) throw new Error('Attachment not found');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${(a.filename || 'attachment').replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
  res.send(a.content);
});
app.get('/mail/compose', requireMail, async (req, res) => {
  const selectedMail = req.session.mail;
  const mail = snapshotMailbox(selectedMail);
  const compose = { to: String(req.query.to || '').slice(0, 500), cc: '', bcc: '', subject: String(req.query.subject || '').slice(0, 300), text: '', html: '', attachments: [] };
  const draftUid = Number(req.query.draft);
  if (req.query.draft) {
    if (!Number.isSafeInteger(draftUid) || draftUid < 1) throw new Error('Invalid draft');
    const draft = await getParsed(mail, 'Drafts', draftUid);
    Object.assign(compose, { draftUid, to: draftAddressText(draft, 'to'), cc: draftAddressText(draft, 'cc'), bcc: draftAddressText(draft, 'bcc'), subject: draft.subject || '', text: draft.text || '', html: draft.html || '', attachments: draft.attachments });
  } else if (['reply', 'replyall', 'forward'].includes(req.query.mode)) {
    const folder = String(req.query.folder || 'INBOX'), uid = Number(req.query.uid);
    if (!Number.isSafeInteger(uid) || uid < 1) throw new Error('Invalid message');
    const source = await getParsed(mail, folder, uid);
    const from = (source.replyTo?.value || source.from?.value || [])[0]?.address || '';
    const originalSubject = source.subject || '';
    compose.subject = `${req.query.mode === 'forward' ? 'Fwd: ' : 'Re: '}${originalSubject.replace(/^(re|fwd):\s*/i, '')}`;
    if (req.query.mode !== 'forward') compose.to = from;
    if (req.query.mode === 'replyall') compose.cc = [...(source.to?.value || []), ...(source.cc?.value || [])].map(a => a.address).filter(a => a && a.toLowerCase() !== mail.address.toLowerCase() && a.toLowerCase() !== from.toLowerCase()).join(', ');
    const quote = (source.text || '').slice(0, 12000);
    compose.html = `<p><br></p><blockquote>On ${esc(source.date?.toLocaleString() || 'an earlier date')}, ${esc(from)} wrote:<br>${esc(quote).replace(/\n/g, '<br>')}</blockquote>`;
    compose.text = `\n\nOn ${source.date?.toLocaleString() || 'an earlier date'}, ${from} wrote:\n${quote.split('\n').map(line => '> ' + line).join('\n')}`;
    if (req.query.mode === 'forward') Object.assign(compose, { attachments: source.attachments, forwardFolder: folder, forwardUid: uid });
  }
  if (!req.query.draft) {
    const { signature } = await loadMailboxSettings(mail.address);
    if (signature) {
      const signatureHtml = `<p><br></p><p>--<br>${esc(signature).replace(/\n/g, '<br>')}</p>`;
      compose.html = signatureHtml + compose.html;
      compose.text = `\n\n--\n${signature}\n` + compose.text;
    }
  }
  const folder = req.query.draft ? 'Drafts' : 'INBOX';
  const data = await mailboxView(req, folder, mail);
  if (req.session.mail !== selectedMail) return res.sendStatus(409);
  res.type('html').send(mailWorkspace(req, folder, data, null, compose, null, mail));
});
function parseRecipients(value) { return String(value || '').split(/[;,]/).map(s => s.trim().toLowerCase()).filter(Boolean); }
function draftAddressText(draft, field) {
  const encoded = draft.headers?.get(`x-kinode-draft-${field}`);
  if (typeof encoded === 'string') {
    try { return Buffer.from(encoded, 'base64').toString('utf8'); } catch { /* Older drafts use standard address headers. */ }
  }
  return (draft[field]?.value || []).map(a => a.address).filter(Boolean).join(', ');
}
function requireComposeMailbox(json = false) {
  return (req, res, next) => {
    if (!matchesComposeMailbox(req.session, req.body?.mailbox)) {
      if (json) return res.status(409).json({ error: 'Mailbox changed. Reopen the draft from the current mailbox.' });
      return sendPage(req, res, 'Mailbox changed', '<p>Reopen the draft from the current mailbox.</p>', '', 409);
    }
    req.composeMail = snapshotMailbox(req.session.mail);
    next();
  };
}
async function composeMessage(req, mail, requireComplete) {
  const addressFields = ['to', 'cc', 'bcc'].map(field => String(req.body[field] || ''));
  const to = parseRecipients(addressFields[0]), cc = parseRecipients(addressFields[1]), bcc = parseRecipients(addressFields[2]);
  const recipients = [...new Set([...to, ...cc, ...bcc])];
  const subject = String(req.body.subject || ''), text = String(req.body.bodyText || ''), html = cleanComposeHtml(req.body.bodyHtml || '');
  const draftUid = req.body.draftUid ? Number(req.body.draftUid) : null;
  if ((draftUid && (!Number.isSafeInteger(draftUid) || draftUid < 1)) || addressFields.some(value => value.length > 2000) || recipients.length > 20 || (requireComplete && (!recipients.every(validAddress) || !recipients.length || !text.trim())) || subject.length > 300 || text.length > 1000000 || html.length > 1500000) throw new Error('Check recipient addresses and message length');
  let attachments = (req.files || []).map(file => ({ filename: path.basename(file.originalname).slice(0, 180), content: file.buffer, contentType: file.mimetype }));
  if (draftUid || req.body.forwardUid) {
    const sourceUid = draftUid || Number(req.body.forwardUid);
    const sourceFolder = draftUid ? 'Drafts' : String(req.body.forwardFolder || 'INBOX');
    if (!Number.isSafeInteger(sourceUid) || sourceUid < 1) throw new Error('Invalid source message');
    const draft = await getParsed(mail, sourceFolder, sourceUid);
    const keep = new Set([req.body.keepAttachment].flat().map(Number));
    attachments = [...draft.attachments.filter((a, i) => keep.has(i)).map(a => ({ filename: a.filename, content: a.content, contentType: a.contentType })), ...attachments];
  }
  if (attachments.length > 3 || attachments.reduce((total, a) => total + a.content.length, 0) > 12 * 1024 * 1024) throw new Error('Attachments exceed the 3-file, 12 MB total limit');
  const draftHeaders = requireComplete ? undefined : Object.fromEntries(['to', 'cc', 'bcc'].map((field, index) => [`X-Kinode-Draft-${field}`, Buffer.from(addressFields[index], 'utf8').toString('base64')]));
  const messageId = `<${randomBytes(16).toString('hex')}@${mail.address.split('@')[1]}>`;
  const compiled = new MailComposer({ from: mail.address, to: to.filter(validAddress).join(', '), cc: cc.filter(validAddress).join(', '), bcc: bcc.filter(validAddress).join(', '), subject, text, html: html || undefined, attachments, headers: draftHeaders, messageId, disableFileAccess: true, disableUrlAccess: true }).compile();
  compiled.keepBcc = !requireComplete;
  const raw = await compiled.build();
  return { raw, recipients, draftUid, messageId };
}
app.post('/mail/send', requireMail, upload, checkCsrf, requireComposeMailbox(), async (req, res) => {
  const mail = req.composeMail;
  const { raw, recipients, draftUid } = await composeMessage(req, mail, true);
  const transport = nodemailer.createTransport({ ...transportSettings(config, 'smtp'), auth: { user: mail.address, pass: mail.password } });
  try { await transport.sendMail({ envelope: { from: mail.address, to: recipients }, raw }); }
  finally { transport.close(); }
  let saved = true;
  try { await withImap(mail, async client => { await ensureFolders(client); await client.append('Sent', raw, ['\\Seen']); if (draftUid) { const lock = await client.getMailboxLock('Drafts'); try { await client.messageDelete(String(draftUid), { uid: true }); } finally { lock.release(); } } }); }
  catch { saved = false; }
  if (req.get('X-Kinode-Outbox') === '1') return res.json({ sent: true, saved });
  res.redirect('/mail?message=' + url(saved ? 'Message sent' : 'Message sent; could not save a copy in Sent'));
});
app.post('/mail/draft', requireMail, upload, checkCsrf, requireComposeMailbox(), async (req, res) => {
  const mail = req.composeMail;
  const { raw, draftUid } = await composeMessage(req, mail, false);
  await withImap(mail, async client => {
    await ensureFolders(client);
    await client.append('Drafts', raw, ['\\Draft', '\\Seen']);
    if (draftUid) { const lock = await client.getMailboxLock('Drafts'); try { await client.messageDelete(String(draftUid), { uid: true }); } finally { lock.release(); } }
  });
  res.redirect('/mail?folder=Drafts&message=' + url('Draft saved'));
});
function uploadAutosave(req, res, next) {
  upload(req, res, error => {
    if (error) return res.status(400).json({ error: 'Message or attachments exceed the size limit.' });
    next();
  });
}
app.post('/mail/draft/autosave', requireMailJson, uploadAutosave, checkJsonCsrf, requireComposeMailbox(true), async (req, res) => {
  const mail = req.composeMail;
  try {
    const { raw, draftUid, messageId } = await composeMessage(req, mail, false);
    const uid = await withImap(mail, async client => {
      await ensureFolders(client);
      const lock = await client.getMailboxLock('Drafts');
      try {
        const saved = await client.append('Drafts', raw, ['\\Draft', '\\Seen']);
        const nextUid = await findSavedDraftUid(client, saved, messageId);
        if (draftUid && draftUid !== nextUid) {
          try { await client.messageDelete(String(draftUid), { uid: true }); }
          catch (error) { console.error('Could not remove prior draft:', error?.message || error); }
        }
        return nextUid;
      } finally {
        lock.release();
      }
    });
    res.json({ uid });
  } catch (error) {
    if (error instanceof MessageLimitError) return res.status(error.status).json({ error: error.message });
    const validation = /^(Check recipient|Invalid source|Message not found|Attachments exceed)/.test(error?.message || '');
    if (!validation) console.error('Draft autosave failed:', error?.message || error);
    res.status(validation ? 400 : 500).json({ error: validation ? error.message : 'Could not save draft. Try again.' });
  }
});
app.post('/mail/draft/discard', requireMail, upload, checkCsrf, requireComposeMailbox(), async (req, res) => {
  const mail = req.composeMail;
  const uid = Number(req.body.draftUid);
  if (!Number.isSafeInteger(uid) || uid < 1) throw new Error('Invalid draft');
  await withImap(mail, async client => { const lock = await client.getMailboxLock('Drafts'); try { await client.messageDelete(String(uid), { uid: true }); } finally { lock.release(); } });
  res.redirect('/mail?folder=Drafts&message=' + url('Draft discarded'));
});
app.post('/mail/folders', requireMail, checkCsrf, async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,39}$/.test(name) || ['inbox', 'sent', 'drafts', 'archive', 'junk', 'trash', 'starred', 'all mail'].includes(name.toLowerCase())) return res.redirect('/mail?message=' + url('Error: Use a simple, unique label name'));
  try {
    await withImap(req.session.mail, async client => {
      if ((await client.list()).some(entry => entry.path.toLowerCase() === name.toLowerCase())) throw new Error('Label already exists');
      await client.mailboxCreate(name);
    });
    res.redirect('/mail?folder=' + url(name));
  } catch { res.redirect('/mail?message=' + url('Error: Could not create that label')); }
});
app.post('/mail/bulk', requireMail, checkCsrf, async (req, res) => {
  const action = String(req.body.action || '');
  const returnFolder = String(req.body.folder || 'INBOX');
  const values = [...new Set((Array.isArray(req.body.item) ? req.body.item : [req.body.item]).filter(Boolean).map(String))];
  if (!['archive', 'delete', 'read', 'unread', 'junk', 'flag'].includes(action) || !values.length || values.length > 75) throw new Error('Invalid bulk action');
  await withImap(req.session.mail, async client => {
    const folders = await ensureFolders(client);
    const names = new Map(folders.map(entry => [entry.path.toLowerCase(), entry.path]));
    if (!['starred', 'all mail'].includes(returnFolder.toLowerCase()) && !names.has(returnFolder.toLowerCase())) throw new Error('Folder not found');
    const groups = new Map();
    for (const value of values) {
      const split = value.lastIndexOf(':');
      if (split < 1) throw new Error('Invalid selected message');
      let folder;
      try { folder = decodeURIComponent(value.slice(0, split)); } catch { throw new Error('Invalid selected folder'); }
      const uid = Number(value.slice(split + 1));
      const actual = names.get(folder.toLowerCase());
      if (!actual || !Number.isSafeInteger(uid) || uid < 1) throw new Error('Invalid selected message');
      if (!groups.has(actual)) groups.set(actual, new Set());
      groups.get(actual).add(uid);
    }
    for (const [folder, uids] of groups) {
      const lock = await client.getMailboxLock(folder);
      try {
        for (const uid of uids) {
          const id = String(uid);
          if (action === 'archive' && folder.toLowerCase() !== 'archive') await client.messageMove(id, 'Archive', { uid: true });
          else if (action === 'junk' && folder.toLowerCase() !== 'junk') await client.messageMove(id, 'Junk', { uid: true });
          else if (action === 'delete') {
            if (folder.toLowerCase() === 'trash') await client.messageDelete(id, { uid: true });
            else await client.messageMove(id, 'Trash', { uid: true });
          } else if (action === 'read') await client.messageFlagsAdd(id, ['\\Seen'], { uid: true });
          else if (action === 'unread') await client.messageFlagsRemove(id, ['\\Seen'], { uid: true });
          else if (action === 'flag') await client.messageFlagsAdd(id, ['\\Flagged'], { uid: true });
        }
      } finally { lock.release(); }
    }
  });
  res.redirect('/mail?folder=' + url(returnFolder) + '&message=' + url(`${values.length} message${values.length === 1 ? '' : 's'} updated`));
});
app.post('/mail/action', requireMail, checkCsrf, async (req, res) => {
  const folder = String(req.body.folder || 'INBOX'), uid = Number(req.body.uid), action = String(req.body.action || '');
  if (!Number.isSafeInteger(uid) || uid < 1 || !['archive', 'junk', 'inbox', 'unread', 'flag', 'unflag', 'move'].includes(action)) throw new Error('Invalid message action');
  const result = await withImap(req.session.mail, async client => {
    const folders = await ensureFolders(client);
    if (!folders.some(f => f.path.toLowerCase() === folder.toLowerCase())) throw new Error('Folder not found');
    const destination = { archive: 'Archive', junk: 'Junk', inbox: 'INBOX', move: String(req.body.target || '') }[action];
    if (destination && !folders.some(f => f.path.toLowerCase() === destination.toLowerCase())) throw new Error('Destination not found');
    const lock = await client.getMailboxLock(folder);
    try {
      if (destination) await client.messageMove(String(uid), destination, { uid: true });
      else if (action === 'unread' || action === 'unflag') await client.messageFlagsRemove(String(uid), [action === 'unread' ? '\\Seen' : '\\Flagged'], { uid: true });
      else await client.messageFlagsAdd(String(uid), ['\\Flagged'], { uid: true });
    } finally { lock.release(); }
    return destination ? `Moved to ${folderName(destination)}` : action === 'unread' ? 'Marked unread' : action === 'flag' ? 'Flagged' : 'Flag removed';
  });
  res.redirect('/mail?folder=' + url(folder) + '&message=' + url(result));
});
installFolderActions(app, { withImap, requireMail, requireMailJson, checkCsrf, sendPage,
  nativeFor(mail, client) {
    if (process.platform !== 'win32') return;
    const address = client.socket?.remoteAddress?.replace(/^::ffff:/, '');
    if (Object.values(networkInterfaces()).flat().some(entry => entry?.address === address)) {
      return localHmailEmpty(mail, config.imapPort, address);
    }
  }
});
app.post('/mail/mark-all-read', requireMail, checkCsrf, async (req, res) => {
  if (req.body.mailbox !== undefined && req.body.mailbox !== req.session.mail.address) return sendPage(req, res, 'Mailbox changed', '<p><a href="/mail">Back to webmail</a></p>', '', 409);
  const folder = String(req.body.folder || 'INBOX');
  await withImap(req.session.mail, async client => {
    const folders = await ensureFolders(client);
    if (!folders.some(entry => entry.path.toLowerCase() === folder.toLowerCase())) throw new Error('Folder not found');
    const lock = await client.getMailboxLock(folder);
    try { if (client.mailbox.exists) await client.messageFlagsAdd('1:*', ['\\Seen']); }
    finally { lock.release(); }
  });
  res.redirect('/mail?folder=' + url(folder) + '&message=' + url('All messages marked read'));
});
app.post('/mail/delete', requireMail, checkCsrf, async (req, res) => {
  const folder = String(req.body.folder || 'INBOX'), uid = Number(req.body.uid);
  if (!Number.isSafeInteger(uid) || uid < 1) throw new Error('Invalid message');
  await withImap(req.session.mail, async client => { await ensureFolders(client); const lock = await client.getMailboxLock(folder); try { if (folder.toLowerCase() === 'trash') await client.messageDelete(String(uid), { uid: true }); else await client.messageMove(String(uid), 'Trash', { uid: true }); } finally { lock.release(); } });
  res.redirect('/mail?folder=' + url(folder) + '&message=' + url(folder.toLowerCase() === 'trash' ? 'Message permanently deleted' : 'Message moved to Trash'));
});
app.use((error, req, res, next) => {
  console.error(error?.message || error);
  if (res.headersSent) return next(error);
  if (req.get('X-Kinode-Outbox') === '1') {
    const invalid = error instanceof MessageLimitError || error instanceof multer.MulterError || /^(Check recipient|Invalid source|Message not found|Attachments exceed)/.test(error?.message || '');
    return res.status(invalid ? 400 : error instanceof ImapBusyError ? 503 : 500).json({ error: invalid ? 'This message can no longer be sent as written. Open it, check the recipients and attachments, and send it again.' : 'Could not send right now.' });
  }
  if (error instanceof MessageLimitError) return sendPage(req, res, 'Message unavailable', `<p>${esc(error.message)}</p><p><a href="/mail">Back to mail</a></p>`, '', error.status);
  if (error instanceof EnvelopeLimitError) return sendPage(req, res, 'Message list unavailable', `<p>${esc(error.message)}</p><p><a href="/mail">Back to mail</a></p>`, '', error.status);
  if (error instanceof ImapBusyError) return sendPage(req, res, 'Mail server busy', `<p>${esc(error.message)}</p><p><a href="/mail">Back to mail</a></p>`, '', 503);
  if (error instanceof multer.MulterError) return sendPage(req, res, 'Attachment limit', '<p>Attach up to three files, each no larger than 4 MB, and try again.</p><p><a href="/mail/compose">Back to compose</a></p>', '', 400);
  sendPage(req, res, 'Mail error', '<p>Could not complete the request. Please try again.</p><p><a href="/">Home</a></p>', '', 500);
});
setInterval(() => { sessionStore.prune(); authLimiter.prune(); passkeyChallengeLimiter.prune(); trustedBrowsers.prune(); messageWork.prune(); }, 60000).unref();
app.listen(config.port, config.bind, () => console.log('Webmail listening on ' + config.bind + ':' + config.port));
