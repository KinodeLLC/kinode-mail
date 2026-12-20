// Mailbox options kept by hMailServer (forwarding, automatic replies, filters)
// and the per-mailbox reading choices kept by webmail.

export class OptionError extends Error {
  constructor(message) { super(message); this.name = 'OptionError'; }
}

const addressRe = /^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/;
const folderRe = /^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,39}$/;
export const BLOCK_PREFIX = 'Kinode block: ';
export const FILTER_PREFIX = 'Kinode filter: ';
export const MAX_FILTERS = 100;
export const PAGE_SIZES = [25, 50, 75];

const FIELD = { from: 1, to: 2, cc: 3, subject: 4, body: 5 };
const FIELD_LABEL = { 1: 'From', 2: 'To', 3: 'Cc', 4: 'Subject', 5: 'Body', 6: 'Size', 7: 'Recipients', 8: 'Delivery attempts' };
const MATCH_LABEL = { 1: 'is', 2: 'contains', 3: 'is less than', 4: 'is greater than', 5: 'matches pattern', 6: 'does not contain', 7: 'is not', 8: 'matches' };
const ACTION = { delete: 1, forward: 2, move: 4 };

function text(value, limit) { return String(value ?? '').replace(/\r\n/g, '\n').slice(0, limit + 1); }
function checked(value) { return value === true || value === 'on' || value === '1' || value === 'true'; }
function address(value) { return String(value ?? '').trim().toLowerCase(); }
export function validAddress(value) { return addressRe.test(value) && value.length <= 254; }

// PowerShell reads its input through the console code page, so anything
// outside ASCII travels as a JSON escape.
export function asciiJson(value) {
  return JSON.stringify(value).replace(/[\u0080-\uffff]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
}

export function normalizeForward(body, mailbox) {
  const enabled = checked(body.enabled);
  const target = address(body.address);
  if (enabled && !target) throw new OptionError('Enter the address to forward to');
  if (target && !validAddress(target)) throw new OptionError('Enter one valid forwarding address');
  if (target && target === address(mailbox)) throw new OptionError('A mailbox cannot forward to itself');
  return { enabled, address: target, keepOriginal: body.keep === undefined ? true : body.keep !== 'remove' };
}

export function normalizeVacation(body, today = new Date()) {
  const on = checked(body.on);
  const subject = text(body.subject, 200).trim();
  const message = text(body.message, 4000).trim();
  const expiresDate = String(body.lastDay || '').trim();
  if (subject.length > 200) throw new OptionError('Keep the subject under 200 characters');
  if (message.length > 4000) throw new OptionError('Keep the reply under 4,000 characters');
  if (on && !message) throw new OptionError('Write the automatic reply before turning it on');
  if (expiresDate) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(expiresDate) ? new Date(expiresDate + 'T00:00:00Z') : null;
    if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== expiresDate) throw new OptionError('Choose a valid last day');
    const yesterday = new Date(today.getTime() - 36 * 60 * 60 * 1000).toISOString().slice(0, 10);
    if (on && expiresDate < yesterday) throw new OptionError('The last day has already passed');
  }
  return { on, subject, message, expires: Boolean(expiresDate), expiresDate };
}

export function normalizeFilter(body, mailbox, folders = []) {
  const criteria = [];
  const summary = [];
  for (const [name, field] of Object.entries(FIELD)) {
    if (name === 'cc') continue;
    const value = text(body[name], 200).trim();
    if (!value) continue;
    if (value.length > 200 || /[\n\0]/.test(value)) throw new OptionError('Keep each filter condition under 200 characters on one line');
    criteria.push({ field, match: 2, value });
    summary.push(`${name} "${value}"`);
  }
  if (!criteria.length) throw new OptionError('Add at least one condition so the filter does not match every message');
  const actions = [];
  const kind = String(body.action || '');
  if (kind === 'move') {
    const wanted = String(body.folder || '');
    const folder = folders.find(path => path.toLowerCase() === wanted.toLowerCase());
    if (!folder || !folderRe.test(folder) || folder.toLowerCase() === 'drafts') throw new OptionError('Choose a folder to move matching mail to');
    actions.push({ type: ACTION.move, folder, to: '' });
  } else if (kind === 'delete') {
    actions.push({ type: ACTION.delete, folder: '', to: '' });
  } else if (kind === 'forward') {
    const target = address(body.forwardTo);
    if (!validAddress(target) || target === address(mailbox)) throw new OptionError('Enter one valid address to forward matching mail to');
    actions.push({ type: ACTION.forward, folder: '', to: target });
  } else throw new OptionError('Choose what the filter does');
  return { name: (FILTER_PREFIX + summary.join(', ')).slice(0, 100), useAnd: true, criteria, actions };
}

