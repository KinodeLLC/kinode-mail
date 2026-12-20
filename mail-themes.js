// Themes and layouts a person picks for their own mailbox.
import { paletteCss, paletteReader, themes } from './themes.js';

const dark = { light: false, top: '#111315', sidebar: '#16181b', panel: '#1d1f22', reader: '#232528', text: '#f1f2f4' };
const photo = (id, label, accent, scrim = 0.35) => ({ ...dark, id, label, accent, scrim, kind: 'photo' });
export const photoThemes = [
  photo('wood', 'Dark wood', '#f0b97a', 0.12),
  photo('forest', 'Forest', '#9fd8b4'), photo('ocean-sunset', 'Ocean sunset', '#ffb787'), photo('canyon', 'Canyon', '#ffae80'),
  photo('mountains', 'Mountains', '#a9cbee', 0.5), photo('lake', 'Lake', '#9fcdf5', 0.45), photo('dunes', 'Dunes', '#ffc07a', 0.4), photo('aurora', 'Aurora', '#6fe7bd', 0.2),
  photo('night', 'Night sky', '#c9b6ff', 0.1), photo('city', 'City', '#ffa9a0', 0.25), photo('city-lights', 'City lights', '#ffc778', 0.15)
];
export const colorThemes = [
  { id: 'light', label: 'White', light: true, top: '#f6f8fc', sidebar: '#f6f8fc', panel: '#f2f6fc', reader: '#ffffff', text: '#1f1f1f', accent: '#0b57d0' },
  { id: 'dark', label: 'Dark', light: false, top: '#111213', sidebar: '#111213', panel: '#17181a', reader: '#1f2022', text: '#e8eaed', accent: '#a8c7fa' },
  { id: 'black', label: 'Black', light: false, top: '#000000', sidebar: '#000000', panel: '#080808', reader: '#101010', text: '#f2f2f2', accent: '#8ab4f8' },
  { id: 'sky', label: 'Sky blue', light: true, top: '#b1d5ef', sidebar: '#c3dff3', panel: '#e3f0f9', reader: '#f7fbfe', text: '#1b2c3a', accent: '#175a8c' },
  ...themes
].map(theme => ({ ...theme, kind: 'color' }));
const ownPhoto = { ...photo('my-photo', 'My photo', '#a8c7fa', 0.55), kind: 'own' };
const all = [...photoThemes, ...colorThemes, ownPhoto];

export const DEFAULT_TEMPLATE = Object.freeze({
  accent: '', font: 'standard', textSize: 14, rowHeight: 40, sidebarWidth: 256, senderWidth: 200, corners: 16, panelOpacity: 82, blur: 0, dim: 0,
  compose: 'auto', order: 'unread', snippets: true, categories: true, attachments: true, marks: true, rail: true
});
export const TEMPLATE_RANGES = { textSize: [12, 18], rowHeight: [28, 60], sidebarWidth: [200, 340], senderWidth: [120, 300], corners: [0, 28], panelOpacity: [40, 100], blur: [0, 20], dim: [0, 80] };
export const TEMPLATE_CHOICES = {
  font: [['standard', 'Standard'], ['wide', 'Wide'], ['serif', 'Serif'], ['mono', 'Typewriter']],
  compose: [['auto', 'Match the theme'], ['white', 'White'], ['accent', 'Accent color'], ['soft', 'Soft']],
  order: [['unread', 'Unread first'], ['newest', 'Newest first']]
};
export const TEMPLATE_SWITCHES = ['snippets', 'categories', 'attachments', 'marks', 'rail'];
export const FONT_STACKS = {
  standard: 'Roboto,"Segoe UI Variable Text","Segoe UI",Arial,sans-serif', wide: 'Verdana,"DejaVu Sans",sans-serif',
  serif: 'Georgia,"Times New Roman",serif', mono: 'Consolas,"Courier New",monospace'
};

