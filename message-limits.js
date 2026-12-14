import { simpleParser } from 'mailparser';

export const MAX_MESSAGE_SOURCE_BYTES = 32 * 1024 * 1024;
export const MAX_MESSAGE_HTML_BYTES = 4 * 1024 * 1024;
export const MAX_MESSAGE_TEXT_BYTES = 4 * 1024 * 1024;
export const MAX_MESSAGE_ATTACHMENTS = 24;
export const MAX_DECODED_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const MAX_MIME_BOUNDARY_LINES = 512;
const MAX_MULTIPART_DECLARATIONS = 32;
const MAX_SOURCE_LINES = 750000;
const MAX_HEADER_LINE_BYTES = 8192;
const MAX_PART_HEADER_BYTES = 65536;

export class MessageLimitError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'MessageLimitError';
    this.status = status;
    this.code = 'MESSAGE_LIMIT';
  }
}

function tooLarge() { return new MessageLimitError(413, 'This message is too large or complex to open in webmail. Use an IMAP client to read it.'); }

function multipartBoundary(contentType) {
  const parts = [];
  let start = 0, quoted = false, escaped = false;
  for (let index = 0; index < contentType.length; index++) {
    const char = contentType[index];
    if (escaped) { escaped = false; continue; }
    if (quoted && char === '\\') { escaped = true; continue; }
    if (char === '"') quoted = !quoted;
    if (char === ';' && !quoted) { parts.push(contentType.slice(start, index)); start = index + 1; }
  }
  parts.push(contentType.slice(start));
  if (!/^\s*multipart\s*\//i.test(parts[0])) return null;
  let boundary;
  for (const parameter of parts.slice(1)) {
    const equals = parameter.indexOf('=');
    if (equals < 0 || parameter.slice(0, equals).trim().toLowerCase() !== 'boundary') continue;
    if (boundary !== undefined) throw tooLarge();
    const value = parameter.slice(equals + 1).trim();
    if (value.startsWith('"')) {
      let result = '', escape = false, closed = false;
      for (let index = 1; index < value.length; index++) {
        const char = value[index];
        if (escape) { result += char; escape = false; }
        else if (char === '\\') escape = true;
        else if (char === '"') { if (value.slice(index + 1).trim()) throw tooLarge(); closed = true; break; }
        else result += char;
      }
      if (!closed || escape) throw tooLarge();
      boundary = result;
    } else {
      if (/\s/.test(value)) throw tooLarge();
      boundary = value;
    }
    if (!boundary || boundary.length > 200 || /[\r\n]/.test(boundary)) throw tooLarge();
  }
  if (boundary === undefined) throw tooLarge();
  return boundary;
}

export async function fetchBoundedMessage(client, uid, { flags = false, maxBytes = MAX_MESSAGE_SOURCE_BYTES } = {}) {
  const id = String(uid);
  const metadata = await client.fetchOne(id, { size: true }, { uid: true });
  if (!metadata) throw new Error('Message not found');
  if (!Number.isSafeInteger(metadata.size) || metadata.size < 0) throw new MessageLimitError(502, 'The mail server did not provide a valid message size.');
  if (metadata.size > maxBytes) throw tooLarge();
  const message = await client.fetchOne(id, { source: { start: 0, maxLength: maxBytes + 1 }, ...(flags ? { flags: true } : {}) }, { uid: true });
  if (!message?.source) throw new Error('Message not found');
  if (message.source.length > maxBytes) throw tooLarge();
  if (message.source.length < metadata.size) throw new MessageLimitError(502, 'The mail server returned an incomplete message.');
  return message;
}

export function checkMimeStructure(source) {
  if (!source || source.length > MAX_MESSAGE_SOURCE_BYTES) throw tooLarge();
  let offset = 0, lines = 0, boundaries = 0, multipart = 0;
  let inHeaders = true, contentType = '', readingContentType = false, headerBytes = 0;
  const declaredBoundaries = [];
  function finishHeaders() {
    const boundary = multipartBoundary(contentType);
    if (boundary !== null) {
      if (++multipart > MAX_MULTIPART_DECLARATIONS) throw tooLarge();
      declaredBoundaries.push(boundary);
    }
    contentType = '';
    readingContentType = false;
  }
  while (offset < source.length) {
    const newline = source.indexOf(10, offset);
    const end = newline < 0 ? source.length : newline;
    const length = end - offset;
    if (inHeaders && (length > MAX_HEADER_LINE_BYTES || (headerBytes += length + 1) > MAX_PART_HEADER_BYTES)) throw tooLarge();
    const line = source.subarray(offset, Math.min(end, offset + (inHeaders ? MAX_HEADER_LINE_BYTES : 512))).toString('latin1').replace(/\r$/, '');
    if (++lines > MAX_SOURCE_LINES) throw tooLarge();
    if (inHeaders) {
      if (!line) {
        finishHeaders();
        inHeaders = false;
      } else if (/^[ \t]/.test(line)) {
        if (readingContentType) {
          if (contentType.length + line.length > MAX_HEADER_LINE_BYTES) throw tooLarge();
          contentType += line;
        }
      } else {
        if (readingContentType) finishHeaders();
        readingContentType = /^content-type\s*:/i.test(line);
        if (readingContentType) contentType = line.slice(line.indexOf(':') + 1);
      }
    } else if (line.startsWith('--')) {
      for (let index = declaredBoundaries.length - 1; index >= 0; index--) {
        const marker = `--${declaredBoundaries[index]}`;
        if (!line.startsWith(marker)) continue;
        let cursor = offset + marker.length;
        const closing = source[cursor] === 45 && source[cursor + 1] === 45;
        if (closing) cursor += 2;
        while (cursor < end && (source[cursor] === 32 || source[cursor] === 9 || source[cursor] === 13)) cursor++;
        if (cursor === end) {
          if (++boundaries > MAX_MIME_BOUNDARY_LINES) throw tooLarge();
          declaredBoundaries.length = index + (closing ? 0 : 1);
          if (!closing) { inHeaders = true; headerBytes = 0; }
          break;
        }
      }
    }
    offset = newline < 0 ? source.length : newline + 1;
  }
  if (inHeaders && readingContentType) finishHeaders();
}

export async function parseBoundedMessage(source, parser = simpleParser) {
  checkMimeStructure(source);
  const parsed = await parser(source, { maxHtmlLengthToParse: 2 * 1024 * 1024, skipTextToHtml: true, skipImageLinks: true });
  if (Buffer.byteLength(parsed.html || '', 'utf8') > MAX_MESSAGE_HTML_BYTES ||
      Buffer.byteLength(parsed.text || '', 'utf8') > MAX_MESSAGE_TEXT_BYTES ||
      (parsed.attachments || []).length > MAX_MESSAGE_ATTACHMENTS ||
      (parsed.attachments || []).reduce((total, attachment) => total + (attachment.content?.length || 0), 0) > MAX_DECODED_ATTACHMENT_BYTES) throw tooLarge();
  return parsed;
}

export function createMessageWorkLimiter({ maxActive = 2, maxPerMailboxPerMinute = 120, now = Date.now } = {}) {
  const mailboxes = new Map();
  let active = 0;
  function prune() {
    const time = now();
    for (const [address, state] of mailboxes) if (state.until <= time) mailboxes.delete(address);
  }
  async function run(address, task) {
    const time = now();
    let state = mailboxes.get(address);
    if (state && state.until <= time) { mailboxes.delete(address); state = undefined; }
    if (active >= maxActive) throw new MessageLimitError(503, 'Webmail is busy loading messages. Try again shortly.');
    if (state?.count >= maxPerMailboxPerMinute) throw new MessageLimitError(429, 'Too many messages opened. Try again in a minute.');
    if (!state && mailboxes.size >= 10000) {
      prune();
      if (mailboxes.size >= 10000) throw new MessageLimitError(503, 'Webmail is busy loading messages. Try again shortly.');
    }
    state ||= { count: 0, until: time + 60000 };
    mailboxes.set(address, state);
    state.count++;
    active++;
    try { return await task(); }
    finally { active--; }
  }
  return { run, prune };
}
