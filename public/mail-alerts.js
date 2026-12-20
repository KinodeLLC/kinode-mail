(() => {
  const mailbox = document.body.dataset.mailbox;
  if (!mailbox) return;

  const originalTitle = document.title;
  const icon = document.querySelector('link[rel="icon"]');
  const originalIcon = icon?.href;
  let highlightedIcon;
  let previous;
  let busy = false;
  let stopped = false;
  let audio;

  function armSound() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    try {
      audio ||= new AudioContextClass();
      if (audio.state === 'suspended') audio.resume().catch(() => {});
    } catch { /* Sound is optional when the browser blocks audio. */ }
  }

  function clearIndicator() {
    document.title = originalTitle;
    if (icon && originalIcon) icon.href = originalIcon;
  }

  function highlight() {
    document.title = `🟠 ${originalTitle}`;
    if (!icon) return;
    if (highlightedIcon) { icon.href = highlightedIcon; return; }
    const logo = new Image();
    logo.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.drawImage(logo, 0, 0, 64, 64);
      context.beginPath();
      context.arc(51, 51, 12, 0, Math.PI * 2);
      context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ff7a00';
      context.fill();
      context.lineWidth = 3;
      context.strokeStyle = '#101216';
      context.stroke();
      highlightedIcon = canvas.toDataURL('image/png');
      if (document.title.startsWith('🟠 ')) icon.href = highlightedIcon;
    };
    logo.src = originalIcon;
  }

  function notify() {
    if (window.kinodeView?.get('notifications') !== 'on' || !('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const notice = new Notification('New mail', { body: mailbox, icon: '/site-logo', tag: 'kinode-mail:' + mailbox });
      notice.onclick = () => { window.focus(); notice.close(); };
    } catch { /* Some browsers only allow notifications from a service worker. */ }
  }

  function playSound() {
    if (window.kinodeView?.get('sound') === 'off') return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    try {
      audio ||= new AudioContextClass();
      const ring = () => {
        const start = audio.currentTime;
        for (const [frequency, offset] of [[659, 0], [880, 0.13]]) {
          const tone = audio.createOscillator();
          const volume = audio.createGain();
          tone.type = 'sine';
          tone.frequency.value = frequency;
          volume.gain.setValueAtTime(0.0001, start + offset);
          volume.gain.exponentialRampToValueAtTime(0.055, start + offset + 0.025);
          volume.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.2);
          tone.connect(volume).connect(audio.destination);
          tone.start(start + offset);
          tone.stop(start + offset + 0.21);
        }
      };
      if (audio.state === 'suspended') audio.resume().then(ring).catch(() => {});
      else ring();
    } catch { /* Browsers may block sound until the site has been used. */ }
  }

  async function checkInbox() {
    if (busy || stopped) return;
    busy = true;
    try {
      const response = await fetch('/mail/inbox-status', {
        headers: { 'X-Kinode-Mailbox': encodeURIComponent(mailbox) },
        cache: 'no-store',
        signal: AbortSignal.timeout(20000)
      });
      if (response.status === 401 || response.status === 409) { stopped = true; return; }
      if (!response.ok) return;
      const status = await response.json();
      if (previous && status.uidValidity === previous.uidValidity && status.uidNext > previous.uidNext) {
        playSound();
        if (document.hidden || !document.hasFocus()) { highlight(); notify(); }
      }
      previous = status;
    } catch { /* The next check retries a temporary connection error. */ }
    finally { busy = false; }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { clearIndicator(); checkInbox(); }
  });
  window.addEventListener('focus', clearIndicator);
  window.addEventListener('focus', checkInbox);
  document.addEventListener('pointerdown', armSound, { once: true });
  document.addEventListener('keydown', armSound, { once: true });
  setInterval(checkInbox, 15000);
  checkInbox();
})();
