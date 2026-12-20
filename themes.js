// Panel, sidebar and reader colors are kept separate so each theme has a clear hierarchy.
export const themes = [
  { id: 'charcoal', label: 'Charcoal', light: false, top: '#0b0d0f', sidebar: '#15191f', panel: '#1c2127', reader: '#22272e', text: '#f1f3f6', accent: '#ff7a00' },
  { id: 'midnight', label: 'Midnight', light: false, top: '#0a1126', sidebar: '#101a32', panel: '#182440', reader: '#202c48', text: '#eff1ff', accent: '#a5b4ff' },
  { id: 'pine', label: 'Pine', light: false, top: '#0c211c', sidebar: '#102d25', panel: '#17382d', reader: '#204436', text: '#eef6e9', accent: '#acd58b' },
  { id: 'plum', label: 'Plum', light: false, top: '#251326', sidebar: '#342039', panel: '#402842', reader: '#492f4b', text: '#fbf0f6', accent: '#f3a4cb' },
  { id: 'ocean', label: 'Ocean', light: false, top: '#062530', sidebar: '#0a343f', panel: '#0d414d', reader: '#134955', text: '#eff9f8', accent: '#7adddf' },
  { id: 'ember', label: 'Ember', light: false, top: '#2c1a16', sidebar: '#38221c', panel: '#482d25', reader: '#51372e', text: '#fff3e8', accent: '#ffab79' },
  { id: 'slate', label: 'Slate', light: true, top: '#c1cfe0', sidebar: '#d6e0ed', panel: '#e4ebf5', reader: '#f1f5fa', text: '#243248', accent: '#3559a4' },
  { id: 'parchment', label: 'Parchment', light: true, top: '#d9c49c', sidebar: '#e7d9ba', panel: '#f0e7d2', reader: '#faf4e7', text: '#3e3124', accent: '#8c4926' },
  { id: 'sage', label: 'Sage', light: true, top: '#bdcfb4', sidebar: '#d3e0c9', panel: '#e1ead9', reader: '#f0f5ea', text: '#293c2d', accent: '#346747' },
  { id: 'porcelain', label: 'Porcelain', light: true, top: '#e1dcdf', sidebar: '#eeeaed', panel: '#f6f3f5', reader: '#fcfafb', text: '#382b35', accent: '#913c60' }
];

const paletteFor = id => themes.find(theme => theme.id === id) || themes[0];
const accentFor = (palette, accent) => /^#[0-9a-f]{6}$/i.test(accent) ? accent : palette.accent;
const channels = hex => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
function mix(a, b, weight) {
  const second = channels(b);
  return '#' + channels(a).map((first, i) => Math.round(first + (second[i] - first) * weight).toString(16).padStart(2, '0')).join('');
}
function luminance(color) {
  return channels(color).reduce((total, value, index) => {
    const s = value / 255;
    return total + [0.2126, 0.7152, 0.0722][index] * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
  }, 0);
}
function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function readable(color, fallback, backgrounds) {
  for (let percent = 0; percent < 100; percent += 5) {
    const candidate = mix(color, fallback, percent / 100);
    if (backgrounds.every(bg => contrast(candidate, bg) >= 4.5)) return candidate;
  }
  return fallback;
}

export function readerColors(id, accent, lightPane = false) { return paletteReader(paletteFor(id), accent, lightPane); }
export function paletteReader(p, accent, lightPane = false) {
  const text = lightPane ? '#202833' : p.text;
  const background = lightPane ? '#f6f7f9' : p.reader;
  return { text, link: readable(accentFor(p, accent), text, [background]), light: lightPane || p.light };
}

