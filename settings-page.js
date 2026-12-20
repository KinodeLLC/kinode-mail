// The Settings page: one tab at a time, shown in place of the message list and
// reading pane.
import { aiTab, linksTab, themesTab } from './settings-extras.js';
import { MAX_FILTERS, PAGE_SIZES, describeFilter } from './mailbox-options.js';

export const SETTINGS_TABS = [
  ['general', 'General'],
  ['display', 'Display'],
  ['themes', 'Themes'],
  ['forwarding', 'Forwarding and mail apps'],
  ['autoreply', 'Automatic reply'],
  ['filters', 'Filters and blocked senders'],
  ['offline', 'Offline'],
  ['ai', 'AI Inbox'],
  ['links', 'Links'],
  ['security', 'Password and passkeys']
];
export const SERVER_OPTION_TABS = ['forwarding', 'autoreply', 'filters'];
// Server options need the bundled hMailServer. Other mail servers keep only the
// tabs webmail can handle by itself.
export function settingsTabs(serverOptions) {
  if (serverOptions) return SETTINGS_TABS;
  return SETTINGS_TABS.filter(([id]) => !['autoreply', 'filters'].includes(id)).map(([id, label]) => id === 'forwarding' ? [id, 'Mail apps'] : id === 'security' ? [id, 'Passkeys'] : [id, label]);
}
export function settingsTab(value, serverOptions) { return settingsTabs(serverOptions).some(([id]) => id === value) ? value : 'general'; }

function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function card(title, description, body, { id = '', scope = '' } = {}) {
  return `<section class="setting-card"${id ? ` id="${id}"` : ''}><div class="setting-intro"><h2>${title}</h2><p>${description}</p>${scope ? `<span class="setting-scope">${scope}</span>` : ''}</div><div class="setting-fields">${body}</div></section>`;
}
function choice(name, value, label, { checked = false, hint = '', attrs = '' } = {}) {
  return `<label class="choice"><input type="radio" name="${name}" value="${value}"${checked ? ' checked' : ''} ${attrs}><span><strong>${label}</strong>${hint ? `<small>${hint}</small>` : ''}</span></label>`;
}
function choices(legend, items) { return `<fieldset class="choice-group"><legend>${legend}</legend>${items.join('')}</fieldset>`; }
function field(label, control, hint = '') { return `<div class="field"><label>${label}${control}</label>${hint ? `<small>${hint}</small>` : ''}</div>`; }
const THIS_BROWSER = 'Saved in this browser';
const THIS_MAILBOX = 'Saved with this mailbox';

