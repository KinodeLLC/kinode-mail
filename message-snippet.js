// Short body previews, mail categories, and attachment names for the modern
// list. Results stay in memory because a message never changes under its UID.
import { simpleParser } from 'mailparser';

const PREFIX_BYTES = 24 * 1024;
const BATCH_SIZE = 10;
const MAX_CACHED = 6000;
export const CATEGORY_SCAN = 200;
export const CATEGORIES = [['purchases', 'Purchases'], ['social', 'Social'], ['updates', 'Updates'], ['forums', 'Forums'], ['promotions', 'Promotions']];
const cache = new Map();

const social = /(?:^|[@.])(?:facebook|facebookmail|instagram|twitter|x|linkedin|pinterest|reddit|redditmail|tiktok|snapchat|discord|discordapp|nextdoor|tumblr|threads|bsky|meetup|quora)\.(?:com|net|app|co)$/i;
const purchases = /\b(?:order (?:confirm|confirmed|received|placed|shipped|update|number|#)|your (?:order|receipt|invoice|purchase|package|delivery)|receipt (?:for|from)|payment (?:received|confirmation)|has (?:shipped|been (?:shipped|delivered))|out for delivery|delivered:|tracking number|invoice)\b/i;
const automated = /^(?:no-?reply|do-?not-?reply|notifications?|alerts?|accounts?|security|support|service|billing|updates?|info|mailer|team|welcome|verify)\b/i;
const selling = /\b(?:\d{1,2}% off|sale|deals?|coupon|discount|save (?:up to )?[$\d]|limited time|free shipping|offer|clearance|promo|black friday|cyber monday|shop now|last chance)\b/i;

export function categorize({ from = '', subject = '', headers = new Map() }) {
  const domain = from.slice(from.lastIndexOf('@') + 1), name = from.slice(0, from.lastIndexOf('@'));
  const has = key => headers.has(key);
  const precedence = String(headers.get('precedence') || '');
  if (social.test(domain)) return 'social';
  if (purchases.test(subject) && (automated.test(name) || has('list-unsubscribe') || has('auto-submitted') || has('feedback-id') || /order|receipt|shop|store/i.test(from))) return 'purchases';
  if ((has('list') && has('list-post')) || (/list/i.test(precedence) && !has('list-unsubscribe')) || has('x-mailing-list') || has('list-post')) return 'forums';
  if (has('list-unsubscribe') || has('list') || /bulk/i.test(precedence) || has('feedback-id')) return automated.test(name) && !selling.test(subject) ? 'updates' : 'promotions';
  if (automated.test(name) || has('auto-submitted')) return 'updates';
  return '';
}

export function snippetText(value, limit = 220) {
  return String(value || '')
    .replace(/\[(?:cid|image)[^\]]*\]/gi, ' ').replace(/[[(<]?https?:\/\/\S+/gi, ' ')
    .replace(/[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\ufeff]/g, '')
    .replace(/[-_=*~•·.]{4,}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
}

const entities = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: '\u2019', lsquo: '\u2018', ldquo: '\u201c', rdquo: '\u201d', ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', zwnj: '', shy: '', copy: '\u00a9', reg: '\u00ae', bull: '\u2022' };
export function htmlText(html) {
  return String(html || '').replace(/<!--[\s\S]*?(?:-->|$)/g, ' ').replace(/<(style|script|head|title)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ').replace(/<\/?(?:a|b|i|em|strong|span|font|u)\b[^>]*>/gi, '').replace(/<[^>]*(?:>|$)/g, ' ')
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (match, decimal, hex, name) => {
      if (name) return entities[name.toLowerCase()] ?? match;
      const code = decimal ? Number(decimal) : parseInt(hex, 16);
      return code > 31 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ' ';
    });
}

export function attachmentNames(structure) {
  const names = [];
  const walk = (node, depth) => {
    if (!node || depth > 8 || names.length >= 20) return;
    const name = node.dispositionParameters?.filename || node.parameters?.name;
    if (String(node.disposition || '').toLowerCase() === 'attachment') names.push(String(name || 'Attachment').slice(0, 80));
    for (const child of node.childNodes || []) walk(child, depth + 1);
  };
  walk(structure, 0);
  return names;
}

async function describe(message, parser) {
  const result = { snippet: '', text: '', category: '', attachments: attachmentNames(message.bodyStructure), important: false };
  if (!Buffer.isBuffer(message.source) || message.source.length > PREFIX_BYTES) return result;
  try {
    const parsed = await parser(message.source, { skipImageLinks: true, skipTextToHtml: true, skipHtmlToText: true, maxHtmlLengthToParse: PREFIX_BYTES });
    const headers = new Map([...parsed.headers].map(([key, value]) => [key, typeof value === 'string' ? value : '']));
    for (const { key } of parsed.headerLines || []) if (!headers.has(key)) headers.set(key, '');
    result.text = snippetText(parsed.text || htmlText(parsed.html), 700);
    result.snippet = result.text.slice(0, 220);
    result.category = categorize({ from: String(parsed.from?.value?.[0]?.address || ''), subject: String(parsed.subject || ''), headers });
    result.important = /^high$/i.test(String(parsed.priority || ''));
  } catch { /* The row still shows its subject. */ }
  return result;
}

// Call with the folder already open. Returns details by UID.
export async function messageDetails(client, mailbox, uids, { parser = simpleParser } = {}) {
  const base = JSON.stringify([mailbox.toLowerCase(), client.mailbox.path, String(client.mailbox.uidValidity)]);
  const found = new Map(), missing = [];
  for (const uid of uids) {
    const entry = cache.get(base + uid);
    if (entry) { found.set(uid, entry); cache.delete(base + uid); cache.set(base + uid, entry); } else missing.push(uid);
  }
  for (let offset = 0; offset < missing.length; offset += BATCH_SIZE) {
    const batch = missing.slice(offset, offset + BATCH_SIZE);
    let fetched;
    try { fetched = await client.fetchAll(batch.join(','), { uid: true, bodyStructure: true, source: { start: 0, maxLength: PREFIX_BYTES } }, { uid: true }); }
    catch (error) {
      if (!client.usable) throw error;
      continue;
    }
    for (const message of fetched) {
      const entry = await describe(message, parser);
      found.set(message.uid, entry); cache.set(base + message.uid, entry);
    }
    while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
  }
  return found;
}
