// Open message, top-right menus, and AI Inbox for the modern layout.
import { glyph } from './modern-layout.js';

export function agoText(date, now = Date.now()) {
  const minutes = Math.round((now - new Date(date).getTime()) / 60000);
  if (!Number.isFinite(minutes) || minutes < 0) return '';
  const say = (count, unit) => `${count} ${unit}${count === 1 ? '' : 's'} ago`;
  if (minutes < 1) return 'just now';
  if (minutes < 60) return say(minutes, 'minute');
  if (minutes < 1440) return say(Math.floor(minutes / 60), 'hour');
  return minutes < 43200 ? say(Math.floor(minutes / 1440), 'day') : '';
}
function mailDate(date) {
  if (!date) return '';
  const sameDay = new Date(date).toDateString() === new Date().toDateString();
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const day = date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  const ago = agoText(date);
  return (sameDay ? time : `${day}, ${time}`) + (ago ? ` (${ago})` : '');
}
export function listInfo(mail) {
  const list = mail.headers?.get?.('list') || {};
  const unsubscribe = list.unsubscribe || {}, pick = value => Array.isArray(value) ? value[0] : value;
  let href = '';
  try { const target = new URL(pick(unsubscribe.url)); if (['https:', 'http:'].includes(target.protocol)) href = target.href; } catch { /* No web address. */ }
  const address = String(pick(unsubscribe.mail) || '');
  const [to, query = ''] = address.split('?');
  if (!href && /^[^\s@<>]+@[^\s@<>]+$/.test(to)) href = `/mail/compose?to=${encodeURIComponent(to)}&subject=${encodeURIComponent(new URLSearchParams(query).get('subject') || 'unsubscribe')}`;
  const id = list.id && typeof list.id === 'object' ? list.id.id || list.id.name || '' : list.id || '';
  return { href, id: String(id).slice(0, 200) };
}
const menuIcons = {
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>', tune: '<path d="M3 6h10m4 0h4M15 3.5v5M3 12h4m4 0h10M9 9.5v5M3 18h10m4 0h4M15 15.5v5"/>',
  reply: '<path d="m9 6-6 6 6 6M3 12h10a7 7 0 0 1 7 7"/>', forward: '<path d="m15 6 6 6-6 6m6-6H11a7 7 0 0 0-7 7"/>', block: '<circle cx="12" cy="12" r="9"/><path d="M5.6 18.4 18.4 5.6"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>', print: '<path d="M7 8V3h10v5M7 17H3V8h18v9h-4M7 14h10v7H7z"/>', download: '<path d="M12 3v12m-5-5 5 5 5-5M4 20h16"/>', code: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6"/>',
  open: '<path d="M10 4H4v16h16v-6M14 3h7v7M21 3l-10 10"/>', dots: '<path d="M12 5v.1M12 12v.1M12 19v.1" stroke-width="3"/>', grid: '<path d="M5 5v.1M12 5v.1M19 5v.1M5 12v.1M12 12v.1M19 12v.1M5 19v.1M12 19v.1M19 19v.1" stroke-width="3.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="m12 2 1.5 3 3.3.5 2.7-1 1 2.5-1.8 2.6.8 3.2 2.5 1.8-1.5 2.3-3.2.1-2.2 2.3-.6 2.7h-3l-.8-2.8-2.8-1.6-3 .6-1.4-2.6 1.9-2.3-.2-3.3-2.4-2 1.3-2.4 3 .2 2.5-2.1z"/>',
  spark: '<path d="M12 2c.8 6 4 9.2 10 10-6 .8-9.2 4-10 10-.8-6-4-9.2-10-10 6-.8 9.2-4 10-10Z"/>', check: '<path d="m4 12 5 5L20 6"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6l4 2"/>', link: '<path d="M10 14a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2M14 10a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2"/>', pencil: '<path d="m4 16-1 5 5-1L20 8l-4-4z"/>'
};
export function menuGlyph(name, size = 20) {
  return menuIcons[name] ? `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${menuIcons[name]}</svg>` : glyph(name, size);
}

