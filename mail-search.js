// Advanced search for the modern layout. The mail server does the searching, so
// it covers whole folders and message text.
import { menuGlyph } from './modern-reader.js';

const TEXT_FIELDS = ['q', 'from', 'to', 'subject', 'has', 'not'];
export const WITHIN = [['1d', '1 day', 1], ['3d', '3 days', 3], ['1w', '1 week', 7], ['2w', '2 weeks', 14], ['1m', '1 month', 30], ['2m', '2 months', 61], ['6m', '6 months', 183], ['1y', '1 year', 365]];
const UNITS = { MB: 1024 * 1024, KB: 1024, B: 1 };
// Attachments are found by reading each candidate's structure, so this many of
// the newest matches are checked in each folder.
export const ATTACHMENT_SCAN = 200;

export function parseSearch(query) {
  const value = name => String(query?.[name] ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 100);
  const search = {};
  for (const name of TEXT_FIELDS) if (value(name)) search[name] = value(name);
  const size = Number(value('size'));
  if (value('size') && Number.isFinite(size) && size > 0) Object.assign(search, { size: Math.min(size, 99999), unit: UNITS[value('unit')] ? value('unit') : 'MB', sizeop: value('sizeop') === 'smaller' ? 'smaller' : 'larger' });
  const date = value('date'), day = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(date + 'T00:00:00Z') : null;
  if (day && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(date)) Object.assign(search, { date, within: WITHIN.some(([id]) => id === value('within')) ? value('within') : '1d' });
  if (value('attach') === 'on') search.attach = 'on';
  if (!Object.keys(search).length) return null;
  if (value('folder') === 'Everywhere') search.everywhere = true;
  return search;
}
export function searchQuery(search) {
  if (!search) return '';
  const { everywhere, ...fields } = search;
  return '&' + new URLSearchParams({ search: '1', ...fields });
}
// A message opened from results carries the way back to them.
export function searchBack(value) {
  const query = Object.fromEntries(new URLSearchParams(String(value || '').slice(0, 2000)));
  const search = parseSearch(query);
  if (!search) return '';
  const page = Number(query.page);
  return `/mail?folder=${encodeURIComponent(String(query.folder || 'All Mail').slice(0, 255))}${searchQuery(search)}${Number.isSafeInteger(page) && page > 1 ? `&page=${page}` : ''}`;
}

// Every word has to match somewhere; text in quotes stays together.
export function searchWords(value) { return [...String(value || '').matchAll(/"([^"]+)"|[^\s"]+/g)].map(match => (match[1] || match[0]).trim()).filter(Boolean).slice(0, 6); }

export async function searchUids(client, search, details) {
  const find = async criteria => {
    const found = await client.search(criteria, { uid: true });
    if (!Array.isArray(found)) throw new Error('The mail server could not run that search');
    return found;
  };
  const base = { all: true };
  for (const name of ['from', 'to', 'subject']) if (search[name]) base[name] = search[name];
  if (search.size) base[search.sizeop] = Math.round(search.size * UNITS[search.unit]);
  if (search.date) {
    const days = WITHIN.find(([id]) => id === search.within)[2], day = Date.parse(search.date + 'T00:00:00Z');
    base.since = new Date(day - days * 86400000);
    base.before = new Date(day + (days + 1) * 86400000);
  }
  let uids = await find(base);
  for (const word of [...searchWords(search.q), ...searchWords(search.has)]) {
    if (!uids.length) break;
    const match = new Set(await find({ text: word }));
    uids = uids.filter(uid => match.has(uid));
  }
  for (const word of searchWords(search.not)) {
    if (!uids.length) break;
    const match = new Set(await find({ text: word }));
    uids = uids.filter(uid => !match.has(uid));
  }
  uids.sort((a, b) => b - a);
  if (search.attach && uids.length) {
    uids = uids.slice(0, ATTACHMENT_SCAN);
    const known = await details(uids);
    uids = uids.filter(uid => known.get(uid)?.attachments?.length);
  }
  return uids;
}

export function searchForm({ esc, search, folder, folders, folderName, serverFilters }) {
  const s = search || {}, text = (name, label) => `<label><span>${label}</span><input type="text" name="${name}" value="${esc(s[name] || '')}" maxlength="100" autocomplete="off"></label>`;
  const options = (list, current) => list.map(([id, label]) => `<option value="${esc(id)}"${id === current ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const current = s.everywhere ? 'Everywhere' : search ? folder : 'All Mail';
  const places = [['All Mail', 'All Mail'], ...folders.map(path => [path, folderName(path)]), ['Everywhere', 'Mail, Spam and Trash']];
  return `<form class="mail-search" method="get" action="/mail" data-mail-search><input type="hidden" name="search" value="1"><button class="round" title="Search" aria-label="Search">${menuGlyph('search')}</button><input name="q" value="${esc(s.q || '')}" maxlength="100" placeholder="Search mail" aria-label="Search mail" autocomplete="off"><details class="pop-menu search-options"><summary class="round" title="Show search options" aria-label="Show search options">${menuGlyph('tune')}</summary><div class="search-panel">${text('from', 'From')}${text('to', 'To')}${text('subject', 'Subject')}${text('has', 'Has the words')}${text('not', 'Doesn’t have')}<div class="search-row"><span>Size</span><select name="sizeop" aria-label="Size is">${options([['larger', 'greater than'], ['smaller', 'less than']], s.sizeop)}</select><input type="number" name="size" min="0" step="any" value="${esc(s.size || '')}" aria-label="Size"><select name="unit" aria-label="Size unit">${options([['MB', 'MB'], ['KB', 'KB'], ['B', 'Bytes']], s.unit)}</select></div><div class="search-row"><span>Date within</span><select name="within" aria-label="Date within">${options(WITHIN, s.within)}</select><i>of</i><input type="date" name="date" value="${esc(s.date || '')}" aria-label="Date"></div><label><span>Search</span><select name="folder">${options(places, current)}</select></label><label class="search-check"><input type="checkbox" name="attach"${s.attach ? ' checked' : ''}><span>Has attachment</span></label><footer><button class="search-go">Search</button>${serverFilters ? '<button class="search-filter" formaction="/mail/settings" name="tab" value="filters">Create filter</button>' : ''}</footer></div></details></form>`;
}
