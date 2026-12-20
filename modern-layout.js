// Markup for the modern layout: a full-width message list, with messages
// opening in its place.
import { CATEGORIES } from './message-snippet.js';

const glyphs = {
  inbox: '<path d="M4 4h16v16H4z"/><path d="M4 14h5a3 3 0 0 0 6 0h5"/>',
  star: '<path d="m12 3 2.7 5.8 6.3.8-4.6 4.4 1.2 6.3L12 17.2l-5.6 3.1 1.2-6.3L3 9.6l6.3-.8L12 3Z"/>',
  sent: '<path d="M4 5v14l16-7L4 5Zm0 7h8"/>',
  drafts: '<path d="M6 3h8l4 4v14H6zM14 3v4h4"/>',
  purchases: '<path d="M5 8h14v12H5zM9 8V6a3 3 0 0 1 6 0v2"/>',
  social: '<circle cx="9" cy="8" r="3"/><path d="M3 19v-1a6 6 0 0 1 12 0v1zM15.5 5.2a3 3 0 0 1 0 5.6M18 19h3v-1a5.5 5.5 0 0 0-3.5-5"/>',
  updates: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-9.5v.5"/>',
  forums: '<path d="M3 4h13v9H7l-4 3zM19 8h2v12l-4-3H9v-2"/>',
  promotions: '<path d="M4 4h7l9 9-7 7-9-9z"/><path d="M8 7.9v.2"/>',
  more: '<path d="m6 9 6 6 6-6"/>',
  all: '<path d="M6 4h15v12H6zM6 5l7.5 6L21 5M3 8v12h15"/>',
  archive: '<path d="M4 7h16v13H4zM4 7l2-3h12l2 3M12 10v6m-3-3 3 3 3-3"/>',
  junk: '<path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z"/><path d="M12 7v6m0 3v.5"/>',
  trash: '<path d="M6 7h12v14H6zM4 7h16M9 7V4h6v3M10 11v6m4-6v6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  label: '<path d="M3 6h12l6 6-6 6H3z" fill="currentColor"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  compose: '<path d="m4 16-1 5 5-1L20 8l-4-4z"/>',
  refresh: '<path d="M19 8a8 8 0 1 0 1 6M20 4v5h-5"/>',
  prev: '<path d="m15 5-7 7 7 7"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  back: '<path d="M20 12H4m7-7-7 7 7 7"/>',
  unread: '<path d="M15 6H3v13h18v-9M3 7l9 6 4-2.7"/><circle cx="19" cy="5" r="2.5" fill="currentColor"/>',
  read: '<path d="m3 10 9-6 9 6v10H3zM3 10l9 6 9-6"/>',
  theme: '<path d="M12 3a9 9 0 1 0 0 18c2 0 2-1.5 1.3-2.5-.8-1.2 0-2.5 1.5-2.5H17a4 4 0 0 0 4-4c0-5-4-9-9-9Z"/><path d="M7.5 11v.1M10 7.5v.1M14.5 7.5v.1M17 11v.1"/>',
  offline: '<path d="M7 18a4 4 0 0 1-.5-8 6 6 0 0 1 11.3 1.5A3.3 3.3 0 0 1 17 18zM12 11v5m-2-2 2 2 2-2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7m0 2.5v.3"/>',
  inboxSpark: '<path d="M4 12v8h16v-8h-5a3 3 0 0 1-6 0z"/><path d="M12 1c.4 2.6 1.4 3.6 4 4-2.6.4-3.6 1.4-4 4-.4-2.6-1.4-3.6-4-4 2.6-.4 3.6-1.4 4-4Z" fill="currentColor"/>',
  mark: '<path d="m6 6 5 6-5 6m6-12 5 6-5 6"/>',
  clip: '<path d="M6 3h8l4 4v14H6z"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  caret: '<path d="m6 15 6-6 6 6"/>'
};
export function glyph(name, size = 20) {
  return `<svg class="icon" data-icon="${name}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyphs[name] || glyphs.label}</svg>`;
}
const categoryLabel = id => CATEGORIES.find(([key]) => key === id)?.[1] || '';

export function modernRow(row, { esc, star = '' }) {
  const chip = row.category ? `<span class="row-chip">${esc(categoryLabel(row.category))}</span>` : '';
  const names = row.attachments || [];
  const files = names.length ? `<span class="row-files">${names.slice(0, 2).map(name => `<span>${glyph('clip', 14)}<b>${esc(name)}</b></span>`).join('')}${names.length > 2 ? `<span>+${names.length - 2}</span>` : ''}</span>` : '';
  const mark = `<span class="row-mark${row.important ? ' is-important' : ''}"${row.important ? ' title="The sender marked this important"' : ''}>${glyph('mark', 18)}</span>`;
  const text = `<span class="row-text">${chip}<span class="message-subject">${esc(row.subject)}</span>${row.snippet ? `<span class="row-snippet"><i> - </i>${esc(row.snippet)}</span>` : ''}</span>`;
  return `${star}<a class="message-row${row.selected ? ' selected' : ''}${row.unread ? ' unread' : ''}"${row.href ? ` href="${esc(row.href)}"` : ''}>${mark}<strong class="row-sender">${esc(row.sender)}</strong>${text}<time datetime="${esc(row.iso || '')}">${esc(row.time)}</time>${files}</a>`;
}

export function modernSection(title, range, key) {
  return `<div class="row-section"><button type="button" data-section-toggle="${key}" aria-label="Show or hide ${title}">${glyph('caret', 18)}<span>${title}</span></button><small>${range}</small></div>`;
}

