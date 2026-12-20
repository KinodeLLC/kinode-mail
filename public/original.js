document.querySelector('[data-copy-original]')?.addEventListener('click', async event => {
  const source = document.querySelector('pre');
  try { await navigator.clipboard.writeText(source.textContent); event.target.textContent = 'Copied'; }
  catch { getSelection().selectAllChildren(source); }
});