export function modernReader(view) {
  const { esc, url, csrf, folder, folderLabel, uid, mail, flagged, content, attachments, messageUrl, category, serverFilters, backHref, destinations, position, newer, older, me } = view;
  const name = folder.toLowerCase(), from = mail.from?.value?.[0] || {}, sender = from.name || from.address || 'Unknown sender', address = String(from.address || '').toLowerCase();
  const fields = `${csrf}<input type="hidden" name="folder" value="${esc(folder)}"><input type="hidden" name="uid" value="${uid}">`;
  const form = (endpoint, value, label, icon, className = 'round', inner = '') => `<form method="post" action="${endpoint}">${fields}<button class="${className}"${value ? ` name="action" value="${value}"` : ''}${inner ? '' : ` title="${label}" aria-label="${label}"`}>${menuGlyph(icon)}${inner}</button></form>`;
  const item = (endpoint, value, label, icon) => form(endpoint, value, label, icon, '', `<span>${label}</span>`);
  const link = (href, label, icon, extra = '') => `<a href="${esc(href)}"${extra}>${menuGlyph(icon)}<span>${label}</span></a>`;
  const filterHref = `/mail/settings?tab=filters&from=${url(address)}#filters`;
  const inFiling = ['trash', 'junk'].includes(name);
  const replyHref = `/mail/compose?mode=reply&${messageUrl}`, allHref = `/mail/compose?mode=replyall&${messageUrl}`, forwardHref = `/mail/compose?mode=forward&${messageUrl}`;
  const spam = inFiling ? item('/mail/action', 'inbox', 'Move to Inbox', 'inbox') : item('/mail/action', 'junk', 'Report spam', 'junk');
  const block = serverFilters && address && address !== me ? `<form method="post" action="/mail/settings/blocked">${csrf}<input type="hidden" name="address" value="${esc(address)}"><button>${menuGlyph('block')}<span>Block “${esc(sender.slice(0, 40))}”</span></button></form>` : '';
  const arrow = (target, label, icon) => target ? `<a class="round" href="${esc(target)}" title="${label}" aria-label="${label}">${menuGlyph(icon)}</a>` : `<span class="round" aria-disabled="true">${menuGlyph(icon)}</span>`;
  const bar = `<div class="reader-bar"><a class="round" href="${esc(backHref)}" title="Back" aria-label="Back to the list">${menuGlyph('back')}</a><span class="bar-gap"></span>${inFiling ? form('/mail/action', 'inbox', 'Move to Inbox', 'inbox') : form('/mail/action', 'archive', 'Archive', 'archive') + form('/mail/action', 'junk', 'Report spam', 'junk')}${form('/mail/delete', '', 'Delete', 'trash')}<span class="bar-divider"></span>${form('/mail/action', 'unread', 'Mark as unread', 'unread')}<details class="pop-menu"><summary class="round" title="Move to" aria-label="Move to">${menuGlyph('label')}</summary><div class="menu-list"><strong>Move to</strong><form class="menu-move" method="post" action="/mail/action">${fields}<input type="hidden" name="action" value="move">${destinations.map(entry => `<button name="target" value="${esc(entry.path)}">${menuGlyph('label')}<span>${esc(entry.label)}</span></button>`).join('')}</form></div></details><details class="pop-menu"><summary class="round" title="More" aria-label="More">${menuGlyph('dots')}</summary><div class="menu-list">${item('/mail/action', flagged ? 'unflag' : 'flag', flagged ? 'Remove star' : 'Add star', 'star')}${link(allHref, 'Reply all', 'reply')}${serverFilters ? '<hr>' + link(filterHref, 'Filter messages like these', 'filter') : ''}</div></details><span class="bar-position">${position}</span>${position ? arrow(newer, 'Newer', 'prev') + arrow(older, 'Older', 'next') : ''}</div>`;
  const info = listInfo(mail), outside = info.href.startsWith('http') ? ' target="_blank" rel="noopener noreferrer"' : '';
  const row = (label, value) => value ? `<div><dt>${label}:</dt><dd>${value}</dd></div>` : '';
  const people = value => esc((value || []).map(person => person.name ? `${person.name} <${person.address}>` : person.address).join(', '));
  const mailedBy = /@([^\s<>@]+)>?\s*$/.exec(String(mail.headers?.get?.('return-path')?.text || mail.headers?.get?.('return-path') || ''))?.[1] || '';
  const toMe = (mail.to?.value || []).length === 1 && mail.to.value[0].address?.toLowerCase() === me;
  const details = `<details class="sender-details"><summary aria-label="Show message details"><b>to ${toMe ? 'me' : people(mail.to?.value) || 'me'}</b><i></i></summary><dl>${row('from', `<strong>${esc(sender)}</strong> &lt;${esc(address)}&gt;`)}${row('reply-to', people(mail.replyTo?.value))}${row('to', people(mail.to?.value))}${row('cc', people(mail.cc?.value))}${row('bcc', people(mail.bcc?.value))}${row('date', mail.date ? esc(mail.date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })) : '')}${row('subject', esc(mail.subject || '(no subject)'))}${row('mailing list', info.id ? `&lt;${esc(info.id)}&gt;${serverFilters ? ` <a href="${esc(filterHref)}">Filter messages from this sender</a>` : ''}` : '')}${row('mailed-by', esc(mailedBy))}${row('unsubscribe', info.href ? `<a href="${esc(info.href)}"${outside}>Unsubscribe from this mailing list</a>` : '')}</dl></details>`;
  const more = `<details class="pop-menu message-more"><summary class="round" title="More" aria-label="More message actions">${menuGlyph('dots')}</summary><div class="menu-list align-right">${link(replyHref, 'Reply', 'reply')}${link(allHref, 'Reply all', 'reply')}${link(forwardHref, 'Forward', 'forward')}<hr>${item('/mail/delete', '', 'Delete', 'trash')}${item('/mail/action', 'unread', 'Mark as unread', 'unread')}<hr>${block}${spam}<hr>${serverFilters ? link(filterHref, 'Filter messages like this', 'filter') : ''}<button type="button" data-print-message>${menuGlyph('print')}<span>Print</span></button>${link(`/mail/original?${messageUrl}&download=1`, 'Download message', 'download')}${link(`/mail/original?${messageUrl}`, 'Show original', 'code', ' target="_blank" rel="noopener"')}</div></details>`;
  const chips = `<span class="subject-chip">${esc(folderLabel)}${name === 'inbox' ? `<form method="post" action="/mail/action">${fields}<button name="action" value="archive" title="Remove from Inbox" aria-label="Remove from Inbox">×</button></form>` : ''}</span>${category ? `<a class="subject-chip" href="/mail?folder=INBOX&category=${category.id}">${esc(category.label)}</a>` : ''}`;
  const hue = [...(address || sender)].reduce((total, letter) => total + letter.charCodeAt(0), 0) % 360;
  return `${bar}<article class="reader-sheet"><header class="sheet-head"><h2>${esc(mail.subject || '(no subject)')} ${chips}</h2><button type="button" class="round" data-print-message title="Print" aria-label="Print">${menuGlyph('print')}</button><a class="round" href="/mail/message?${messageUrl}" target="_blank" rel="noopener" title="Open in a new window" aria-label="Open in a new window">${menuGlyph('open')}</a></header><div class="sheet-sender"><span class="sheet-avatar" style="--avatar-hue:${hue}">${esc([...sender][0]?.toUpperCase() || '?')}</span><div class="sender-meta"><p><strong>${esc(sender)}</strong> <span>&lt;${esc(address)}&gt;</span>${info.href ? `<a href="${esc(info.href)}"${outside}>Unsubscribe</a>` : ''}</p>${details}</div><div class="sender-right"><time>${esc(mailDate(mail.date))}</time>${form('/mail/action', flagged ? 'unflag' : 'flag', flagged ? 'Remove star' : 'Star', 'star', `round${flagged ? ' is-starred' : ''}`)}<a class="round" href="${replyHref}" title="Reply" aria-label="Reply">${menuGlyph('reply')}</a>${more}</div></div>${attachments}${content}<footer class="sheet-foot"><a href="${replyHref}">${menuGlyph('reply')}Reply</a><a href="${allHref}">${menuGlyph('reply')}Reply all</a><a href="${forwardHref}">${menuGlyph('forward')}Forward</a></footer></article>`;
}

