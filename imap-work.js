export class ImapBusyError extends Error {
  constructor() {
    super('Webmail is busy connecting to mailboxes. Try again shortly.');
    this.name = 'ImapBusyError';
    this.status = 503;
  }
}

export function createImapAdmission({ maxActive = 16, maxPerMailbox = 4 } = {}) {
  let active = 0;
  const perMailbox = new Map();
  async function run(address, task) {
    const mailbox = String(address || '').toLowerCase();
    const count = perMailbox.get(mailbox) || 0;
    if (active >= maxActive || count >= maxPerMailbox) throw new ImapBusyError();
    active++;
    perMailbox.set(mailbox, count + 1);
    try { return await task(); }
    finally {
      active--;
      const remaining = (perMailbox.get(mailbox) || 1) - 1;
      if (remaining) perMailbox.set(mailbox, remaining);
      else perMailbox.delete(mailbox);
    }
  }
  return { run };
}

export function createUnreadPoller({ maxActive = 4, ttlMs = 15000, now = Date.now } = {}) {
  const cache = new WeakMap();
  let active = 0;
  function read(session, key, loader) {
    const previous = cache.get(session);
    if (previous?.key === key) {
      if (previous.promise) return previous.promise;
      if (previous.until > now()) return Promise.resolve(previous.value);
    }
    if (active >= maxActive) return Promise.reject(new ImapBusyError());
    active++;
    const state = { key, promise: null, value: null, until: 0 };
    const promise = Promise.resolve().then(loader).then(value => {
      if (cache.get(session) === state) { state.value = value; state.until = now() + ttlMs; state.promise = null; }
      return value;
    }).catch(error => { if (cache.get(session) === state) cache.delete(session); throw error; }).finally(() => { active--; });
    state.promise = promise;
    cache.set(session, state);
    return promise;
  }
  return { read };
}
