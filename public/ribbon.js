const narrowFolderPane = window.matchMedia('(max-width:680px)');
const folderToggles = document.querySelectorAll('[data-view-action="folderPane"]');
function setMobileFolders(open) {
  document.body.classList.toggle('mobile-folders-open', open);
  for (const toggle of folderToggles) {
    if (narrowFolderPane.matches) toggle.setAttribute('aria-expanded', String(open));
    else toggle.removeAttribute('aria-expanded');
  }
}
setMobileFolders(false);
narrowFolderPane.addEventListener('change', () => setMobileFolders(false));
document.addEventListener('pointerdown', event => {
  if (document.body.classList.contains('mobile-folders-open') && !event.target.closest('.mail-sidebar, [data-view-action="folderPane"], #folder-action-menu, #folder-empty-dialog')) setMobileFolders(false);
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
  if (document.body.classList.contains('mobile-folders-open')) {
    setMobileFolders(false);
    folderToggles[0]?.focus();
  }
});
for (const button of document.querySelectorAll('[data-view-action]')) {
  button.addEventListener('click', () => {
    const view = window.kinodeView;
    if (!view) return;
    const action = button.dataset.viewAction;
    const current = view.get(action);
    if (action === 'density') view.set(action, current === 'compact' ? 'comfortable' : 'compact');
    if (action === 'readingPane') view.set(action, current === 'full' ? 'right' : 'full');
    if (action === 'folderPane') {
      if (narrowFolderPane.matches) setMobileFolders(!document.body.classList.contains('mobile-folders-open'));
      else view.set(action, current === 'hidden' ? 'visible' : 'hidden');
    }
    if (action === 'light') view.set('lightPane', view.get('lightPane') === 'on' ? 'off' : 'on');
    if (action === 'ribbon') view.set(action, current === 'collapsed' ? 'expanded' : 'collapsed');
    if (action === 'zoom') view.set(action, current === 'normal' ? 'large' : current === 'large' ? 'larger' : 'normal');
  });
}
for (const tab of document.querySelectorAll('[data-ribbon-tab]')) {
  tab.addEventListener('click', () => window.kinodeView?.set('ribbonTab', tab.dataset.ribbonTab));
}
document.querySelector('[data-print-message]')?.addEventListener('click', () => window.print());
