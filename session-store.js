import { randomBytes } from 'node:crypto';

const defaultSessionMs = 30 * 60 * 1000;
const defaultMaxSessions = 10000;
const defaultMaxMailboxSessions = 32;

export function createSessionStore({ origin, sessionMs = defaultSessionMs, maxSessions = defaultMaxSessions,
  now = Date.now, randomId = () => randomBytes(32).toString('base64url') }) {
  const secure = new URL(origin).protocol === 'https:';
  const cookieName = secure ? '__Host-kmsmail' : 'kmsmail';
  const sessions = new Map();
  const anonymousIds = new Set();

  function readCookie(req) {
    const matches = (req.headers.cookie || '').split(';').map(value => value.trim())
      .filter(value => value.startsWith(`${cookieName}=`));
    if (matches.length !== 1) return;
    const id = matches[0].slice(cookieName.length + 1);
    return /^[A-Za-z0-9_-]{43}$/.test(id) ? id : undefined;
  }

  function remove(id) {
    sessions.delete(id);
    anonymousIds.delete(id);
  }

  function setCookie(res, id) {
    res.setHeader('Set-Cookie', `${cookieName}=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(sessionMs / 1000)}${secure ? '; Secure' : ''}`);
  }

  function evictAnonymous() {
    while (anonymousIds.size) {
      const id = anonymousIds.values().next().value;
      anonymousIds.delete(id);
      const session = sessions.get(id);
      if (session && !session.mail && !session.admin) {
        sessions.delete(id);
        return true;
      }
    }
    return false;
  }

  function get(req, res, { passive = false } = {}) {
    let id = readCookie(req);
    let session = id ? sessions.get(id) : undefined;
    if (session && session.expires <= now()) {
      remove(id);
      session = undefined;
    }
    if (passive) return session || {};
    if (!session) {
      if (sessions.size >= maxSessions && !evictAnonymous()) return null;
      id = randomId();
      session = { csrf: randomId(), expires: now() + sessionMs };
      sessions.set(id, session);
      anonymousIds.add(id);
    }
    session.expires = now() + sessionMs;
    if (session.mail || session.admin) anonymousIds.delete(id);
    req.sessionId = id;
    setCookie(res, id);
    return session;
  }

  function rotate(req, res) {
    if (req.sessionId) remove(req.sessionId);
    const id = randomId();
    req.session.csrf = randomId();
    req.session.expires = now() + sessionMs;
    sessions.set(id, req.session);
    if (!req.session.mail && !req.session.admin) anonymousIds.add(id);
    req.sessionId = id;
    setCookie(res, id);
  }

  function reclassify(id) {
    const session = sessions.get(id);
    if (!session) return;
    if (session.mail || session.admin) anonymousIds.delete(id);
    else anonymousIds.add(id);
  }

  function prune() {
    const time = now();
    for (const [id, session] of sessions) if (session.expires <= time) remove(id);
  }

  function canAddMailbox(address, currentId, limit = defaultMaxMailboxSessions) {
    prune();
    let active = 0;
    for (const [id, session] of sessions) {
      if (id === currentId) continue;
      if (session.mailAccounts?.[address] || session.mail?.address === address) {
        if (++active >= limit) return false;
      }
    }
    return true;
  }

  return { cookieName, sessions, get, rotate, reclassify, prune, canAddMailbox };
}
