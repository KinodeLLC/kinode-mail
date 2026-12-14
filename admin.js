import express from 'express';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { checkPassword, readConfig, updateConfig, settings } from './config.js';
import { themes, themeCss } from './themes.js';
import { loginDesigns } from './login-designs.js';
import { networkGuide } from './network-guide.js';
import { installMailServers } from './mail-server-installers.js';
import { hmail } from './bundled-hmail.js';
import { installBundledAdmin } from './bundled-admin.js';

const publicPath = name => fileURLToPath(new URL('./public/' + name, import.meta.url));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 256 * 1024, files: 1, fields: 20, parts: 22, fieldSize: 4096 } }).single('logo');
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const defaultLogo = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#181b20"/><rect x="7" y="12" width="34" height="25" rx="4" fill="#ff7a00"/><path d="m9 15 15 12 15-12" stroke="#181b20" stroke-width="3" fill="none"/></svg>';
const appearanceKeys = ['name', 'theme', 'accentMode', 'accent', 'loginDesign', 'sourceUrl'];
const connectionKeys = ['bind', 'port', 'origin', 'imapHost', 'imapPort', 'imapMode', 'smtpHost', 'smtpPort', 'smtpMode'];

export function installAdmin(app, api) {
  const { config, esc, csrfInput, checkCsrf, authLimit, countFail, clearFail, requireAdmin, sendPage, rotateSession, reclassifySession, markTrustedBrowser } = api;
  const bundled = config.mode === 'bundled-hmail';
  if (!bundled) installMailServers(app, { requireAdmin, sendPage });
  app.use('/previews', express.static(publicPath('previews'), { index: false }));
  app.get('/appearance.css', (req, res) => res.sendFile(publicPath('appearance.css')));
  function form(req) {
    return '<section class="card admin-auth"><form class="stack" action="/admin/login" method="post">' + csrfInput(req) +
      (bundled ? '<p>Use the hMailServer Administrator password created by the installer.</p>' : '<label>Administrator username<input name="username" autocomplete="username" required></label>') +
      '<label>Password<input name="password" type="password" autocomplete="current-password" required></label><div><button>Log in</button></div></form></section>';
  }
  app.get('/admin/login', (req, res) => req.session.admin ? res.redirect('/admin') : sendPage(req, res, 'Administrator login', form(req)));
  app.post('/admin/login', checkCsrf, authLimit('admin', req => bundled ? 'administrator' : req.body.username, false, async (req, res) => {
    let valid = false;
    if (bundled) {
      try { await hmail('ping', String(req.body.password || '')); valid = true; } catch { /* Use the same error for an invalid password or unavailable COM service. */ }
    } else valid = await checkPassword(config.admin, req.body.username, req.body.password);
    if (!valid) {
      countFail(req);
      return sendPage(req, res, 'Administrator login', form(req), 'Error: Check your login details.', 401);
    }
    clearFail(req);
    req.session.admin = true;
    if (bundled) req.session.adminPassword = String(req.body.password);
    rotateSession(req, res);
    markTrustedBrowser(req, res, 'admin', bundled ? 'administrator' : req.body.username);
    res.redirect('/admin');
  }, undefined, true));
  app.post('/admin/logout', checkCsrf, (req, res) => { delete req.session.admin; delete req.session.adminPassword; reclassifySession(req.sessionId); res.redirect('/mail/login'); });
  app.get('/source', (req, res) => res.redirect(config.sourceUrl));
  app.get('/site-logo', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    if (config.logo) return res.type('png').send(Buffer.from(config.logo, 'base64'));
    res.type('svg').send(defaultLogo.replace('#ff7a00', config.accent));
  });
  app.get('/brand.css', (req, res) => res.set('Cache-Control', 'no-cache').type('css').send(themeCss(config.theme, config.accent)));

  function sections(active) {
    const links = [['settings', '/admin', 'Connection settings'], ...(bundled ? [['hmail', '/admin/hmail', 'Domains and mailboxes']] : []), ['appearance', '/admin/appearance', 'Appearance'], ['network', '/admin/network', 'Router and DNS'], ...(!bundled ? [['servers', '/admin/mail-servers', 'Install a mail server']] : [])];
    return '<nav class="admin-nav" aria-label="Administration">' + links.map(([id, href, label]) => '<a href="' + href + '"' + (id === active ? ' aria-current="page"' : '') + '>' + label + '</a>').join('') + '</nav>';
  }
  function field(value, label, key, type = 'text') {
    return '<label>' + label + '<input required type="' + type + '" name="' + key + '" value="' + esc(value[key]) + '"></label>';
  }
  function select(value, label, key, options) {
    return '<label>' + label + '<select name="' + key + '">' + options.map(([id, text]) => '<option value="' + id + '"' + (value[key] === id ? ' selected' : '') + '>' + text + '</option>').join('') + '</select></label>';
  }
  function settingsForm(req, value) {
    const mode = [...(bundled ? [['plain', 'Local loopback only']] : []), ['tls', 'Implicit TLS'], ['starttls', 'Require STARTTLS']];
    return sections('settings') + '<form class="stack connection-form" method="post" action="/admin/settings">' + csrfInput(req) +
      '<section class="card stack"><h2>Mail servers</h2><p>Use the endpoints that accept your users’ full email addresses and mailbox passwords.</p>' +
      '<div class="endpoint-row">' + field(value, 'IMAP host', 'imapHost') + field(value, 'IMAP port', 'imapPort', 'number') + select(value, 'IMAP security', 'imapMode', mode) + '</div>' +
      '<div class="endpoint-row">' + field(value, 'SMTP host', 'smtpHost') + field(value, 'SMTP port', 'smtpPort', 'number') + select(value, 'SMTP security', 'smtpMode', mode) + '</div></section>' +
      '<section class="card stack"><h2>Web server</h2><div class="endpoint-row">' + (bundled ? '<label>Listen address<input name="bind" value="127.0.0.1" readonly></label>' : field(value, 'Listen address', 'bind')) + field(value, 'Web port', 'port', 'number') + '</div>' + field(value, 'Public origin', 'origin', 'url') +
      '<a href="/admin/network">View router ports and DNS records for this setup</a></section><div><button>Save settings</button></div><p>Restart webmail to apply connection changes.</p></form>' +
      '<form method="post" action="/admin/logout">' + csrfInput(req) + '<button class="secondary">Log out</button></form>';
  }
  function gallery(title, key, dir, options, value) {
    return '<fieldset class="choice-gallery"><legend>' + title + '</legend><div class="choice-grid">' + options.map(option =>
      '<label class="choice-tile"><img loading="lazy" src="/previews/' + dir + '/' + option.id + '.webp" alt=""><span><input required type="radio" name="' + key + '" value="' + option.id + '"' +
      (value[key] === option.id ? ' checked' : '') + '>' + esc(option.label) + '</span></label>').join('') + '</div></fieldset>';
  }
  function appearanceForm(req, value) {
    return sections('appearance') + '<form class="stack appearance-form" method="post" enctype="multipart/form-data" action="/admin/appearance">' + csrfInput(req) +
      gallery('Mail color theme', 'theme', 'themes', themes, value) + gallery('Login page design', 'loginDesign', 'logins', loginDesigns, value) +
      '<section class="card stack"><h2>Branding</h2>' + field(value, 'Site name', 'name') +
      select(value, 'Accent', 'accentMode', [['theme', 'Use the theme color'], ['custom', 'Use my custom color']]) + field(value, 'Custom color', 'accent', 'color') +
      '<label>Logo (PNG, up to 256 KB)<input type="file" name="logo" accept="image/png"></label><label><span><input type="checkbox" name="resetLogo" value="yes"> Restore default logo</span></label>' +
      field(value, 'Source code URL', 'sourceUrl', 'url') + '</section><div class="appearance-actions"><button>Save appearance</button></div></form>';
  }
  app.get('/admin', requireAdmin, async (req, res) => sendPage(req, res, 'Webmail administration', settingsForm(req, await readConfig()), req.query.saved === '1' ? 'Settings saved. Restart webmail to apply connection changes.' : ''));
  app.get('/admin/appearance', requireAdmin, async (req, res) => sendPage(req, res, 'Appearance', appearanceForm(req, await readConfig()), req.query.saved === '1' ? 'Appearance saved.' : ''));
  app.get('/admin/network', requireAdmin, async (req, res) => sendPage(req, res, 'Router and DNS', sections('network') + networkGuide(await readConfig(), esc)));

  async function save(req, res) {
    const appearance = req.path === '/admin/appearance';
    const keys = appearance ? appearanceKeys : [...connectionKeys, ...appearanceKeys];
    const inputs = Object.fromEntries(keys.filter(k => Object.hasOwn(req.body, k)).map(k => [k, req.body[k]]));
    // Older admin pages sent an explicit accent without the newer mode selector.
    if (inputs.accent !== undefined && inputs.accentMode === undefined) inputs.accentMode = 'custom';
    try {
      if (req.file && (req.file.buffer.length < 24 || !req.file.buffer.subarray(0, 8).equals(pngSignature) || req.file.buffer.toString('ascii', 12, 16) !== 'IHDR')) throw new Error('Choose a PNG image.');
      const next = await updateConfig(current => ({
        ...settings({ ...current, ...inputs }),
        logo: req.body.resetLogo === 'yes' ? null : req.file?.buffer.toString('base64') ?? current.logo ?? null
      }));
      for (const key of [...appearanceKeys, 'logo']) config[key] = next[key];
    } catch (error) {
      const current = await readConfig();
      const render = appearance ? appearanceForm : settingsForm;
      return sendPage(req, res, appearance ? 'Appearance' : 'Webmail administration', render(req, current), 'Error: ' + error.message, 400);
    }
    res.redirect(appearance ? '/admin/appearance?saved=1' : '/admin?saved=1');
  }
  app.post(['/admin/settings', '/admin/appearance'], requireAdmin, upload, checkCsrf, save);
  if (bundled) installBundledAdmin(app, api);
}