export function modernTopIcons({ esc, links }) {
  const tiles = links.map(item => {
    const hue = [...item.name].reduce((total, letter) => total + letter.charCodeAt(0) * 7, 0) % 360;
    return `<a class="app-tile" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer"><span style="--avatar-hue:${hue}">${esc([...item.name][0]?.toUpperCase() || '?')}</span><b>${esc(item.name)}</b></a>`;
  }).join('');
  return `<a class="round" href="/mail/help" title="Help" aria-label="Help">${glyph('help', 24)}</a><a class="round" href="/mail/settings" title="Settings" aria-label="Settings">${menuGlyph('gear', 24)}</a><a class="round spark" href="/mail/ai" title="AI Inbox" aria-label="AI Inbox">${menuGlyph('spark', 24)}</a><details class="pop-menu app-menu"><summary class="round" title="Your links" aria-label="Your links">${menuGlyph('grid', 24)}</summary><div class="app-panel"><div class="app-card"><header><strong>Your links</strong><a class="round" href="/mail/settings?tab=links" title="Edit your links" aria-label="Edit your links">${menuGlyph('pencil')}</a></header>${tiles ? `<div class="app-grid">${tiles}</div>` : '<p>Put the sites you use most here. Choose the pencil to add some.</p>'}</div></div></details>`;
}

