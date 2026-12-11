import { hmail } from './bundled-hmail.js';

const domainRe = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const addressRe = /^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const validAddress = value => addressRe.test(value) && value.length <= 254;

export function installBundledAdmin(app, api) {
  const { esc, csrfInput, checkCsrf, requireAdmin, sendPage, revokeMailboxSessions } = api;
  const notice = message => String(message || '').slice(0, 180);
  const messageUrl = message => '/admin/hmail?message=' + encodeURIComponent(message);
  const password = req => req.session.adminPassword;
  const errorPage = (req, res, error) => sendPage(req, res, 'Mail administration', '<p><a href="/admin/hmail">Back to domains and mailboxes</a></p>', 'Error: ' + error.message, 400);

  app.get('/admin/hmail', requireAdmin, async (req, res) => {
    let data;
    try { data = await hmail('list', password(req)); }
    catch { delete req.session.admin; delete req.session.adminPassword; return res.redirect('/admin/login'); }
    const domains = (data.domains || []).map(domain => `<section class="card"><h2>${esc(domain.name)}</h2><p>${domain.accounts.length} mailbox${domain.accounts.length === 1 ? '' : 'es'}</p><table class="table"><thead><tr><th>Address</th><th>Status</th><th>Manage</th></tr></thead><tbody>${domain.accounts.map(account => `<tr><td>${esc(account.address)}</td><td>${account.active ? 'Active' : 'Disabled'}</td><td><a href="/admin/hmail/account?address=${encodeURIComponent(account.address)}">Password / remove</a></td></tr>`).join('') || '<tr><td colspan="3">No mailboxes yet</td></tr>'}</tbody></table><h3>Add mailbox</h3><form class="stack" method="post" action="/admin/hmail/mailboxes">${csrfInput(req)}<input type="hidden" name="domain" value="${esc(domain.name)}"><label>Email address<input name="address" type="email" placeholder="name@${esc(domain.name)}" required></label><label>Initial password (12 or more characters)<input name="newPassword" type="password" minlength="12" autocomplete="new-password" required></label><button>Add mailbox</button></form></section>`).join('');
    const addDomain = `<section class="card"><h2>Add a domain</h2><form class="stack" method="post" action="/admin/hmail/domains">${csrfInput(req)}<label>Domain name<input name="domain" placeholder="example.com" required></label><button>Add domain</button></form><p>Add the domain's DNS records before receiving outside mail.</p></section>`;
    sendPage(req, res, 'Domains and mailboxes', '<p><a href="/admin">Connection settings</a></p>' + domains + addDomain, notice(req.query.message));
  });
  app.post('/admin/hmail/domains', requireAdmin, checkCsrf, async (req, res) => {
    const domain = String(req.body.domain || '').trim().toLowerCase();
    if (!domainRe.test(domain)) return res.redirect(messageUrl('Error: Invalid domain name.'));
    try { await hmail('add-domain', password(req), { domain }); return res.redirect(messageUrl(`Added ${domain}.`)); }
    catch (error) { return res.redirect(messageUrl(`Error: ${error.message}`)); }
  });
  app.post('/admin/hmail/mailboxes', requireAdmin, checkCsrf, async (req, res) => {
    const domain = String(req.body.domain || '').trim().toLowerCase();
    const address = String(req.body.address || '').trim().toLowerCase();
    const newPassword = String(req.body.newPassword || '');
    if (!domainRe.test(domain) || !validAddress(address) || !address.endsWith('@' + domain) || newPassword.length < 12 || newPassword.length > 512) return res.redirect(messageUrl('Error: Check the email address and password.'));
    try { await hmail('add-account', password(req), { domain, address, newPassword }); return res.redirect(messageUrl(`Added ${address}.`)); }
    catch (error) { return res.redirect(messageUrl(`Error: ${error.message}`)); }
  });
  app.get('/admin/hmail/account', requireAdmin, (req, res) => {
    const address = String(req.query.address || '').trim().toLowerCase();
    if (!validAddress(address)) return res.redirect('/admin/hmail');
    const body = `<section class="card"><h2>Change password for ${esc(address)}</h2><form class="stack" method="post" action="/admin/hmail/password">${csrfInput(req)}<input type="hidden" name="address" value="${esc(address)}"><label>New password (12 or more characters)<input type="password" name="newPassword" minlength="12" autocomplete="new-password" required></label><button>Change password</button></form></section><section class="card"><h2>Remove mailbox</h2><p>Deleting ${esc(address)} permanently removes its stored messages.</p><form class="stack" method="post" action="/admin/hmail/delete">${csrfInput(req)}<input type="hidden" name="address" value="${esc(address)}"><label>Type the full address to confirm<input name="confirm" autocomplete="off" required></label><button class="danger">Delete mailbox</button></form></section><p><a href="/admin/hmail">Back to domains and mailboxes</a></p>`;
    sendPage(req, res, address, body);
  });
  app.post('/admin/hmail/password', requireAdmin, checkCsrf, async (req, res) => {
    const address = String(req.body.address || '').trim().toLowerCase();
    const newPassword = String(req.body.newPassword || '');
    if (!validAddress(address) || newPassword.length < 12 || newPassword.length > 512) return errorPage(req, res, new Error('Check the email address and password.'));
    try { await hmail('set-password', password(req), { domain: address.split('@')[1], address, newPassword }); await revokeMailboxSessions(address); return res.redirect(messageUrl(`Changed password for ${address}.`)); }
    catch (error) { return errorPage(req, res, error); }
  });
  app.post('/admin/hmail/delete', requireAdmin, checkCsrf, async (req, res) => {
    const address = String(req.body.address || '').trim().toLowerCase();
    if (!validAddress(address) || String(req.body.confirm || '').trim().toLowerCase() !== address) return errorPage(req, res, new Error('Confirmation did not match.'));
    try { await hmail('delete-account', password(req), { domain: address.split('@')[1], address }); await revokeMailboxSessions(address, true); return res.redirect(messageUrl(`Removed ${address}.`)); }
    catch (error) { return errorPage(req, res, error); }
  });
}
