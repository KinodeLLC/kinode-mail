import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MessageLimitError,
  checkMimeStructure,
  createMessageWorkLimiter,
  fetchBoundedMessage,
  parseBoundedMessage
} from '../message-limits.js';
import { renderMessageHtml } from '../message-render.js';

function fakeClient(size, source) {
  const requests = [];
  return {
    requests,
    async fetchOne(uid, query, options) {
      requests.push({ uid, query, options });
      return requests.length === 1 ? { size } : { source, flags: new Set(['\\Flagged']) };
    }
  };
}

test('reported oversize messages stop before source fetch', async () => {
  const client = fakeClient(11, Buffer.alloc(11));
  await assert.rejects(fetchBoundedMessage(client, 7, { maxBytes: 10 }), error => error instanceof MessageLimitError && error.status === 413);
  assert.equal(client.requests.length, 1);
  assert.deepEqual(client.requests[0], { uid: '7', query: { size: true }, options: { uid: true } });
});

test('source fetch is capped even when reported size is false', async () => {
  const client = fakeClient(5, Buffer.alloc(11));
  await assert.rejects(fetchBoundedMessage(client, 7, { maxBytes: 10 }), error => error.status === 413);
  assert.deepEqual(client.requests[1].query, { source: { start: 0, maxLength: 11 } });
});

test('short source and missing size fail closed; normal source preserves flags', async () => {
  await assert.rejects(fetchBoundedMessage(fakeClient(8, Buffer.alloc(7)), 7, { maxBytes: 10 }), error => error.status === 502);
  await assert.rejects(fetchBoundedMessage(fakeClient(undefined, Buffer.alloc(7)), 7, { maxBytes: 10 }), error => error.status === 502);
  const client = fakeClient(7, Buffer.alloc(7));
  const result = await fetchBoundedMessage(client, 7, { maxBytes: 10, flags: true });
  assert.equal(result.source.length, 7);
  assert.deepEqual(client.requests[1].query, { source: { start: 0, maxLength: 11 }, flags: true });
});

test('excessive MIME boundaries and multipart declarations stop before parsing', async () => {
  let called = false;
  const parser = async () => { called = true; return {}; };
  const manyParts = Buffer.from('Content-Type: multipart/mixed; boundary="x"\r\n\r\n' + '--x\r\nContent-Type: text/plain\r\n\r\nhello\r\n'.repeat(513));
  await assert.rejects(parseBoundedMessage(manyParts, parser), error => error.status === 413);
  let nested = 'Content-Type: multipart/mixed; boundary="b0"\r\n\r\n';
  for (let index = 0; index < 32; index++) nested += `--b${index}\r\nContent-Type: multipart/mixed; boundary="b${index + 1}"\r\n\r\n`;
  await assert.rejects(parseBoundedMessage(Buffer.from(nested), parser), error => error.status === 413);
  assert.equal(called, false);
});

test('oversized folded headers stop before parsing', () => {
  const source = Buffer.from('Content-Type: text/plain\n' + ' '.repeat(512).concat('\n').repeat(2000));
  assert.throws(() => checkMimeStructure(source), error => error.status === 413);
});

test('a boundary hidden after a long MIME parameter cannot bypass part count', async () => {
  const header = 'MIME-Version: 1.0\r\nContent-Type: multipart/mixed; x=' + 'a'.repeat(520) + '; boundary=evil\r\n\r\n';
  const part = '--evil\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=x\r\nContent-Transfer-Encoding: base64\r\n\r\nYQ==\r\n';
  await assert.rejects(parseBoundedMessage(Buffer.from(header + part.repeat(513) + '--evil--\r\n')), error => error.status === 413);
  const quotedDecoy = 'Content-Type: multipart/mixed; x="boundary=decoy"; boundary=evil\r\n\r\n';
  await assert.rejects(parseBoundedMessage(Buffer.from(quotedDecoy + part.repeat(513) + '--evil--\r\n')), error => error.status === 413);
});

