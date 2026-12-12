function validUid(value) {
  const uid = Number(value);
  return Number.isSafeInteger(uid) && uid > 0 ? uid : null;
}

function normalizedMessageId(value) {
  return String(value || '').trim().replace(/^<|>$/g, '').toLowerCase();
}

function fetchedMessageId(message) {
  if (message?.envelope?.messageId) return message.envelope.messageId;
  const headers = message?.headers?.toString('utf8') || '';
  return headers.match(/^message-id:\s*(.+)$/im)?.[1] || '';
}

// hMailServer can accept APPEND without returning APPENDUID, then briefly return
// no match for a HEADER SEARCH. Inspect the newest Drafts entries by sequence
// number as a second way to find the exact message we just saved.
export async function findSavedDraftUid(client, saved, messageId) {
  const appendedUid = validUid(saved?.uid);
  if (appendedUid && saved?.uidValidity != null) return appendedUid;

  const expected = normalizedMessageId(messageId);
  if (appendedUid) {
    try {
      const message = await client.fetchOne(String(appendedUid), { uid: true, envelope: true, headers: ['message-id'] }, { uid: true });
      if (normalizedMessageId(fetchedMessageId(message)) === expected) return appendedUid;
    } catch { /* A sequence-derived UID still needs an exact message match. */ }
  }
  try {
    const matches = await client.search({ header: { 'Message-ID': expected } }, { uid: true });
    for (const uid of (matches || []).map(validUid).filter(Boolean).sort((a, b) => b - a).slice(0, 32)) {
      const message = await client.fetchOne(String(uid), { uid: true, envelope: true, headers: ['message-id'] }, { uid: true });
      if (normalizedMessageId(fetchedMessageId(message)) === expected) return uid;
    }
  } catch { /* Some servers cannot search a newly appended message yet. */ }

  let count = Number(client.mailbox?.exists) || 0;
  try {
    const status = await client.status('Drafts', { messages: true });
    count = Math.max(count, Number(status?.messages) || 0);
  } catch { /* Use the selected mailbox count if STATUS is unavailable. */ }

  for (let sequence = count; sequence > Math.max(0, count - 32); sequence--) {
    let message;
    try { message = await client.fetchOne(String(sequence), { uid: true, envelope: true, headers: ['message-id'] }); }
    catch { continue; }
    const uid = validUid(message?.uid);
    if (uid && normalizedMessageId(fetchedMessageId(message)) === expected) return uid;
  }

  throw new Error('Draft saved without a trackable UID');
}