export function blockFilter(value, mailbox) {
  const sender = address(value);
  if (!validAddress(sender)) throw new OptionError('Enter one valid address to block');
  if (sender === address(mailbox)) throw new OptionError('You cannot block your own address');
  return {
    name: BLOCK_PREFIX + sender,
    useAnd: false,
    // Matches a bare address and the "Name <address>" form without also
    // catching longer addresses that merely end the same way.
    criteria: [{ field: FIELD.from, match: 1, value: sender }, { field: FIELD.from, match: 2, value: `<${sender}>` }],
    actions: [{ type: ACTION.move, folder: 'Junk', to: '' }]
  };
}

function list(value) { return Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : []; }

export function normalizeOptions(data) {
  const forward = data?.forward || {}, vacation = data?.vacation || {};
  const rules = list(data?.rules).slice(0, 200).map(rule => ({
    id: Number(rule.id) || 0,
    name: String(rule.name || ''),
    active: Boolean(rule.active),
    useAnd: Boolean(rule.useAnd),
    criteria: list(rule.criteria).map(item => ({ predefined: item.predefined !== false, field: Number(item.field) || 0, header: String(item.header || ''), match: Number(item.match) || 0, value: String(item.value || '') })),
    actions: list(rule.actions).map(item => ({ type: Number(item.type) || 0, folder: String(item.folder || ''), to: String(item.to || '') }))
  })).filter(rule => rule.id > 0);
  const expiresDate = /^\d{4}-\d{2}-\d{2}$/.test(String(vacation.expiresDate || '')) && !String(vacation.expiresDate).startsWith('0000') ? String(vacation.expiresDate) : '';
  return {
    forward: { enabled: Boolean(forward.enabled), address: String(forward.address || ''), keepOriginal: forward.keepOriginal !== false },
    vacation: { on: Boolean(vacation.on), subject: String(vacation.subject || ''), message: String(vacation.message || ''), expires: Boolean(vacation.expires) && Boolean(expiresDate), expiresDate },
    blocked: rules.filter(rule => rule.name.startsWith(BLOCK_PREFIX)).map(rule => ({ id: rule.id, address: rule.name.slice(BLOCK_PREFIX.length) })),
    filters: rules.filter(rule => !rule.name.startsWith(BLOCK_PREFIX))
  };
}

export function describeFilter(rule, folderLabel = name => name) {
  const conditions = rule.criteria.map(item => `${item.predefined ? FIELD_LABEL[item.field] || 'Message' : item.header || 'Header'} ${MATCH_LABEL[item.match] || 'matches'} "${item.value}"`);
  const actions = rule.actions.map(item => item.type === 1 ? 'Delete it' : item.type === 2 ? `Forward it to ${item.to}` : item.type === 4 ? `Move it to ${folderLabel(item.folder)}` : item.type === 6 ? 'Stop later filters' : 'Run a server action').filter(Boolean);
  return {
    when: conditions.join(rule.useAnd ? ' and ' : ' or ') || 'Every message',
    then: actions.join(', then ') || 'No action',
    managed: rule.name.startsWith(FILTER_PREFIX)
  };
}

export const defaultPreferences = Object.freeze({ pageSize: 75, replyDefault: 'reply', images: 'ask' });

export function normalizePreferences(data) {
  const pageSize = Number(data?.pageSize);
  return {
    pageSize: PAGE_SIZES.includes(pageSize) ? pageSize : defaultPreferences.pageSize,
    replyDefault: data?.replyDefault === 'replyall' ? 'replyall' : 'reply',
    images: data?.images === 'always' ? 'always' : 'ask'
  };
}

export function pageWindow(count, pageSize, page) {
  const pages = Math.max(1, Math.ceil(count / pageSize));
  const current = Math.min(pages, Math.max(1, Number.isSafeInteger(page) ? page : 1));
  const last = count - (current - 1) * pageSize;
  const first = Math.max(1, last - pageSize + 1);
  const sequences = [];
  for (let sequence = first; sequence <= last; sequence++) sequences.push(sequence);
  return { page: current, pages, sequences, from: count ? (current - 1) * pageSize + 1 : 0, to: count ? (current - 1) * pageSize + sequences.length : 0 };
}
