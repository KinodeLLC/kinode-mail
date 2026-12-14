const defaultWindowMs = 15 * 60 * 1000;

export function createAuthLimiter({ windowMs = defaultWindowMs, maxFailures = 8, maxIpAttempts = 120,
  maxIpInFlight = 4, maxPrincipalInFlight = 1, maxSubjectInFlight = 2, maxTotalInFlight = 32,
  maxSubjectFailures = 8, subjectRefillMs = 30 * 1000,
  maxTrustedFailures = 3, maxTrustedInFlight = 1, maxTrustedTotalInFlight = 4,
  maxTrackedIps = 10000, maxTrackedPrincipals = 50000, maxTrackedSubjects = 50000,
  maxTrackedTrusted = 10000, now = Date.now } = {}) {
  const ips = new Map();
  const principals = new Map();
  const subjects = new Map();
  const trusted = new Map();
  let totalInFlight = 0;
  let trustedTotalInFlight = 0;

  function refillSubject(state, time) {
    state.tokens = Math.min(maxSubjectFailures, state.tokens + Math.max(0, time - state.refilledAt) / subjectRefillMs);
    state.refilledAt = time;
  }

  function prune() {
    const time = now();
    for (const [key, state] of ips) if (!state.inFlight && state.until <= time) ips.delete(key);
    for (const [key, state] of principals) if (!state.inFlight && (state.until <= time || !state.failures)) principals.delete(key);
    for (const [key, state] of subjects) {
      refillSubject(state, time);
      if (!state.inFlight && state.tokens >= maxSubjectFailures) subjects.delete(key);
    }
    for (const [key, state] of trusted) if (!state.inFlight && (state.until <= time || !state.failures)) trusted.delete(key);
  }

  function enter(ip, realm, principal, { trustedKey } = {}) {
    const address = String(ip || 'unknown').slice(0, 128);
    const subjectKey = JSON.stringify([realm, String(principal || '').trim().toLowerCase().slice(0, 254)]);
    const key = JSON.stringify([address, subjectKey]);
    const time = now();
    let ipState = ips.get(address);
    if (ipState && !ipState.inFlight && ipState.until <= time) { ips.delete(address); ipState = undefined; }
    let principalState = principals.get(key);
    if (principalState && !principalState.inFlight && principalState.until <= time) { principals.delete(key); principalState = undefined; }
    let subjectState = subjects.get(subjectKey);
    if (subjectState) refillSubject(subjectState, time);
    const trustedSubjectKey = trustedKey ? JSON.stringify([trustedKey, subjectKey]) : undefined;
    let trustedState = trustedSubjectKey ? trusted.get(trustedSubjectKey) : undefined;
    if (trustedState && !trustedState.inFlight && trustedState.until <= time) {
      trusted.delete(trustedSubjectKey);
      trustedState = undefined;
    }
    let useTrusted = Boolean(trustedSubjectKey && (trustedState?.failures || 0) < maxTrustedFailures);
    if (useTrusted && !trustedState && trusted.size >= maxTrackedTrusted) {
      prune();
      if (trusted.size >= maxTrackedTrusted) useTrusted = false;
    }
    if ((ipState?.attempts || 0) >= maxIpAttempts || (principalState?.failures || 0) >= maxFailures) return { allowed: false, reason: 'limit' };
    if (!useTrusted && subjectState && subjectState.tokens < 1) return { allowed: false, reason: 'busy' };
    if ((totalInFlight >= maxTotalInFlight && !useTrusted) ||
        (useTrusted && trustedTotalInFlight >= maxTrustedTotalInFlight) ||
        (ipState?.inFlight || 0) >= maxIpInFlight ||
        (principalState?.inFlight || 0) >= maxPrincipalInFlight ||
        (useTrusted ? (trustedState?.inFlight || 0) >= maxTrustedInFlight : (subjectState?.inFlight || 0) >= maxSubjectInFlight)) return { allowed: false, reason: 'busy' };
    if ((!ipState && ips.size >= maxTrackedIps) || (!principalState && principals.size >= maxTrackedPrincipals) ||
        (!useTrusted && !subjectState && subjects.size >= maxTrackedSubjects)) {
      prune();
      if ((!ipState && ips.size >= maxTrackedIps) || (!principalState && principals.size >= maxTrackedPrincipals) ||
          (!useTrusted && !subjectState && subjects.size >= maxTrackedSubjects)) return { allowed: false, reason: 'busy' };
    }
    ipState ||= { attempts: 0, inFlight: 0, until: time + windowMs };
    principalState ||= { failures: 0, inFlight: 0, until: time + windowMs };
    if (useTrusted) trustedState ||= { failures: 0, inFlight: 0, until: time + windowMs };
    else subjectState ||= { inFlight: 0, tokens: maxSubjectFailures, refilledAt: time };
    ips.set(address, ipState);
    principals.set(key, principalState);
    if (useTrusted) trusted.set(trustedSubjectKey, trustedState);
    else subjects.set(subjectKey, subjectState);
    ipState.attempts++;
    ipState.inFlight++;
    principalState.inFlight++;
    if (useTrusted) { trustedState.inFlight++; trustedTotalInFlight++; }
    else { subjectState.inFlight++; subjectState.tokens--; }
    totalInFlight++;
    return { allowed: true, ipState, principalState, subjectState, trustedState, trustedSubjectKey, usedTrusted: useTrusted,
      key, subjectKey, released: false, outcome: false };
  }

  function fail(token) {
    if (!token?.allowed || token.outcome) return;
    token.outcome = true;
    token.principalState.failures++;
    token.principalState.until = now() + windowMs;
    if (token.usedTrusted) { token.trustedState.failures++; token.trustedState.until = now() + windowMs; }
  }

  function succeed(token) {
    if (!token?.allowed || token.outcome) return;
    token.outcome = true;
    token.principalState.failures = 0;
    if (!token.usedTrusted && token.subjectState) { token.subjectState.tokens = maxSubjectFailures; token.subjectState.refilledAt = now(); }
    if (token.trustedState) token.trustedState.failures = 0;
  }

  function release(token) {
    if (!token?.allowed || token.released) return;
    token.released = true;
    token.ipState.inFlight--;
    token.principalState.inFlight--;
    if (token.usedTrusted) { token.trustedState.inFlight--; trustedTotalInFlight--; }
    else {
      token.subjectState.inFlight--;
      if (!token.outcome) token.subjectState.tokens = Math.min(maxSubjectFailures, token.subjectState.tokens + 1);
    }
    totalInFlight--;
    if (!token.principalState.inFlight && !token.principalState.failures) principals.delete(token.key);
    if (token.subjectState && !token.subjectState.inFlight && token.subjectState.tokens >= maxSubjectFailures) subjects.delete(token.subjectKey);
    if (token.trustedState && !token.trustedState.inFlight && !token.trustedState.failures) trusted.delete(token.trustedSubjectKey);
  }

  return { enter, fail, succeed, release, prune };
}