function generalTab({ csrf, settings }) {
  const reading = `<form method="post" action="/mail/settings/general">${csrf}
    ${field('Messages per page', `<select name="pageSize">${PAGE_SIZES.map(size => `<option value="${size}"${settings.pageSize === size ? ' selected' : ''}>${size}</option>`).join('')}</select>`, 'Older mail is one click away with the Older and Newer links under the list.')}
    ${choices('Default reply', [
      choice('replyDefault', 'reply', 'Reply', { checked: settings.replyDefault !== 'replyall', hint: 'Answer only the sender.' }),
      choice('replyDefault', 'replyall', 'Reply all', { checked: settings.replyDefault === 'replyall', hint: 'Include everyone on the message.' })
    ])}
    ${choices('Images from senders', [
      choice('images', 'ask', 'Ask before showing', { checked: settings.images !== 'always', hint: 'Remote images stay hidden until you choose Show images. Senders cannot tell that you opened the message.' }),
      choice('images', 'always', 'Always show', { checked: settings.images === 'always', hint: 'Messages load their images as soon as you open them.' })
    ])}
    <div class="form-actions"><button class="primary-action" type="submit">Save changes</button></div></form>`;
  const alerts = `${choices('Desktop notifications', [
      choice('notifications', 'off', 'Off', { checked: true, attrs: 'data-preference' }),
      choice('notifications', 'on', 'Notify me about new mail', { attrs: 'data-preference', hint: 'Shows while webmail is open in a tab, even when the tab is in the background.' })
    ])}<p class="setting-status" data-notification-status aria-live="polite"></p>
    ${choices('New mail sound', [
      choice('sound', 'on', 'Play a short chime', { checked: true, attrs: 'data-preference' }),
      choice('sound', 'off', 'Silent', { attrs: 'data-preference' })
    ])}`;
  const keys = [['c', 'Compose'], ['/', 'Search'], ['j / k', 'Older / newer message'], ['o or Enter', 'Open'], ['u', 'Back to the list'], ['r', 'Reply'], ['a', 'Reply all'], ['f', 'Forward'], ['e', 'Archive'], ['#', 'Delete'], ['s', 'Star or unstar'], ['g then i', 'Go to Inbox'], ['?', 'Show this list']];
  const shortcuts = `${choices('Keyboard shortcuts', [
      choice('shortcuts', 'off', 'Off', { checked: true, attrs: 'data-preference' }),
      choice('shortcuts', 'on', 'On', { attrs: 'data-preference' })
    ])}<details class="shortcut-list"><summary>See the shortcuts</summary><dl>${keys.map(([key, action]) => `<div><dt><kbd>${esc(key)}</kbd></dt><dd>${action}</dd></div>`).join('')}</dl></details>`;
  const signature = `<form method="post" action="/mail/settings/signature">${csrf}${field('Your signature', `<textarea id="signature-text" name="signature" maxlength="2000" rows="6" placeholder="Name, role, and contact information">${esc(settings.signature)}</textarea>`)}<div class="form-actions"><button class="primary-action" type="submit">Save signature</button></div></form>`;
  return card('Reading and replying', 'How lists page and how messages open.', reading, { scope: THIS_MAILBOX })
    + card('Notifications', 'Hear and see when new mail arrives.', alerts, { scope: THIS_BROWSER })
    + card('Keyboard shortcuts', 'Move through mail without the mouse.', shortcuts, { scope: THIS_BROWSER })
    + card('Signature', 'Added to new messages, replies, and forwards from this address on every device.', signature, { id: 'signature', scope: THIS_MAILBOX });
}

function displayTab() {
  const pref = 'data-preference';
  return card('Appearance', 'Choose how webmail looks.', choices('Contrast', [
      choice('contrast', 'standard', 'Standard', { checked: true, attrs: pref }),
      choice('contrast', 'high', 'High contrast', { attrs: pref })
    ]) + choices('Text size', [
      choice('zoom', 'normal', 'Normal', { checked: true, attrs: pref }),
      choice('zoom', 'large', 'Large', { attrs: pref }),
      choice('zoom', 'larger', 'Larger', { attrs: pref })
    ]), { scope: THIS_BROWSER })
    + card('Message list', 'Control how much space each email takes.', choices('Density', [
      choice('density', 'comfortable', 'Comfortable', { checked: true, attrs: pref }),
      choice('density', 'compact', 'Compact', { attrs: pref })
    ]), { scope: THIS_BROWSER })
    + card('Reading pane', 'Choose where a message opens when you select it.', choices('Layout', [
      choice('readingPane', 'right', 'On the right', { checked: true, attrs: pref, hint: 'The list stays visible beside the message.' }),
      choice('readingPane', 'full', 'Full width', { attrs: pref, hint: 'The message replaces the list.' })
    ]), { scope: THIS_BROWSER })
    + card('Email colours', 'How the body of a message is drawn.', choices('Message body', [
      choice('messageColors', 'original', 'Original', { checked: true, attrs: pref, hint: 'Shows each email as its sender designed it, on a white page.' }),
      choice('messageColors', 'dark', 'Match the theme', { attrs: pref, hint: 'Uses the site theme behind the message and adjusts its text to fit. Some designs lose logos or sections this way.' })
    ]) + choices('Area around the message', [
      choice('lightPane', 'off', 'Match the theme', { checked: true, attrs: pref }),
      choice('lightPane', 'on', 'Light', { attrs: pref })
    ]), { scope: THIS_BROWSER });
}

function unavailable(error) {
  return `<div class="setting-unavailable" role="alert"><strong>These settings could not be loaded from the mail server.</strong><span>${esc(error || 'Try again in a moment.')}</span></div>`;
}
const confirmPassword = hint => field('Mailbox password', '<input type="password" name="currentPassword" autocomplete="current-password" maxlength="1024">', hint);

