import { createHash, randomBytes } from 'node:crypto';

export function createTrustedBrowserStore({ secure = req => req.secure, ttlMs = 7 * 24 * 60 * 60 * 1000,
  maxBrowsers = 10000, maxPrincipals = 10, now = Date.now,
  randomId = () => randomBytes(32).toString('base64url') } = {}) {
  const browsers = new Map();
  const tokenKey = id => createHash('sha256').update(id).digest('base64url');
  const subject = (realm, principal) => JSON.stringify([realm, String(principal || '').trim().toLowerCase()]);
  const cookieName = req => secure(req) ? '__Host-kmsknown' : 'kmsknown';

  function prune() {
    const time = now();
    for (const [id, browser] of browsers) if (browser.expires <= time) browsers.delete(id);
  }

  function read(req) {
    const name = cookieName(req);
    const matches = (req.headers.cookie || '').split(';').map(value => value.trim()).filter(value => value.startsWith(`${name}=`));
    if (matches.length !== 1) return;
    const id = matches[0].slice(name.length + 1);
    if (!/^[A-Za-z0-9_-]{43}$/.test(id)) return;
    const key = tokenKey(id);
    const browser = browsers.get(key);
    if (browser?.expires <= now()) { browsers.delete(key); return; }
    return browser ? { id, browser } : undefined;
  }

  function claim(req, realm, principal) {
    const found = read(req);
    return found?.browser.principals.has(subject(realm, principal)) ? found.id : undefined;
  }

  function issue(req, res, realm, principal, extraRealms = []) {
    let found = read(req);
    if (!found) {
      if (browsers.size >= maxBrowsers) prune();
      if (browsers.size >= maxBrowsers) return false;
      const id = randomId();
      found = { id, browser: { principals: new Set(), expires: 0 } };
      browsers.set(tokenKey(id), found.browser);
    }
    for (const entry of [realm, ...extraRealms]) {
      const name = subject(entry, principal);
      found.browser.principals.delete(name);
      found.browser.principals.add(name);
      if (found.browser.principals.size > maxPrincipals) found.browser.principals.delete(found.browser.principals.values().next().value);
    }
    found.browser.expires = now() + ttlMs;
    res.append('Set-Cookie', `${cookieName(req)}=${found.id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(ttlMs / 1000)}${secure(req) ? '; Secure' : ''}`);
    return true;
  }

  function revoke(realm, principal) {
    const name = subject(realm, principal);
    for (const [id, browser] of browsers) {
      browser.principals.delete(name);
      if (!browser.principals.size) browsers.delete(id);
    }
  }

  return { claim, issue, revoke, prune };
}
