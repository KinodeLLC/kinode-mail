const optionsMenu = document.getElementById('folder-action-menu');
const emptyDialog = document.getElementById('folder-empty-dialog');
const emptyForm = emptyDialog.querySelector('form');
const readForm = document.getElementById('folder-read-form');
const emptyAction = optionsMenu.querySelector('[data-folder-empty]');
const confirmEmpty = emptyForm.querySelector('[type="submit"]');
const emptyStatus = document.getElementById('folder-empty-status');
let folderButton;
let pendingPreview;

function hideFolderMenu(restoreFocus = false) {
  optionsMenu.hidden = true;
  folderButton?.setAttribute('aria-expanded', 'false');
  if (restoreFocus) folderButton?.focus({ preventScroll: true });
}

function positionFolderMenu() {
  if (optionsMenu.hidden) return;
  const anchor = folderButton.getBoundingClientRect();
  const menu = optionsMenu.getBoundingClientRect();
  const left = Math.min(anchor.right - menu.width, document.documentElement.clientWidth - menu.width - 6);
  const top = anchor.bottom + menu.height + 6 <= window.innerHeight ? anchor.bottom + 3 : anchor.top - menu.height - 3;
  optionsMenu.style.left = Math.max(6, left) + 'px';
  optionsMenu.style.top = Math.max(6, top) + 'px';
}

function showFolderMenu(button) {
  const wasOpen = !optionsMenu.hidden && button === folderButton;
  hideFolderMenu();
  if (wasOpen) return;
  folderButton = button;
  const folder = button.dataset.folderOptions;
  const virtual = button.hasAttribute('data-folder-view');
  optionsMenu.querySelector('[data-folder-open]').href = button.previousElementSibling.href;
  optionsMenu.querySelector('[form="folder-read-form"]').hidden = virtual;
  emptyAction.hidden = virtual;
  emptyAction.textContent = button.hasAttribute('data-is-trash') ? 'Empty Trash now…' : 'Empty folder…';
  readForm.elements.folder.value = folder;
  button.setAttribute('aria-expanded', 'true');
  optionsMenu.hidden = false;
  positionFolderMenu();
  optionsMenu.querySelector('[role="menuitem"]').focus({ preventScroll: true });
}

document.querySelector('.mail-sidebar').addEventListener('click', event => {
  const button = event.target.closest('[data-folder-options]');
  if (button) showFolderMenu(button);
});
optionsMenu.addEventListener('keydown', event => {
  const items = [...optionsMenu.querySelectorAll('[role="menuitem"]:not([hidden])')];
  const index = items.indexOf(document.activeElement);
  if (event.key === 'Escape' || event.key === 'Tab') {
    if (event.key === 'Escape') event.preventDefault();
    hideFolderMenu(true);
    return;
  }
  const next = { ArrowDown: (index + 1) % items.length, ArrowUp: (index + items.length - 1) % items.length, Home: 0, End: items.length - 1 }[event.key];
  if (next !== undefined) { event.preventDefault(); items[next].focus(); }
});
document.addEventListener('pointerdown', event => {
  if (!optionsMenu.hidden && !optionsMenu.contains(event.target) && !event.target.closest('[data-folder-options]')) hideFolderMenu();
});
document.addEventListener('focusin', event => {
  if (!optionsMenu.hidden && !optionsMenu.contains(event.target) && event.target !== folderButton) hideFolderMenu();
});
window.addEventListener('resize', () => { if (!optionsMenu.hidden) hideFolderMenu(true); });
document.addEventListener('scroll', positionFolderMenu, true);
optionsMenu.querySelector('[data-folder-open]').addEventListener('click', () => setTimeout(() => hideFolderMenu(true)));

emptyAction.addEventListener('click', async () => {
  const folder = folderButton.dataset.folderOptions;
  const label = folderButton.dataset.folderLabel;
  hideFolderMenu(true);
  emptyForm.elements.folder.value = folder;
  emptyForm.elements.token.value = '';
  confirmEmpty.disabled = true;
  const isTrash = folderButton.hasAttribute('data-is-trash');
  confirmEmpty.classList.toggle('permanent', isTrash);
  confirmEmpty.textContent = isTrash ? 'Delete permanently' : 'Move to Trash';
  document.getElementById('folder-empty-title').textContent = 'Empty ' + label + '?';
  emptyStatus.textContent = 'Checking folder…';
  emptyDialog.showModal();
  const preview = new AbortController();
  pendingPreview = preview;
  try {
    const params = new URLSearchParams({ folder, mailbox: emptyForm.elements.mailbox.value });
    const response = await fetch('/mail/folders/empty-preview?' + params, { cache: 'no-store', signal: preview.signal });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) throw new Error(result?.error || 'Could not check this folder. Close this window and try again.');
    if (pendingPreview !== preview || !emptyDialog.open) return;
    const count = result.count;
    if (!Number.isSafeInteger(count) || count < 0 || (count && !result.token)) throw new Error('Could not verify the messages in this folder.');
    confirmEmpty.classList.toggle('permanent', result.permanent);
    confirmEmpty.textContent = result.permanent ? 'Delete permanently' : 'Move to Trash';
    if (!count) { emptyStatus.textContent = label + ' is already empty.'; return; }
    const amount = count.toLocaleString() + (count === 1 ? ' message' : ' messages');
    emptyStatus.textContent = result.permanent
      ? 'Permanently delete ' + amount + ' from ' + folder + ' in ' + emptyForm.elements.mailbox.value + '? This cannot be undone.'
      : 'Move ' + amount + ' from ' + label + ' to ' + emptyForm.dataset.trashPath + ' in ' + emptyForm.elements.mailbox.value + '?';
    emptyForm.elements.token.value = result.token;
    confirmEmpty.disabled = false;
  } catch (error) {
    if (!preview.signal.aborted && pendingPreview === preview) emptyStatus.textContent = error.message;
  }
});
emptyDialog.querySelector('[data-folder-cancel]').addEventListener('click', () => emptyDialog.close());
emptyDialog.addEventListener('close', () => {
  pendingPreview?.abort();
  pendingPreview = null;
  emptyForm.elements.token.value = '';
  confirmEmpty.disabled = true;
  folderButton?.focus();
});
emptyForm.addEventListener('submit', event => {
  if (confirmEmpty.disabled || !emptyForm.elements.token.value) event.preventDefault();
  confirmEmpty.disabled = true;
});