export function themeCss(id, customAccent) { return paletteCss(paletteFor(id), customAccent); }
export function paletteCss(p, customAccent) {
  const accent = accentFor(p, customAccent);
  const pole = p.light ? '#000000' : '#ffffff';
  const raised = mix(p.reader, pole, 0.055), hover = mix(p.reader, pole, 0.095);
  const selection = mix(p.panel, accent, p.light ? 0.13 : 0.18);
  const backgrounds = [p.top, p.sidebar, p.panel, p.reader, raised, hover, selection];
  const accentText = readable(accent, pole, backgrounds);
  const onAccent = contrast(accent, '#000000') >= contrast(accent, '#ffffff') ? '#000000' : '#ffffff';
  const hoverAccent = mix(accent, onAccent === '#000000' ? '#ffffff' : '#000000', 0.1);
  return `:root {
  color-scheme: ${p.light ? 'light' : 'dark'};
  --theme-base: ${p.panel}; --theme-top: ${p.top}; --theme-sidebar: ${p.sidebar};
  --theme-panel: ${p.panel}; --theme-reader: ${p.reader}; --theme-raised: ${raised}; --theme-hover: ${hover};
  --theme-border: ${mix(p.panel, p.text, 0.25)}; --theme-text: ${p.text}; --theme-danger: ${p.light ? '#922d37' : '#ffacaf'};
  --theme-muted: ${readable(mix(p.reader, p.text, 0.7), pole, backgrounds)};
  --theme-accent-text: ${accentText}; --theme-on-accent: ${onAccent};
  --ribbon-neutral: ${readable('#a1a3a8', pole, [p.panel, raised])};
  --ribbon-green: ${readable('#7ea046', pole, [p.panel, raised])};
  --ribbon-red: ${readable('#ad545e', pole, [p.panel, raised])};
  --ribbon-gold: ${readable('#bd9328', pole, [p.panel, raised])};
  --ribbon-purple: ${readable('#9875ae', pole, [p.panel, raised])};
  --ribbon-blue: ${readable('#4d9bc4', pole, [p.panel, raised])};
  --accent: ${accent}; --accent-hover: ${hoverAccent}; --login-orange: var(--accent);
  --accent-selection: ${selection}; --accent-border: ${mix(p.panel, accentText, 0.65)};
  --accent-tint: ${selection}; --accent-shade: ${mix(accent, p.top, 0.3)};
  color: var(--theme-text); background: var(--theme-base);
}
${workspaceStyles}`;
}