function forwardingTab({ csrf, options, optionsError, endpoints = [], serverOptions }) {
  let forwarding = unavailable(optionsError);
  if (options) {
    const forward = options.forward;
    forwarding = `<form method="post" action="/mail/settings/forwarding">${csrf}
      ${choices('Incoming mail', [
        choice('enabled', 'off', 'Do not forward', { checked: !forward.enabled }),
        choice('enabled', 'on', 'Forward every new message to another address', { checked: forward.enabled })
      ])}
      ${field('Forward to', `<input type="email" name="address" value="${esc(forward.address)}" maxlength="254" autocomplete="off" placeholder="name@example.com">`)}
      ${field('After forwarding', `<select name="keep"><option value="keep"${forward.keepOriginal ? ' selected' : ''}>Keep a copy in this mailbox</option><option value="remove"${forward.keepOriginal ? '' : ' selected'}>Do not keep a copy here</option></select>`)}
      ${confirmPassword('Needed when you turn forwarding on or change the address.')}
      <div class="form-actions"><button class="primary-action" type="submit">Save forwarding</button><span class="form-note">To forward only some mail, <a href="/mail/settings?tab=filters">create a filter</a>.</span></div></form>`;
  }
  const rows = endpoints.map(item => `<tr><th scope="row">${esc(item.use)}</th><td>${esc(item.host)}</td><td>${esc(item.port)}</td><td>${esc(item.security)}</td></tr>`).join('');
  const apps = rows ? `<div class="table-wrap"><table class="setting-table"><thead><tr><th scope="col">Use</th><th scope="col">Server</th><th scope="col">Port</th><th scope="col">Security</th></tr></thead><tbody>${rows}</tbody></table></div><p class="form-note">Sign in with your full email address and mailbox password. IMAP keeps folders in step on every device.</p>` : '<p class="form-note">Ask your mail administrator for the server names and ports. Sign in with your full email address and mailbox password.</p>';
  return (serverOptions ? card('Forwarding', 'Send a copy of everything that arrives to another address.', forwarding, { id: 'forwarding', scope: 'Applied by the mail server' }) : '')
    + card('Mail apps', 'Settings for Outlook, Thunderbird, Apple Mail, and phone mail apps.', apps, { id: 'mail-apps' });
}

function autoreplyTab({ csrf, options, optionsError }) {
  if (!options) return card('Automatic reply', 'Tell people you are away.', unavailable(optionsError));
  const reply = options.vacation;
  return card('Automatic reply', 'Answers incoming mail for you while you are away.', `<form method="post" action="/mail/settings/autoreply">${csrf}
    ${choices('Status', [
      choice('on', 'off', 'Off', { checked: !reply.on }),
      choice('on', 'on', 'Send an automatic reply', { checked: reply.on })
    ])}
    ${field('Last day', `<input type="date" name="lastDay" value="${esc(reply.expires ? reply.expiresDate : '')}">`, 'Optional. Replies stop by themselves after this day.')}
    ${field('Subject', `<input type="text" name="subject" value="${esc(reply.subject)}" maxlength="200" placeholder="Out of office">`)}
    ${field('Message', `<textarea name="message" rows="7" maxlength="4000" placeholder="I am away until Monday and will reply when I am back.">${esc(reply.message)}</textarea>`)}
    <div class="form-actions"><button class="primary-action" type="submit">Save automatic reply</button></div></form>`, { scope: 'Applied by the mail server' });
}

