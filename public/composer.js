const form = document.querySelector('[data-composer]');
if (form) {
  const editor = form.querySelector('.compose-editor');
  const files = form.querySelector('input[type="file"]');
  const list = form.querySelector('.compose-files');

  for (const button of form.querySelectorAll('[data-format]')) {
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', () => {
      editor.focus();
      const command = button.dataset.format;
      let value = button.dataset.value || null;
      if (command === 'createLink') {
        value = window.prompt('Link address (https:// or mailto:)');
        if (!value || !/^(https?:\/\/|mailto:)/i.test(value)) return;
      }
      document.execCommand(command, false, value);
    });
  }

  files?.addEventListener('change', () => {
    list.querySelectorAll('.new-file').forEach(node => node.remove());
    for (const file of files.files) {
      const chip = document.createElement('div');
      chip.className = 'compose-file new-file';
      chip.textContent = `${file.name} · ${Math.ceil(file.size / 1024)} KB`;
      list.append(chip);
    }
  });

  form.addEventListener('submit', event => {
    if (event.submitter?.formAction?.endsWith('/mail/draft/discard')) return;
    const bodyText = editor.innerText.trim();
    form.elements.bodyText.value = bodyText;
    form.elements.bodyHtml.value = editor.innerHTML;
    if (event.submitter?.formAction?.endsWith('/mail/send') && !bodyText) {
      event.preventDefault();
      editor.focus();
      editor.setAttribute('data-error', 'Write a message before sending.');
      return;
    }
    const kept = form.querySelectorAll('input[name="keepAttachment"]:checked').length;
    const chosen = files?.files || [];
    if (chosen.length + kept > 3 || [...chosen].some(file => file.size > 4 * 1024 * 1024)) {
      event.preventDefault();
      editor.setAttribute('data-error', 'Attach up to 3 files, 4 MB each.');
      return;
    }
    editor.removeAttribute('data-error');
  });
}
