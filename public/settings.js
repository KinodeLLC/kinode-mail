// Settings page behaviour that needs the browser: notification permission and
// keeping the open tab in view.
(() => {
  const page = document.querySelector('.settings-page');
  if (!page) return;
  page.querySelector('.settings-tabs a.active')?.scrollIntoView({ block: 'nearest', inline: 'center' });

  const status = page.querySelector('[data-notification-status]');
  const choices = [...page.querySelectorAll('input[name="notifications"]')];
  if (status && choices.length) {
    const turnOff = message => {
      window.kinodeView?.set('notifications', 'off');
      status.textContent = message;
    };
    const describe = () => {
      if (window.kinodeView?.get('notifications') !== 'on') { status.textContent = ''; return; }
      if (!('Notification' in window)) return turnOff('This browser does not support desktop notifications.');
      if (Notification.permission === 'denied') return turnOff('Notifications are blocked for this site. Allow them in the browser\'s site settings, then turn this on again.');
      status.textContent = Notification.permission === 'granted' ? 'Notifications are on for this browser.' : '';
    };
    for (const choice of choices) {
      choice.addEventListener('change', async () => {
        if (choice.value !== 'on' || !choice.checked) return describe();
        if (!('Notification' in window)) return describe();
        if (Notification.permission === 'default') {
          try { await Notification.requestPermission(); } catch { /* Treated as not allowed below. */ }
        }
        if (Notification.permission !== 'granted') return turnOff(Notification.permission === 'denied' ? 'Notifications are blocked for this site. Allow them in the browser\'s site settings, then turn this on again.' : 'Notifications were not allowed, so this stays off.');
        describe();
      });
    }
    describe();
  }
})();