test('real MIME delimiters with long trailing whitespace count as parts', async () => {
  const header = 'MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n';
  const part = '--x' + ' '.repeat(510) + '\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=x\r\nContent-Transfer-Encoding: base64\r\n\r\nYQ==\r\n';
  const source = Buffer.from(header + part.repeat(513) + '--x--\r\n');
  let parsed = false;
  await assert.rejects(parseBoundedMessage(source, async () => { parsed = true; return {}; }), error => error.status === 413);
  assert.equal(parsed, false);
});

test('plain-text body lines resembling MIME delimiters and headers remain readable', async () => {
  const text = '-- note\r\n'.repeat(513) + 'Content-Type: multipart/mixed\r\n'.repeat(33);
  const source = Buffer.from(`Subject: Notes\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text}`);
  const parsed = await parseBoundedMessage(source);
  assert.equal(parsed.subject, 'Notes');
  assert.match(parsed.text, /-- note/);
  assert.match(parsed.text, /Content-Type: multipart\/mixed/);
});

test('decoded attachment and HTML output limits reject after bounded parse', async () => {
  const source = Buffer.from('Subject: Test\r\n\r\nHello');
  await assert.rejects(parseBoundedMessage(source, async () => ({ attachments: [{ content: Buffer.alloc(20 * 1024 * 1024 + 1) }] })), error => error.status === 413);
  await assert.rejects(parseBoundedMessage(source, async () => ({ html: 'x'.repeat(4 * 1024 * 1024 + 1) })), error => error.status === 413);
  await assert.rejects(parseBoundedMessage(source, async () => ({ attachments: Array.from({ length: 25 }, () => ({ content: Buffer.alloc(0) })) })), error => error.status === 413);
  checkMimeStructure(source);
  const parsed = await parseBoundedMessage(source);
  assert.equal(parsed.subject, 'Test');
  assert.match(parsed.text, /Hello/);
});

test('a CID image survives bounded parsing and rendering', async () => {
  const source = Buffer.from('From: a@example.test\r\nTo: b@example.test\r\nSubject: CID\r\nMIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="x"\r\n\r\n--x\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<img src="cid:logo@example.test">\r\n--x\r\nContent-Type: image/png\r\nContent-Transfer-Encoding: base64\r\nContent-ID: <logo@example.test>\r\nContent-Disposition: inline; filename="logo.png"\r\n\r\naW1hZ2U=\r\n--x--\r\n');
  const parsed = await parseBoundedMessage(source);
  assert.equal(parsed.attachments.length, 1);
  assert.match(renderMessageHtml(parsed).body, /src="data:image\/png;base64,aW1hZ2U="/);
});

test('boundary and part counts at the accepted edge can parse', async () => {
  const source = Buffer.from('Subject: Edge\r\nContent-Type: multipart/mixed; boundary="x"\r\n\r\n--x\r\nContent-Type: text/plain\r\n\r\nHello\r\n--x--\r\n');
  const parsed = await parseBoundedMessage(source);
  assert.match(parsed.text, /Hello/);
  checkMimeStructure(Buffer.from('Content-Type: multipart/mixed; boundary="x"\r\n\r\n' + '--x\r\nContent-Type: text/plain\r\n\r\nhello\r\n'.repeat(512)));
});

test('message work has process concurrency and per-mailbox rate limits', async () => {
  let time = 100;
  const limiter = createMessageWorkLimiter({ maxActive: 1, maxPerMailboxPerMinute: 2, now: () => time });
  let release;
  const pending = limiter.run('a@example.test', () => new Promise(resolve => { release = resolve; }));
  await assert.rejects(limiter.run('b@example.test', async () => 1), error => error.status === 503);
  release(1);
  assert.equal(await pending, 1);
  assert.equal(await limiter.run('a@example.test', async () => 2), 2);
  await assert.rejects(limiter.run('a@example.test', async () => 3), error => error.status === 429);
  assert.equal(await limiter.run('b@example.test', async () => 4), 4);
  time += 60001;
  assert.equal(await limiter.run('a@example.test', async () => 5), 5);
});