function filtersTab({ csrf, options, optionsError, folders, folderName, filterFill = {} }) {
  if (!options) return card('Filters', 'Sort mail as it arrives.', unavailable(optionsError));
  const fill = name => ` value="${esc(String(filterFill[name] || '').slice(0, 200))}"`;
  const existing = options.filters.map(rule => {
    const text = describeFilter(rule, folderName);
    return `<li class="rule-row${rule.active ? '' : ' is-off'}"><div><strong>${esc(text.when)}</strong><span>${esc(text.then)}${rule.active ? '' : ' · turned off on the server'}${text.managed ? '' : ' · created outside webmail'}</span></div><form method="post" action="/mail/settings/filters/delete">${csrf}<input type="hidden" name="id" value="${rule.id}"><button class="quiet-button" type="submit">Delete</button></form></li>`;
  }).join('');
  const last = ['archive', 'junk', 'trash'];
  const targets = folders.filter(path => !['inbox', 'drafts', 'sent'].includes(path.toLowerCase())).sort((a, b) => last.indexOf(a.toLowerCase()) - last.indexOf(b.toLowerCase())).map(path => `<option value="${esc(path)}">${esc(folderName(path))}</option>`).join('');
  const full = options.filters.length + options.blocked.length >= MAX_FILTERS;
  const create = full ? `<p class="form-note">This mailbox has the maximum of ${MAX_FILTERS} filters and blocked senders. Delete one to add another.</p>` : `<form class="rule-form" method="post" action="/mail/settings/filters">${csrf}
    <h3>Create a filter</h3><p class="form-note">A message must match every box you fill in.</p>
    <div class="field-grid">${field('From', `<input type="text" name="from" maxlength="200" autocomplete="off" placeholder="newsletter@example.com" ${fill('from')}>`)}${field('To', `<input type="text" name="to" maxlength="200" autocomplete="off"${fill('to')}>`)}${field('Subject contains', `<input type="text" name="subject" maxlength="200" autocomplete="off"${fill('subject')}>`)}${field('Body contains', `<input type="text" name="body" maxlength="200" autocomplete="off"${fill('has')}>`)}</div>
    <fieldset class="choice-group rule-actions"><legend>When a message matches</legend>
      <label class="choice"><input type="radio" name="action" value="move" checked><span><strong>Move it to</strong></span><select name="folder" aria-label="Folder">${targets}</select></label>
      <label class="choice"><input type="radio" name="action" value="forward"><span><strong>Forward it to</strong></span><input type="email" name="forwardTo" maxlength="254" autocomplete="off" placeholder="name@example.com" aria-label="Forward to"></label>
      <label class="choice"><input type="radio" name="action" value="delete"><span><strong>Delete it</strong><small>Deleted on arrival. It does not go to Trash.</small></span></label>
    </fieldset>
    ${confirmPassword('Only needed for a filter that forwards mail.')}
    <div class="form-actions"><button class="primary-action" type="submit">Create filter</button></div></form>`;
  const blocked = options.blocked.map(item => `<li class="rule-row"><div><strong>${esc(item.address)}</strong><span>New mail from this address goes to Spam</span></div><form method="post" action="/mail/settings/blocked/delete">${csrf}<input type="hidden" name="id" value="${item.id}"><button class="quiet-button" type="submit">Unblock</button></form></li>`).join('');
  const block = full ? '' : `<form class="inline-form" method="post" action="/mail/settings/blocked">${csrf}${field('Block an address', '<input type="email" name="address" maxlength="254" autocomplete="off" placeholder="sender@example.com" required>')}<button class="primary-action" type="submit">Block</button></form>`;
  return card('Filters', 'Sort, forward, or delete new mail as it arrives. Filters do not change mail that is already here.', `<ul class="rule-list">${existing || '<li class="rule-empty">No filters yet.</li>'}</ul>${create}`, { id: 'filters', scope: 'Applied by the mail server' })
    + card('Blocked senders', 'Mail from these addresses skips the Inbox and lands in Spam, where you can still find it.', `<ul class="rule-list">${blocked || '<li class="rule-empty">No blocked senders.</li>'}</ul>${block}`, { id: 'blocked', scope: 'Applied by the mail server' });
}

