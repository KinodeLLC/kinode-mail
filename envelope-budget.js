import { simpleParser } from 'mailparser';

export const MAX_ENVELOPE_ROWS = 75;
export const MAX_ENVELOPE_FIELD_CHARS = 512;
export const MAX_ENVELOPE_TOTAL_CHARS = 64 * 1024;
export const MAX_ENVELOPE_HEADER_BYTES = 8 * 1024;
export const ENVELOPE_IMAP_LIMITS = Object.freeze({
  maxLineLength: 256 * 1024,
  maxLiteralSize: 128 * 1024,
  maxResponseSize: 512 * 1024
});
const FETCH_BATCH_SIZE = 10;

export class EnvelopeLimitError extends Error {
  constructor() {
    super('The mail server returned envelope data that is too large to show in webmail.');
    this.name = 'EnvelopeLimitError';
    this.status = 413;
  }
}

export async function envelopeFromPrefix(source, parser = simpleParser) {
  if (!Buffer.isBuffer(source) || source.length > MAX_ENVELOPE_HEADER_BYTES) return { subject: '', from: [] };
  const crlf = source.indexOf('\r\n\r\n');
  const lf = source.indexOf('\n\n');
  const end = crlf >= 0 && (lf < 0 || crlf <= lf) ? crlf + 4 : lf >= 0 ? lf + 2 : -1;
  if (end < 0) return { subject: '', from: [] };
  try {
    const parsed = await parser(source.subarray(0, end), { skipTextToHtml: true, skipHtmlToText: true, skipImageLinks: true });
    return { subject: parsed.subject || '', from: parsed.from?.value || [], date: parsed.date };
  } catch {
    return { subject: '', from: [] };
  }
}

export async function fetchBoundedEnvelopeRows(client, ids, { uid = false, sourceFolder, parser = simpleParser } = {}) {
  if (!Array.isArray(ids) || ids.length > MAX_ENVELOPE_ROWS || ids.some(id => !Number.isSafeInteger(id) || id < 1)) throw new Error('Invalid envelope range');
  const rows = [];
  for (let offset = 0; offset < ids.length; offset += FETCH_BATCH_SIZE) {
    const batch = ids.slice(offset, offset + FETCH_BATCH_SIZE);
    let fetched;
    try {
      fetched = await client.fetchAll(batch.join(','), {
        uid: true, flags: true, internalDate: true,
        source: { start: 0, maxLength: MAX_ENVELOPE_HEADER_BYTES }
      }, { uid });
    } catch (error) {
      if (['LiteralTooLarge', 'ResponseTooLarge', 'LineTooLarge'].includes(error?.code)) throw new EnvelopeLimitError();
      throw error;
    }
    if (fetched.length > batch.length) throw new Error('Mail server returned too many messages');
    for (const message of fetched) {
      const { source, ...metadata } = message;
      rows.push({ ...metadata, ...(sourceFolder ? { sourceFolder } : {}), envelope: await envelopeFromPrefix(source, parser) });
    }
  }
  return budgetEnvelopeRows(rows);
}

export function budgetEnvelopeRows(messages, { maxRows = MAX_ENVELOPE_ROWS, maxFieldChars = MAX_ENVELOPE_FIELD_CHARS, maxTotalChars = MAX_ENVELOPE_TOTAL_CHARS } = {}) {
  let remaining = maxTotalChars;
  const take = (value, limit = maxFieldChars) => {
    const text = String(value || '').slice(0, Math.min(limit, maxFieldChars, remaining));
    remaining -= text.length;
    return text;
  };
  const addresses = value => Array.isArray(value) ? value.slice(0, 4).map(address => ({
    name: take(address?.name, 128),
    address: take(address?.address, 254)
  })) : [];
  return (Array.isArray(messages) ? messages : []).slice(0, maxRows).map(message => {
    const envelope = message?.envelope || {};
    return {
      ...message,
      envelope: {
        date: envelope.date,
        subject: take(envelope.subject),
        from: addresses(envelope.from),
        sender: addresses(envelope.sender),
        replyTo: addresses(envelope.replyTo),
        to: addresses(envelope.to),
        cc: addresses(envelope.cc),
        bcc: addresses(envelope.bcc),
        messageId: take(envelope.messageId, 254),
        inReplyTo: take(envelope.inReplyTo, 254)
      }
    };
  });
}
