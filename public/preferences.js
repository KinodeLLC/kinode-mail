const mailbox = document.body.dataset.mailbox || '';
const key = `kinode-mail-view:${mailbox}`;
const defaults = { contrast: 'standard', density: 'comfortable', readingPane: 'right', folderPane: 'visible', ribbon: 'expanded', ribbonTab: 'home', lightPane: 'off', zoom: 'normal', messageColors: 'original', notifications: 'off', sound: 'on', shortcuts: 'off' };
let preferences = { ...defaults };
try {
  const saved = JSON.parse(localStorage.getItem(key) || '{}');
  for (const name of Object.keys(defaults)) if (typeof saved[name] === 'string') preferences[name] = saved[name];
} catch { /* Browser storage may be unavailable. */ }

function applyPreferences() {
  document.body.dataset.contrast = preferences.contrast;
  document.body.dataset.density = preferences.density;
  document.body.dataset.readingPane = preferences.readingPane;
  document.body.dataset.folderPane = preferences.folderPane;
  document.body.dataset.ribbon = preferences.ribbon;
  document.body.dataset.lightPane = preferences.lightPane;
  document.body.dataset.messageColors = preferences.messageColors;
  const messageFrame = document.querySelector('.html-message iframe');
  if (messageFrame) {
    const source = new URL(messageFrame.getAttribute('src'), location.href);
    // Mail keeps the sender's own colours on a white page unless the
    // dark-adapted view is chosen and the pane around it is dark too.
    const dark = preferences.messageColors === 'dark' && preferences.lightPane !== 'on';
    if ((source.searchParams.get('theme') === 'dark') !== dark) {
      if (dark) source.searchParams.set('theme', 'dark');
      else source.searchParams.delete('theme');
      messageFrame.src = source.pathname + source.search;
    }
  }
  const scale = { normal: '1', large: '1.1', larger: '1.2' }[preferences.zoom] || '1';
  document.querySelector('.mail-app').style.zoom = scale;
  for (const tab of document.querySelectorAll('[data-ribbon-tab]')) {
    const active = tab.dataset.ribbonTab === preferences.ribbonTab;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  for (const panel of document.querySelectorAll('[data-ribbon-panel]')) panel.hidden = panel.dataset.ribbonPanel !== preferences.ribbonTab;
  for (const field of document.querySelectorAll('[data-preference]')) field.checked = preferences[field.name] === field.value;
}

window.kinodeView = {
  get(name) { return preferences[name]; },
  set(name, value) {
    if (!(name in defaults)) return;
    preferences[name] = value;
    try { localStorage.setItem(key, JSON.stringify(preferences)); } catch { /* Keep the current view even if storage is blocked. */ }
    applyPreferences();
  }
};

for (const field of document.querySelectorAll('[data-preference]')) {
  field.addEventListener('change', () => {
    if (!field.checked || !(field.name in defaults)) return;
    window.kinodeView.set(field.name, field.value);
  });
}
applyPreferences();