function offlineTab() {
  const body = `<div data-offline-settings hidden>
    <label class="switch-row"><input type="checkbox" data-offline-enable><span><strong>Enable offline mail</strong><small>Keeps recent mail in this browser so you can read it, search it, and write replies without a connection.</small></span></label>
    ${field('Keep mail from the last', '<select data-offline-days><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option></select>')}
    <fieldset class="choice-group"><legend>When I sign out</legend>
      <label class="choice"><input type="radio" name="offlineSignOut" value="remove" data-offline-signout checked><span><strong>Remove offline mail from this computer</strong><small>Best for a shared or public computer.</small></span></label>
      <label class="choice"><input type="radio" name="offlineSignOut" value="keep" data-offline-signout><span><strong>Keep offline mail on this computer</strong><small>Anyone who can use this browser profile could read it.</small></span></label>
    </fieldset>
    <p class="setting-status" data-offline-status aria-live="polite"></p>
    <div class="form-actions"><button class="primary-action" type="button" data-offline-sync>Sync now</button><button class="quiet-button" type="button" data-offline-clear>Remove offline mail now</button></div>
    <h3>Outbox</h3><p class="form-note">Messages you send while offline wait here and go out when the connection returns.</p><ul class="rule-list" data-outbox-list><li class="rule-empty">Nothing waiting to send.</li></ul>
  </div><p class="setting-unavailable" data-offline-unsupported hidden><strong>This browser cannot keep mail offline.</strong><span>Offline mail needs a current browser, a normal (not private) window, and an https:// address.</span></p>`;
  return card('Offline mail', 'Read, search, and reply without an internet connection.', body, { id: 'offline', scope: THIS_BROWSER });
}

function securityTab({ csrf, serverOptions }) {
  const password = `<form method="post" action="/mail/settings/password">${csrf}
    ${field('Current password', '<input type="password" name="currentPassword" autocomplete="current-password" maxlength="1024" required>')}
    ${field('New password', '<input type="password" name="newPassword" autocomplete="new-password" minlength="12" maxlength="128" required>', 'At least 12 characters.')}
    ${field('Repeat new password', '<input type="password" name="confirmPassword" autocomplete="new-password" minlength="12" maxlength="128" required>')}
    <div class="form-actions"><button class="primary-action" type="submit">Change password</button><span class="form-note">Other devices and mail apps signed in to this mailbox will need the new password.</span></div></form>`;
  const passkeys = `<div id="passkeys"><label class="passkey-password-label" for="passkey-password">Confirm mailbox password</label><input id="passkey-password" type="password" autocomplete="current-password" placeholder="Mailbox password"><div class="passkey-actions"><button type="button" data-add-passkey="passkey">Add a passkey</button><button type="button" data-add-passkey="securityKey">Add a security key</button></div><p class="passkey-feedback" data-passkey-feedback aria-live="polite"></p><div class="passkey-list" data-passkey-list></div></div>`;
  return (serverOptions ? card('Password', 'Change the password for this mailbox.', password, { id: 'password' }) : '')
    + card('Passkeys and security keys', 'Sign in without typing your mailbox password. For passkey sign-in, this server keeps an encrypted copy of your mailbox password. Keys work on the mail hostname where you add them.', passkeys);
}

export function renderSettingsPage(view) {
  const tab = settingsTab(view.tab, view.serverOptions);
  const tabs = settingsTabs(view.serverOptions).map(([id, label]) => `<a href="/mail/settings?tab=${id}"${id === tab ? ' class="active" aria-current="page"' : ''}>${label}</a>`).join('');
  const body = { general: generalTab, display: displayTab, forwarding: forwardingTab, autoreply: autoreplyTab, filters: filtersTab, offline: offlineTab, security: securityTab, themes: themesTab, ai: aiTab, links: linksTab }[tab](view, { card, choice });
  const message = String(view.message || '').slice(0, 180);
  const failed = message.startsWith('Error:');
  const notice = message ? `<p class="settings-notice${failed ? ' is-error' : ''}" role="${failed ? 'alert' : 'status'}">${esc(failed ? message.slice(6).trim() : message)}</p>` : '';
  return `<section class="settings-page" aria-labelledby="settings-title" data-settings-tab="${tab}"><header class="settings-top"><div><p class="reader-kicker">${esc(view.mailbox)}</p><h1 id="settings-title">Settings</h1></div><a class="settings-close" href="/mail">Back to Inbox</a></header><nav class="settings-tabs" aria-label="Settings sections">${tabs}</nav><div class="settings-scroll"><div class="settings-body">${notice}${body}</div></div></section>`;
}