const workspaceStyles = `
@media screen {
.work-body, .page-body { color:var(--theme-text); background:var(--theme-base); }
.work-body :is(.mail-list,.mail-tabs,.mail-toolbar,.list-heading,.bulk-toolbar,.date-group,.mail-ribbon,.message-tools,.compose-header,.settings-head) { background:var(--theme-panel);color:var(--theme-text);border-color:var(--theme-border); }
.work-body :is(.mail-topbar,.mail-tabs), .page-body .site-header { background:var(--theme-top);border-color:var(--theme-border); }
.work-body :is(.mail-sidebar,.settings-nav) { background:var(--theme-sidebar);border-color:var(--theme-border); }
.work-body :is(.reader-pane,.message-item,.settings-panel,.account-popover,.label-create form,.ribbon-file>div), .page-main .card { background:var(--theme-reader);color:var(--theme-text);border-color:var(--theme-border); }
.work-body .message-item .message-row { background:transparent; color:var(--theme-text); }
.work-body .message-item:hover { background:var(--theme-hover); }
.work-body .message-item:has(.message-row.selected), .work-body .message-item:has(.message-select:checked), .work-body .folder-link.active { background:var(--accent-selection);color:var(--theme-text); }
.work-body :is(.message-row.unread .message-subject,.message-subject,.message-top strong,.message-copy,.sender-line strong,.reader-text,.reader-top h2,.reader-empty h2,.settings-content label,.settings-content legend,.compose-line strong,.compose-line input,.compose-editor,.account-current strong,.account-row strong,.sidebar-labels-head,.mail-search input) { color:var(--theme-text); }
.work-body :is(.ribbon-caption,.ribbon-command,.ribbon-command svg,.ribbon-file>summary,.ribbon-file a,.ribbon-file button,.mail-tabs>a,.mail-tabs>button,.mail-tabs .ribbon-pane-toggle,.ribbon-quick summary,.ribbon-quick form button,.folder-link,.folder-link small,.sidebar-more>summary,.sidebar-bottom a,.sidebar-bottom button,.label-empty,.bulk-count,.bulk-actions button,.row-star button,.message-preview,.message-top time,.list-heading span,.date-group,.icon-button,.reader-actions .tool-button,.reader-empty p,.image-notice,.sender-line small,.sender-line time,.message-tools label,.compose-line span,.format-toolbar button,.format-toolbar small,.attach-button,.settings-nav a,.settings-content p,.settings-head a,.top-settings,.account-current small,.account-row small,.account-list-title,.account-action,.account-forget,.attachment small,.list-empty) { color:var(--theme-muted); }
.work-body :is(input,textarea)::placeholder { color:var(--theme-muted); }
.work-body :is(.reader-top,.sender-line,.ribbon-group,.ribbon-quick summary,.sidebar-bottom,.sidebar-labels-head,.settings-content section,.settings-head,.compose-line,.compose-actions,.compose-actions-bottom,.format-toolbar,.account-current,.account-list) { border-color:var(--theme-border); }
.work-body :is(.mail-search,.message-tools button,.message-tools select,.settings-content textarea,.ribbon-move select,.compose-file,.label-create input,.attachment), .page-body .page-main :is(input,textarea,select) { color:var(--theme-text);background:var(--theme-raised);border-color:var(--theme-border); }
.work-body :is(.folder-link:hover,.sidebar-more>summary:hover,.ribbon-command:hover:not(:disabled),.mail-tabs>button:hover,.tool-button:hover,.message-tools button:hover,.account-row:hover,.account-action:hover,.settings-nav a:hover,.format-toolbar button:hover) { background:var(--theme-hover);color:var(--theme-text); }
.work-body .ribbon-command:disabled,.work-body .ribbon-command:disabled svg { color:var(--theme-muted);opacity:.52; }
.work-body :is(.reader-kicker,.image-notice a,.compose-editor a,.row-star button.is-starred,.folder-link.active .icon,.message-row.unread .message-top time,.ribbon-new .ribbon-command,.ribbon-new .ribbon-command svg,.account-avatar,.sidebar-bottom a:hover), .page-main .table a { color:var(--theme-accent-text); }
.work-body :is(.primary-action,.sidebar-compose,.label-create button),.page-main :is(button,.button):not(.secondary,.danger) { background:var(--accent);color:var(--theme-on-accent); }
.work-body :is(.primary-action,.sidebar-compose):hover,.page-main :is(button,.button):not(.secondary,.danger):hover { background:var(--accent-hover);color:var(--theme-on-accent); }
.work-body .mail-tabs>button.active { color:var(--theme-text);border-bottom-color:var(--theme-accent-text); }
.work-body .empty-compose { color:var(--theme-accent-text);background:var(--accent-selection);border-color:var(--accent-border); }
.work-body :is(.new-mail,.ribbon-new) svg { color:var(--theme-accent-text); }
.work-body :is(.account-avatar,.account-row .account-avatar) { background:var(--accent-selection);color:var(--theme-accent-text);border-color:var(--accent-border); }
.work-body :is(.account-current,.account-row,.account-action,.remembered-account,.label-create form,.ribbon-quick form) { background:var(--theme-panel);color:var(--theme-text);border-color:var(--theme-border); }
.work-body :is(.account-popover-head button,.account-popover form:last-child .account-action,.label-create>summary,.compose-actions a,.settings-content .settings-save-note),.work-body .compose-editor:empty::before { color:var(--theme-muted); }
.work-body .settings-content label:hover { background:var(--theme-hover);color:var(--theme-text); }
.work-body .settings-content :is(.signature-label,.passkey-password-label):hover { background:transparent; }
.work-body #passkeys :is(input,.passkey-row) { color:var(--theme-text);background:var(--theme-raised);border-color:var(--theme-border); }
.work-body #passkeys :is(.passkey-feedback,.passkey-row button,.passkey-row small) { color:var(--theme-muted); }
.work-body #passkeys .passkey-actions button { color:var(--theme-on-accent); }
.work-body #passkeys .passkey-actions button+button { color:var(--theme-accent-text); }
.work-body #passkeys .passkey-feedback[data-kind="error"], .work-body #passkeys .passkey-row button:hover { color:var(--theme-danger); }
.work-body .ribbon-command:focus-visible,.work-body :focus-visible,.page-body :focus-visible { outline-color:var(--theme-accent-text); }
.page-body .site-header nav,.page-main :is(.card p,.muted,.small,.table th,label) { color:var(--theme-muted); }
.work-body[data-contrast="high"] { --theme-muted:var(--theme-text);--theme-border:var(--theme-text); }
.work-body[data-contrast="high"] :is(.mail-list,.mail-sidebar,.reader-pane,.message-row) { background:var(--theme-base);color:var(--theme-text);border-color:var(--theme-border); }
.work-body[data-contrast="high"] :is(.folder-link,.message-preview,.list-heading span) { color:var(--theme-text); }
.work-body[data-contrast="high"] .message-item .message-row.selected { background:var(--accent-selection); }
.work-body[data-light-pane="on"] .reader-pane {
  color-scheme:light;--theme-text:#202833;--theme-muted:#48596a;--theme-panel:#e9edf1;--theme-reader:#f6f7f9;--theme-raised:#fff;--theme-hover:#e2e8ed;--theme-border:#bac5cf;--theme-accent-text:#714200;
  background:var(--theme-reader);color:var(--theme-text);
}
}`;