// Saved values come back as typed settings; form values arrive as text, where
// a missing checkbox means off.
export function normalizeTemplate(value, fromForm = false) {
  const input = value && typeof value === 'object' ? value : {};
  const result = { ...DEFAULT_TEMPLATE };
  for (const [name, [low, high]] of Object.entries(TEMPLATE_RANGES)) {
    const number = input[name] === undefined || input[name] === '' ? NaN : Number(input[name]);
    if (Number.isFinite(number)) result[name] = Math.round(Math.min(high, Math.max(low, number)));
  }
  for (const [name, options] of Object.entries(TEMPLATE_CHOICES)) if (options.some(([id]) => id === input[name])) result[name] = input[name];
  for (const name of TEMPLATE_SWITCHES) {
    if (fromForm) result[name] = input[name] === 'on';
    else if (typeof input[name] === 'boolean') result[name] = input[name];
  }
  if (/^#[0-9a-f]{6}$/i.test(input.accent || '') && (!fromForm || input.customAccent === 'on')) result.accent = input.accent.toLowerCase();
  return result;
}

export function normalizeAppearance(data) {
  const photoTime = Number(data?.photo);
  const hasPhoto = Number.isSafeInteger(photoTime) && photoTime > 0;
  const known = all.some(theme => theme.id === data?.theme) && (data.theme !== 'my-photo' || hasPhoto);
  return { theme: known ? data.theme : 'default', layout: data?.layout === 'modern' ? 'modern' : 'classic', photo: hasPhoto ? photoTime : 0, template: normalizeTemplate(data?.template) };
}

// The modern layout always has a palette; its own default is plain white.
export function activeTheme(settings, id = settings?.theme) {
  return all.find(theme => theme.id === id) || (settings?.layout === 'modern' ? colorThemes[0] : null);
}
export function themeLabel(settings) { return all.find(theme => theme.id === settings.theme)?.label || 'Default'; }
export function isTheme(id, settings) { return id === 'default' || (all.some(theme => theme.id === id) && (id !== 'my-photo' || settings.photo > 0)); }
const accentOf = settings => settings.layout === 'modern' ? settings.template.accent : '';
export function mailboxReaderColors(settings, lightPane) {
  const theme = activeTheme(settings);
  return theme && paletteReader(theme, accentOf(settings), lightPane);
}
const channels = hex => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16)).join(',');

export function mailboxThemeCss(settings, id) {
  const theme = activeTheme(settings, id);
  if (!theme) return '';
  const css = paletteCss(theme, accentOf(settings));
  if (theme.kind === 'color') return css + `\n:root{--theme-scrim:0;--theme-reader-rgb:${channels(theme.reader)};--theme-panel-rgb:${channels(theme.panel)}}`;
  const image = theme.kind === 'own' ? `/mail/theme-photo?v=${settings.photo}` : `/themes/${theme.id}.webp`;
  return css + `
:root{--theme-photo:url("${image}");--theme-scrim:${theme.scrim};--theme-reader-rgb:${channels(theme.reader)};--theme-panel-rgb:${channels(theme.panel)}}
@media screen{
.work-body{background:var(--theme-top) var(--theme-photo) center/cover no-repeat fixed}
.work-body:not([data-contrast="high"]) :is(.mail-topbar,.mail-tabs){background:rgba(${channels(theme.top)},.74)}
.work-body:not([data-contrast="high"]) .mail-sidebar{background:rgba(${channels(theme.sidebar)},.74)}
.work-body:not([data-contrast="high"]) :is(.mail-list,.mail-ribbon){background:rgba(${channels(theme.panel)},.84)}
.work-body:not([data-contrast="high"]) .mail-list :is(.list-heading,.bulk-toolbar,.date-group,.list-pager,.message-item:not(:hover):not(:has(.selected)):not(:has(:checked))){background:transparent}
.work-body:not([data-contrast="high"]):not([data-light-pane="on"]) .reader-pane,.work-body:not([data-contrast="high"]) .settings-page{background:rgba(${channels(theme.reader)},.88)}
.work-body:not([data-contrast="high"]) .reader-pane :is(.message-tools,.compose-header){background:transparent}
}`;
}

export function templateStyle(template) {
  const t = template;
  return `--t-font:${FONT_STACKS[t.font]};--t-text:${t.textSize}px;--t-row:${t.rowHeight}px;--t-sidebar:${t.sidebarWidth}px;--t-sender:${t.senderWidth}px;--t-corner:${t.corners}px;--t-opacity:${t.panelOpacity / 100};--t-blur:${t.blur}px;--t-dim:${t.dim / 100}`;
}
export function templateData(template) {
  return ['compose', ...TEMPLATE_SWITCHES].map(name => ` data-t-${name}="${typeof template[name] === 'boolean' ? template[name] ? 'on' : 'off' : template[name]}"`).join('');
}