export function aiInboxPage({ esc, csrf, name, ai, digest, running, error, ready }) {
  const open = message => `/mail/message?folder=${encodeURIComponent(message.folder)}&uid=${message.uid}`;
  const sources = messages => `<details class="ai-sources"><summary aria-label="Show ${messages.length} source message${messages.length === 1 ? '' : 's'}">${menuGlyph('link', 12)}${messages.length}</summary><div>${messages.map(message => `<a href="${esc(open(message))}">${esc(message.subject || '(no subject)')}</a>`).join('')}</div></details>`;
  const act = (id, action, label, icon) => `<form method="post" action="/mail/ai/item">${csrf}<input type="hidden" name="id" value="${esc(id)}"><button class="round" name="action" value="${action}" title="${label}" aria-label="${label}">${menuGlyph(icon)}</button></form>`;
  if (ai.mode === 'off') return `<section class="ai-page"><div class="ai-wrap"><h1>Let AI sort your inbox</h1><p class="ai-lead">AI Inbox reads your recent mail and gives you a short list of to-dos and topics. Pick the AI service to use. You can use an API key, or the AI plan you already pay for.</p><p class="ai-lead">The senders, subjects, dates, and opening text of up to 50 recent Inbox messages go to the service you pick. Nothing is sent until you set one up.</p><a class="ai-primary" href="/mail/settings?tab=ai">Set up AI Inbox</a></div></section>`;
  const todo = item => `<li><div><h3>${esc(item.title)}</h3><p>${esc(item.detail)} ${sources(item.messages)}</p></div><a class="ai-primary" href="${item.action === 'reply' ? `/mail/compose?mode=reply&folder=INBOX&uid=${item.messages[0].uid}` : esc(open(item.messages[0]))}">${menuGlyph(item.action === 'reply' ? 'reply' : 'unread')}${item.action === 'reply' ? 'Reply' : 'View'}</a>${act(item.id, 'later', 'Remind me tomorrow', 'clock')}${act(item.id, 'done', 'Mark as done', 'check')}</li>`;
  const topic = item => `<li><header><span>${esc(item.emoji || '📌')}</span>${act(item.id, 'done', 'Dismiss', 'close')}</header><h3>${esc(item.title)}</h3><p>${esc(item.summary)} ${sources(item.messages)}</p></li>`;
  const count = (total, word) => `<em>${total} ${word}${total === 1 ? '' : 's'}</em>`;
  const heading = digest ? `Hi ${esc(name)}! You have ${count(digest.todos.length, 'to-do')} and ${count(digest.topics.length, 'topic')} to catch up on.` : `Hi ${esc(name)}!`;
  const refresh = running ? `<span class="ai-updated" role="status">Reading your inbox…</span>` : `<form method="post" action="/mail/ai/refresh">${csrf}<button class="ai-updated">${digest ? `Updated ${agoText(digest.updated)}` : 'Read my inbox'}${menuGlyph('refresh', 14)}</button></form>`;
  const notice = error ? `<p class="ai-error" role="alert">${esc(error)} <a href="/mail/settings?tab=ai">AI settings</a></p>` : !ready && !running ? '<p class="ai-error">Your computer is not connected. <a href="/mail/settings?tab=ai">Start the helper</a> to update this page.</p>' : '';
  const todos = digest?.todos || [], topics = digest?.topics || [];
  return `<section class="ai-page"${running ? ' data-ai-running' : ''}><div class="ai-wrap"><div class="ai-head"><h1>${heading}</h1>${refresh}</div>${notice}${todos.length ? `<h2>Suggested to-dos</h2><ul class="ai-todos">${todos.slice(0, 3).map(todo).join('')}</ul>${todos.length > 3 ? `<details class="ai-more"><summary>${glyph('more')}Show ${todos.length - 3} more</summary><ul class="ai-todos">${todos.slice(3).map(todo).join('')}</ul></details>` : ''}` : digest ? '<p class="ai-lead">Nothing needs you right now.</p>' : ''}</div>${topics.length ? `<div class="ai-band"><div class="ai-wrap"><h2>Topics to catch up on</h2><ul class="ai-topics">${topics.map(topic).join('')}</ul><p class="ai-foot">AI can make mistakes. Open the message before you act on it.</p></div></div>` : ''}</section>`;
}