export function modernToolbar({ csrf, folder, esc, url, paging, junk, trash, pageHref }) {
  const action = (value, label, name) => `<button name="action" value="${value}" title="${label}" aria-label="${label}" disabled>${glyph(name)}</button>`;
  const arrow = (page, label, name) => page >= 1 && page <= paging.pages ? `<a class="round" href="${esc(pageHref(page))}" title="${label}" aria-label="${label}">${glyph(name)}</a>` : `<span class="round" aria-disabled="true">${glyph(name)}</span>`;
  const spam = trash ? '' : action(junk ? 'inbox' : 'junk', junk ? 'Not spam' : 'Report spam', junk ? 'inbox' : 'junk');
  const arrows = paging.pages > 1 ? `<nav class="list-arrows" aria-label="Message pages">${arrow(paging.page - 1, 'Newer', 'prev')}${arrow(paging.page + 1, 'Older', 'next')}</nav>` : '';
  return `<div class="list-heading"><form id="bulk-form" class="bulk-toolbar" method="post" action="/mail/bulk" data-bulk-form>${csrf}<input type="hidden" name="folder" value="${esc(folder)}"><label class="select-all-label" title="Select all shown messages"><input type="checkbox" data-select-all aria-label="Select all shown messages"></label><div class="bulk-actions">${action('archive', 'Archive', 'archive')}${spam}${action('delete', 'Delete', 'trash')}${action('unread', 'Mark as unread', 'unread')}${action('read', 'Mark as read', 'read')}${action('flag', 'Star', 'star')}</div><span class="bulk-count" data-selected-count>0 selected</span></form><a class="icon-button round" href="/mail?folder=${url(folder)}" title="Refresh" aria-label="Refresh">${glyph('refresh')}</a><span class="list-range" data-message-count>${paging.label}</span>${arrows}</div>`;
}

export function modernSidebar({ csrf, folderLink, folder, category, customLinks, aiActive }) {
  const categories = CATEGORIES.map(([id, label]) => `<div class="folder-row${category === id ? ' current-folder' : ''}"><a class="folder-link${category === id ? ' active' : ''}" href="/mail?folder=INBOX&category=${id}"${category === id ? ' aria-current="page"' : ''} title="${label}">${glyph(id)}<span>${label}</span></a></div>`).join('');
  const open = ['all mail', 'archive', 'junk', 'trash'].includes(folder.toLowerCase());
  return `<aside id="mail-folders" class="mail-sidebar"><a class="sidebar-compose" href="/mail/compose">${glyph('compose', 22)}<span>Compose</span></a><div class="sidebar-scroll"><nav class="folder-nav primary-folders" aria-label="Folders">${folderLink('INBOX')}<div class="folder-row${aiActive ? ' current-folder' : ''}"><a class="folder-link${aiActive ? ' active' : ''}" href="/mail/ai"${aiActive ? ' aria-current="page"' : ''} title="AI Inbox">${glyph('inboxSpark')}<span>AI Inbox</span></a></div>${['Starred', 'Sent', 'Drafts'].map(folderLink).join('')}<div class="sidebar-categories">${categories}</div></nav><details class="sidebar-more"${open ? ' open' : ''}><summary>${glyph('more')}<span class="when-closed">More</span><span class="when-open">Less</span></summary><nav class="folder-nav" aria-label="More folders">${['All Mail', 'Archive', 'Junk', 'Trash'].map(folderLink).join('')}</nav></details><div class="sidebar-labels-head"><strong>Labels</strong><details class="label-create"><summary title="Create label" aria-label="Create label">${glyph('plus')}</summary><form method="post" action="/mail/folders">${csrf}<label>New label<input name="name" maxlength="40" required placeholder="Project name"></label><button type="submit">Create</button></form></details></div><nav class="folder-nav label-nav" aria-label="Labels">${customLinks || '<p class="label-empty">No labels yet</p>'}</nav></div></aside>`;
}

export function modernFolderGlyph(name) {
  return glyph({ inbox: 'inbox', starred: 'star', sent: 'sent', drafts: 'drafts', 'all mail': 'all', archive: 'archive', junk: 'junk', trash: 'trash' }[name.toLowerCase()] || 'label');
}

export function modernRail() {
  const item = (href, label, name) => `<a class="round" href="${href}" title="${label}" aria-label="${label}">${glyph(name)}</a>`;
  return `<nav class="side-rail" aria-label="Shortcuts">${item('/mail/settings?tab=themes', 'Themes', 'theme')}${item('/mail/settings?tab=general', 'Signature and reading', 'compose')}${item('/mail/settings?tab=offline', 'Offline mail', 'offline')}${item('/mail/help', 'Help', 'help')}</nav>`;
}
export const menuButton = `<button type="button" class="round menu-toggle" aria-controls="mail-folders" data-view-action="folderPane" aria-label="Show or hide folder names" title="Main menu">${glyph('menu', 24)}</button>`;

export const SAMPLE_ROWS = [
  { sender: 'Garden Club', subject: 'Spring planting day', snippet: 'Bring gloves and a friend. We start at nine by the greenhouse.', category: 'updates', time: '9:38 PM', unread: true },
  { sender: 'Corner Bakery', subject: 'Two loaves for one this weekend', snippet: 'Saturday and Sunday only, while they last.', category: 'promotions', time: '8:56 PM', unread: true },
  { sender: 'Sam Rivera', subject: 'Photos from the lake', snippet: 'Here are the ones I like best. Tell me which you want printed.', attachments: ['lake.jpg', 'dock.jpg', 'boat.jpg'], important: true, time: '6:44 PM', unread: true },
  { sender: 'City Library', subject: 'Your books are due Friday', snippet: 'Renew online or drop them in the box out front.', category: 'updates', time: 'Dec 18' }
];
