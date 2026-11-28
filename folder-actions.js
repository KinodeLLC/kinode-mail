import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

class FolderError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function stale() { return new FolderError(409, 'The mailbox or folder changed. Open the folder menu and try again.'); }

// MOVE and UIDPLUS are part of the base protocol in active IMAP4rev2 sessions.
function supports(client, extension) {
  return client.capabilities.has(extension) || client.enabled?.has('IMAP4REV2') ||
    (client.capabilities.has('IMAP4rev2') && !client.capabilities.has('IMAP4rev1'));
}

export function trashFolder(entries) {
  const folders = entries.filter(entry => !entry.flags?.has('\\Noselect'));
  return folders.find(entry => entry.specialUse === '\\Trash') || folders.find(entry => entry.path.toLowerCase() === 'trash');
}

async function targets(client, folder) {
  if (!folder || folder === 'All Mail' || folder === 'Starred') throw new FolderError(400, 'Choose a mail folder.');
  const entries = (await client.list()).filter(entry => !entry.flags?.has('\\Noselect'));
  const source = entries.find(entry => entry.path === folder);
  if (!source) throw new FolderError(404, 'Folder not found.');
  if (source.specialUse === '\\All' || source.specialUse === '\\Flagged') throw new FolderError(400, 'Choose a mail folder.');
  const trash = trashFolder(entries);
  if (!trash) throw new FolderError(409, 'Open your mailbox to set up Trash, then try again.');
  return { folder, physicalPath: source.physicalPath || folder, trashPath: trash.path, physicalTrash: trash.physicalPath || trash.path,
    delimiter: source.delimiter || '/', trashDelimiter: trash.delimiter || '/', permanent: source === trash };
}

export async function previewFolder(client, folder, nativeEmpty) {
  const snapshot = await targets(client, folder);
  const lock = await client.getMailboxLock(folder, { readOnly: true });
  try {
    const box = client.mailbox;
    if (!box.uidValidity || !Number.isSafeInteger(box.uidNext) || box.uidNext < 1) throw stale();
    snapshot.uidValidity = String(box.uidValidity);
    snapshot.maxUid = box.uidNext - 1;
    // Count exactly the UIDs included, even if another client delivers during preview.
    const ids = snapshot.maxUid && box.exists ? await client.search({ uid: '1:' + snapshot.maxUid }, { uid: true }) : [];
    if (!Array.isArray(ids)) throw new Error('Could not count messages.');
    snapshot.count = ids.length;
    if (snapshot.count && !supports(client, 'UIDPLUS') && (snapshot.permanent || !supports(client, 'MOVE'))) {
      if (!nativeEmpty) throw new FolderError(422, 'This mail server does not support safely emptying this folder.');
      snapshot.native = await nativeEmpty('preview', snapshot);
    }
    return snapshot;
  } finally { lock.release(); }
}

export async function emptyFolder(client, snapshot, nativeEmpty) {
  const current = await targets(client, snapshot.folder);
  if (current.physicalPath !== snapshot.physicalPath || current.physicalTrash !== snapshot.physicalTrash || current.permanent !== snapshot.permanent) throw stale();
  const lock = await client.getMailboxLock(snapshot.folder);
  try {
    if (String(client.mailbox.uidValidity) !== snapshot.uidValidity || client.mailbox.readOnly) throw stale();
    if (!snapshot.count || !client.mailbox.exists) return 0;
    if (snapshot.native) {
      if (!nativeEmpty) throw stale();
      const result = await nativeEmpty('empty', snapshot);
      return result.count;
    }
    const range = '1:' + snapshot.maxUid;
    const ids = await client.search({ uid: range }, { uid: true });
    if (!Array.isArray(ids)) throw new Error('Could not check the folder.');
    if (!ids.length) return 0;
    if (!snapshot.permanent && supports(client, 'MOVE')) {
      if (!await client.messageMove(range, current.trashPath, { uid: true })) throw new Error('Could not move messages to Trash.');
    } else {
      if (!supports(client, 'UIDPLUS')) throw stale();
      if (!snapshot.permanent && !await client.messageCopy(range, current.trashPath, { uid: true })) throw new Error('Could not copy messages to Trash.');
      if (!await client.messageDelete(range, { uid: true })) throw new Error('Could not remove messages from the folder.');
      // ImapFlow can report a successful UID EXPUNGE after a rejected flag update.
      const remaining = await client.search({ uid: range }, { uid: true });
      if (!Array.isArray(remaining) || remaining.length) throw new Error('Some messages are still in the folder.');
    }
    return ids.length;
  } finally { lock.release(); }
}

