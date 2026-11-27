for (const button of document.querySelectorAll('[data-view-action]')) {
  button.addEventListener('click', () => {
    const view = window.kinodeView;
    if (!view) return;
    const action = button.dataset.viewAction;
    const current = view.get(action);
    if (action === 'density') view.set(action, current === 'compact' ? 'comfortable' : 'compact');
    if (action === 'readingPane') view.set(action, current === 'full' ? 'right' : 'full');
    if (action === 'folderPane') view.set(action, current === 'hidden' ? 'visible' : 'hidden');
    if (action === 'light') view.set('lightPane', view.get('lightPane') === 'on' ? 'off' : 'on');
    if (action === 'ribbon') view.set(action, current === 'collapsed' ? 'expanded' : 'collapsed');
    if (action === 'zoom') view.set(action, current === 'normal' ? 'large' : current === 'large' ? 'larger' : 'normal');
  });
}
for (const tab of document.querySelectorAll('[data-ribbon-tab]')) {
  tab.addEventListener('click', () => window.kinodeView?.set('ribbonTab', tab.dataset.ribbonTab));
}
document.querySelector('[data-print-message]')?.addEventListener('click', () => window.print());
