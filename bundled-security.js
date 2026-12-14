export function isDirectLoopback(req) {
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress);
}

export function isSetupHost(host, port) {
  return ['127.0.0.1', 'localhost', '[::1]'].some(name => host === `${name}:${port}`);
}

export function createSetupFailureLimiter({ maxFailures = 8, retryMs = 30000, windowMs = 15 * 60 * 1000, now = Date.now } = {}) {
  const failures = new Map();
  function blocked(key) {
    const state = failures.get(key);
    if (!state) return false;
    if (state.resetAt <= now()) { failures.delete(key); return false; }
    return state.count >= maxFailures && state.retryAt > now();
  }
  function fail(key) {
    const time = now();
    const prior = failures.get(key);
    const count = prior && prior.resetAt > time ? prior.count + 1 : 1;
    failures.set(key, { count, retryAt: count >= maxFailures ? time + retryMs : 0, resetAt: time + windowMs });
  }
  return { blocked, fail, clear: key => failures.delete(key) };
}

export function createSetupProbe(run, { ttlMs = 5000, now = Date.now } = {}) {
  let pending, cached, until = 0;
  return function probe() {
    if (pending) return Promise.resolve(null);
    if (until > now()) return Promise.resolve(cached);
    pending = Promise.resolve().then(run).then(result => {
      cached = result;
      until = now() + ttlMs;
      return result;
    }).finally(() => { pending = null; });
    return pending;
  };
}