// hMailServer 5.x has no UID EXPUNGE. Its local mailbox API deletes one record
// and its message file by ID without expunging any other client's deleted flags.
export function localHmailEmpty(mail, port, address) {
  return (action, snapshot) => new Promise((resolve, reject) => {
    const script = fileURLToPath(new URL('./empty-hmail-folder.ps1', import.meta.url));
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      { windowsHide: true, maxBuffer: 65536 }, (error, stdout) => {
        try {
          const result = JSON.parse(stdout.trim());
          if (result.stale) return reject(stale());
          if (result.unsupported) return reject(new FolderError(422, 'This mail server does not support safely emptying this folder.'));
          if (error || !result.ok) return reject(new Error('Could not complete the mail server folder operation.'));
          resolve(result.data);
        } catch { reject(new Error('The local mail server did not respond.')); }
      });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ action, login: mail.address, password: mail.password, port, address, snapshot }));
  });
}

export function installFolderActions(app, { withImap, requireMail, requireMailJson, checkCsrf, sendPage, nativeFor }) {
  const active = new Set();
  app.get('/mail/folders/empty-preview', requireMailJson, async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const mail = req.session.mail;
    try {
      if (req.query.mailbox !== mail.address) throw stale();
      const snapshot = await withImap(mail, client => previewFolder(client, req.query.folder, nativeFor?.(mail, client)));
      if (req.session.mail !== mail) throw stale();
      const tokens = req.session.folderConfirmations ??= new Map();
      if (tokens.size >= 8) tokens.delete(tokens.keys().next().value);
      const token = randomBytes(24).toString('base64url');
      tokens.set(token, { snapshot, mail, expires: Date.now() + 300000 });
      res.json({ folder: snapshot.folder, count: snapshot.count, permanent: snapshot.permanent, token });
    } catch (error) {
      if (error instanceof FolderError) return res.status(error.status).json({ error: error.message });
      next(error);
    }
  });
  app.post('/mail/folders/empty', requireMail, checkCsrf, async (req, res, next) => {
    const mail = req.session.mail;
    try {
      const tokens = req.session.folderConfirmations;
      const confirmation = tokens?.get(req.body.token);
      if (!confirmation || confirmation.mail !== mail || req.body.mailbox !== mail.address || confirmation.snapshot.folder !== req.body.folder || confirmation.expires < Date.now()) throw stale();
      tokens.delete(req.body.token);
      const snapshot = confirmation.snapshot;
      const key = JSON.stringify([mail.address, snapshot.physicalPath]);
      if (active.has(key)) throw stale();
      active.add(key);
      let count;
      try { count = await withImap(mail, client => emptyFolder(client, snapshot, nativeFor?.(mail, client))); }
      finally { active.delete(key); }
      const message = count ? count + (count === 1 ? ' message ' : ' messages ') + (snapshot.permanent ? 'permanently deleted' : 'moved to Trash') : 'Folder already empty';
      res.redirect(303, '/mail?' + new URLSearchParams({ folder: snapshot.folder, message }));
    } catch (error) {
      if (error instanceof FolderError) return sendPage(req, res, 'Folder action', '<p><a href="/mail">Back to webmail</a></p>', 'Error: ' + error.message, error.status);
      next(error);
    }
  });
}
