import express from 'express';
import helmet from 'helmet';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { access, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataDir, defaults, initializeBundled, settings } from './config.js';
import { hmail } from './bundled-hmail.js';
import { isDirectLoopback, isSetupHost } from './bundled-security.js';

if (process.env.KINODE_MAIL_BUNDLED_HMAIL !== '1') throw new Error('Start bundled hMailServer mode with KINODE_MAIL_BUNDLED_HMAIL=1.');

const configPath = path.join(dataDir, 'config.json');
const here = path.dirname(fileURLToPath(import.meta.url));
const domainRe = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const addressRe = /^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const portText = process.env.KINODE_MAIL_SETUP_PORT || '8080';
if (!/^\d{1,5}$/.test(portText) || Number(portText) < 1 || Number(portText) > 65535) throw new Error('KINODE_MAIL_SETUP_PORT must be a TCP port.');
const setupPort = Number(portText);
const launchFile = process.env.KINODE_MAIL_LAUNCH_FILE;
if (launchFile && !path.isAbsolute(launchFile)) throw new Error('KINODE_MAIL_LAUNCH_FILE must be an absolute path.');
const csrf = randomBytes(32).toString('base64url');
const failures = new Map();
let busy = false;

async function exists() {
  try { await access(configPath); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
async function writeLaunchPort(port) {
  if (!launchFile) return;
  try { await writeFile(launchFile, JSON.stringify({ port }) + '\n', { encoding: 'utf8' }); }
  catch (error) { console.error('Could not update Kinode Mail shortcut target:', error.message); }
}
function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function validCsrf(value) {
  if (typeof value !== 'string' || value.length !== csrf.length) return false;
  return timingSafeEqual(Buffer.from(value), Buffer.from(csrf));
}
function render(message = '', status = 200, value = {}) {
  const pick = (key, fallback) => esc(value[key] || fallback);
  const option = (key, id, label, fallback) => `<option value="${id}"${(value[key] || fallback) === id ? ' selected' : ''}>${label}</option>`;
  return { status, html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Set up Kinode Mail</title><link rel="icon" href="/site-logo"><style>
  :root{color-scheme:dark;font:16px system-ui,sans-serif;background:#111418;color:#f7f7f7}*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(circle at 90% 0%,#46280d 0,transparent 34%),#111418}main{max-width:860px;margin:5vh auto;padding:24px}header{display:flex;align-items:center;gap:14px;margin-bottom:28px}header img{width:42px;height:42px}h1{font-size:2rem;margin:0}p{color:#b8c3ce;line-height:1.5}.card{background:#1d242b;border:1px solid #39434d;border-radius:14px;padding:24px;margin:20px 0}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}label{display:block;color:#d6e0e8;font-size:.9rem}input,select{display:block;width:100%;margin-top:7px;padding:11px;border-radius:8px;border:1px solid #4b5a67;background:#111820;color:#fff;font:inherit}input:focus,select:focus{outline:2px solid #ff8800;outline-offset:1px}button{background:#ff8800;color:#111;border:0;border-radius:9px;padding:12px 22px;font:inherit;font-weight:700;cursor:pointer}.alert{padding:12px 16px;border-radius:8px;background:#5b231b;color:#fff}.note{font-size:.85rem}@media(max-width:650px){main{padding:15px}.grid{grid-template-columns:1fr}}
  </style></head><body><main><header><img src="/site-logo" alt=""><div><h1>Set up Kinode Mail</h1><p>One setup for webmail and hMailServer.</p></div></header>${message ? `<p class="alert" role="alert">${esc(message)}</p>` : ''}<form action="/setup" method="post"><input type="hidden" name="csrf" value="${csrf}"><section class="card"><h2>Administrator</h2><p>Use the native hMailServer Administrator password created by the installer. This is the only web administration identity. Kinode Mail keeps it in memory for an active admin session and never writes it to disk.</p><label>hMailServer Administrator password<input name="adminPassword" type="password" autocomplete="current-password" required></label></section><section class="card"><h2>First domain and mailbox</h2><div class="grid"><label>Domain (optional if already configured)<input name="domain" value="${pick('domain', '')}" placeholder="example.com"></label><label>Mailbox address (optional)<input name="address" type="email" value="${pick('address', '')}" placeholder="you@example.com"></label><label>Mailbox password<input name="mailboxPassword" type="password" minlength="12" autocomplete="new-password"></label></div><p class="note">Leave these blank to use existing domains and mailboxes. If you enter a mailbox, provide all three fields. You can add more later in Administration. Kinode Mail does not store the mailbox password.</p></section><section class="card"><h2>Webmail connection</h2><div class="grid"><label>Web port<input name="port" type="number" min="1" max="65535" value="${pick('port', setupPort)}" required></label><label>Public origin<input name="origin" type="url" value="${pick('origin', `http://localhost:${setupPort}`)}" required></label><label>IMAP host<input name="imapHost" value="${pick('imapHost', '127.0.0.1')}" required></label><label>IMAP port<input name="imapPort" type="number" min="1" max="65535" value="${pick('imapPort', '143')}" required></label><label>IMAP security<select name="imapMode">${option('imapMode', 'plain', 'Local loopback (hMailServer default)', 'plain')}${option('imapMode', 'tls', 'TLS', 'plain')}${option('imapMode', 'starttls', 'STARTTLS', 'plain')}</select></label><label>SMTP host<input name="smtpHost" value="${pick('smtpHost', '127.0.0.1')}" required></label><label>SMTP port<input name="smtpPort" type="number" min="1" max="65535" value="${pick('smtpPort', '25')}" required></label><label>SMTP security<select name="smtpMode">${option('smtpMode', 'plain', 'Local loopback (hMailServer default)', 'plain')}${option('smtpMode', 'tls', 'TLS', 'plain')}${option('smtpMode', 'starttls', 'STARTTLS', 'plain')}</select></label></div><p class="note">Unencrypted IMAP and SMTP are allowed only over this PC's loopback interface. Use HTTPS for any public webmail address.</p></section><button type="submit">Finish setup</button></form></main></body></html>` };
}

if (await exists()) {
  const { readConfig } = await import('./config.js');
  const current = await readConfig();
  if (current.mode !== 'bundled-hmail') throw new Error('This data directory belongs to a standalone Kinode Mail installation.');
  await writeLaunchPort(current.port);
  await import('./server.js');
} else {
  await writeLaunchPort(setupPort);
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'], formAction: ["'self'"], frameAncestors: ["'none'"] } } }));
  app.use(express.urlencoded({ extended: false, limit: '16kb' }));
  app.use(async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isDirectLoopback(req)) return res.sendStatus(403);
    if (!isSetupHost(req.headers.host, setupPort)) return res.sendStatus(403);
    if (await exists()) return res.sendStatus(410);
    next();
  });
  app.get('/health', (req, res) => res.json({ ok: true, phase: 'setup' }));
  app.get('/health/hmail', async (req, res) => {
    try { await hmail('probe', ''); res.json({ ok: true }); }
    catch (error) {
      console.error('hMailServer COM probe failed:', error.message);
      res.status(503).json({ ok: false });
    }
  });
  app.get('/site-logo', (req, res) => res.type('svg').send('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><rect width="48" height="48" rx="11" fill="#151515"/><path d="M14 12v24m20-24L22 24l12 12" fill="none" stroke="#ff8800" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>'));
  app.get('/', (req, res) => res.redirect('/setup'));
  app.get('/setup', (req, res) => { const page = render(); res.status(page.status).type('html').send(page.html); });
  let server;
  app.post('/setup', async (req, res) => {
    if (!validCsrf(req.body.csrf)) return res.sendStatus(403);
    if (busy) return res.sendStatus(409);
    const key = req.socket.remoteAddress;
    const attempts = failures.get(key);
    if (attempts && attempts.until > Date.now() && attempts.count >= 8) return res.sendStatus(429);
    busy = true;
    try {
      if (await exists()) return res.sendStatus(410);
      const domain = String(req.body.domain || '').trim().toLowerCase();
      const address = String(req.body.address || '').trim().toLowerCase();
      const mailboxPassword = String(req.body.mailboxPassword || '');
      const adminPassword = String(req.body.adminPassword || '');
      if ((domain && !domainRe.test(domain)) || ((address || mailboxPassword) && (!domain || !addressRe.test(address) || !address.endsWith('@' + domain) || mailboxPassword.length < 12 || mailboxPassword.length > 512)) || !adminPassword || adminPassword.length > 1024) throw new Error('Check the domain, mailbox address, and passwords.');
      const origin = req.body.origin === `http://localhost:${setupPort}` && String(req.body.port) !== String(setupPort) ? `http://localhost:${req.body.port}` : req.body.origin;
      const input = settings({ ...defaults, mode: 'bundled-hmail', bind: '127.0.0.1', port: req.body.port, origin, imapHost: req.body.imapHost, imapPort: req.body.imapPort, imapMode: req.body.imapMode, smtpHost: req.body.smtpHost, smtpPort: req.body.smtpPort, smtpMode: req.body.smtpMode });
      try { await hmail('ping', adminPassword); }
      catch (error) {
        if (error.message === 'Invalid hMailServer Administrator password') {
          const prior = failures.get(key);
          failures.set(key, { count: prior && prior.until > Date.now() ? prior.count + 1 : 1, until: Date.now() + 15 * 60 * 1000 });
        }
        throw error;
      }
      if (domain) await hmail('ensure-domain', adminPassword, { domain });
      if (address) await hmail('ensure-account', adminPassword, { domain, address, newPassword: mailboxPassword });
      await initializeBundled(input);
      await writeLaunchPort(input.port);
      failures.delete(key);
      res.setHeader('Connection', 'close');
      const localBase = input.origin.startsWith('https:') ? input.origin : `http://127.0.0.1:${input.port}`;
      res.once('finish', () => {
        server.close(async () => {
          try { await import('./server.js'); }
          catch (error) { console.error('Could not start Kinode Mail:', error); process.exitCode = 1; }
        });
      });
      res.type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Kinode Mail is ready</title><body style="font:18px system-ui;background:#111418;color:#fff;padding:8vw"><h1>Kinode Mail is ready</h1><p>Your webmail service is starting on port ${input.port}.</p><p><a style="color:#ff8800" href="${localBase}/admin/login">Open administration</a> or <a style="color:#ff8800" href="${localBase}/mail/login">sign in to a mailbox</a>.</p></body></html>`);
    } catch (error) {
      const page = render(error.message || 'Setup failed. Try again.', 400, req.body);
      res.status(page.status).type('html').send(page.html);
    } finally { busy = false; }
  });
  server = app.listen(setupPort, '127.0.0.1', () => console.log(`Kinode Mail setup listening on http://127.0.0.1:${setupPort}/setup`));
}
