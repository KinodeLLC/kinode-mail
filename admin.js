import multer from 'multer';
import { checkPassword, readConfig, saveConfig, settings } from './config.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 256 * 1024, files: 1, fields: 20, parts: 22, fieldSize: 4096 } }).single('logo');
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const defaultLogo = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#181b20"/><rect x="7" y="12" width="34" height="25" rx="4" fill="#ff7a00"/><path d="m9 15 15 12 15-12" stroke="#181b20" stroke-width="3" fill="none"/></svg>';

export function installAdmin(app, api) {
  const { config, esc, csrfInput, checkCsrf, loginLimit, countFail, clearFail, requireAdmin, sendPage } = api;
  function form(req) {
    return '<section class="card"><form class="stack" action="/admin/login" method="post">' + csrfInput(req) +
      '<label>Administrator username<input name="username" autocomplete="username" required></label>' +
      '<label>Password<input name="password" type="password" autocomplete="current-password" required></label><div><button>Log in</button></div></form></section>';
  }
  app.get('/admin/login', (req, res) => req.session.admin ? res.redirect('/admin') : sendPage(req, res, 'Administrator login', form(req)));
  app.post('/admin/login', checkCsrf, loginLimit, async (req, res) => {
    if (!await checkPassword(config.admin, req.body.username, req.body.password)) {
      countFail(req);
      return sendPage(req, res, 'Administrator login', form(req), 'Error: Check your login details.', 401);
    }
    clearFail(req);
    req.session.admin = true;
    res.redirect('/admin');
  });
  app.post('/admin/logout', checkCsrf, (req, res) => { delete req.session.admin; res.redirect('/mail/login'); });
  app.get('/source', (req, res) => res.redirect(config.sourceUrl));
  app.get('/site-logo', (req, res) => {
    if (config.logo) return res.type('png').send(Buffer.from(config.logo, 'base64'));
    res.type('svg').send(defaultLogo.replace('#ff7a00', config.accent));
  });
  app.get('/brand.css', (req, res) => {
    const palette = config.theme === 'midnight' ? '.work-body,.reader-pane,.reader-content,.page-body,.login-shell{background:#10172a}.mail-sidebar,.site-header,.login-main,.page-main .card{background:#171f35}.mail-list,.message-row{background:#1d2842}' : '';
    res.type('css').send(':root{--accent:' + config.accent + ';--login-orange:' + config.accent + ';--accent-selection:color-mix(in srgb,var(--accent) 19%,#202328);--accent-border:color-mix(in srgb,var(--accent) 54%,#272b30);--accent-tint:color-mix(in srgb,var(--accent) 23%,#22252b);--accent-shade:color-mix(in srgb,var(--accent) 68%,#121418);--accent-hover:color-mix(in srgb,' + config.accent + ' 85%,white)}' + palette);
  });

  function settingsForm(req, value) {
    const input = (label, key, type = 'text') => '<label>' + label + '<input required type="' + type + '" name="' + key + '" value="' + esc(value[key]) + '"></label>';
    const choice = (label, key, values) => '<label>' + label + '<select name="' + key + '">' + values.map(([code, title]) => '<option value="' + code + '"' + (value[key] === code ? ' selected' : '') + '>' + title + '</option>').join('') + '</select></label>';
    const mode = [['tls', 'Implicit TLS'], ['starttls', 'Require STARTTLS']];
    return '<form class="stack" method="post" enctype="multipart/form-data" action="/admin/settings">' + csrfInput(req) +
      '<section class="card stack"><h2>Mail servers</h2><p>Use the endpoints that accept your users’ full email addresses and mailbox passwords.</p>' +
      input('IMAP host', 'imapHost') + input('IMAP port', 'imapPort', 'number') + choice('IMAP security', 'imapMode', mode) +
      input('SMTP host', 'smtpHost') + input('SMTP port', 'smtpPort', 'number') + choice('SMTP security', 'smtpMode', mode) + '</section>' +
      '<section class="card stack"><h2>Web server</h2>' + input('Listen address', 'bind') + input('Web port', 'port', 'number') + input('Public origin', 'origin', 'url') + '</section>' +
      '<section class="card stack"><h2>Appearance</h2>' + input('Site name', 'name') + input('Accent color', 'accent', 'color') +
      choice('Theme', 'theme', [['charcoal', 'Charcoal'], ['midnight', 'Midnight']]) +
      '<label>Upload a PNG logo (up to 256 KB)<input type="file" name="logo" accept="image/png"></label><label><span><input type="checkbox" name="resetLogo" value="yes"> Restore default logo</span></label>' +
      input('Source code URL for this installation', 'sourceUrl', 'url') + '</section><div><button>Save settings</button></div><p>Restart the webmail process to apply saved settings.</p></form>' +
      '<form method="post" action="/admin/logout">' + csrfInput(req) + '<button class="secondary">Log out</button></form>';
  }
  app.get('/admin', requireAdmin, async (req, res) => sendPage(req, res, 'Webmail administration', settingsForm(req, await readConfig()), req.query.saved === '1' ? 'Settings saved. Restart webmail to apply them.' : ''));
  app.post('/admin/settings', requireAdmin, upload, checkCsrf, async (req, res) => {
    let next;
    try {
      next = settings(req.body);
      if (req.file && (req.file.buffer.length < 24 || !req.file.buffer.subarray(0, 8).equals(pngSignature) || req.file.buffer.toString('ascii', 12, 16) !== 'IHDR')) throw new Error('Choose a PNG image.');
    } catch (error) {
      return sendPage(req, res, 'Webmail administration', settingsForm(req, await readConfig()), 'Error: ' + error.message, 400);
    }
    const current = await readConfig();
    const logo = req.body.resetLogo === 'yes' ? null : req.file?.buffer.toString('base64') || current.logo || null;
    await saveConfig({ ...current, ...next, logo });
    res.redirect('/admin?saved=1');
  });
}
