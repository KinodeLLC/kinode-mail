import assert from 'node:assert/strict';
import test from 'node:test';
import { budgetEnvelopeRows, ENVELOPE_IMAP_LIMITS, EnvelopeLimitError, envelopeFromPrefix, fetchBoundedEnvelopeRows, MAX_ENVELOPE_FIELD_CHARS, MAX_ENVELOPE_HEADER_BYTES, MAX_ENVELOPE_ROWS, MAX_ENVELOPE_TOTAL_CHARS } from '../envelope-budget.js';

function textSize(row) {
  const envelope = row.envelope;
  return ['subject', 'messageId', 'inReplyTo'].reduce((sum, field) => sum + envelope[field].length, 0) +
    ['from', 'sender', 'replyTo', 'to', 'cc', 'bcc'].reduce((sum, field) => sum + envelope[field].reduce((part, address) => part + address.name.length + address.address.length, 0), 0);
}

test('oversized sender and subject fields stay within the row and aggregate budgets', () => {
  const huge = 'X'.repeat(100000);
  const rows = Array.from({ length: 200 }, (_, uid) => ({ uid, envelope: {
    subject: huge,
    from: Array.from({ length: 100 }, () => ({ name: huge, address: huge })),
    to: [{ name: huge, address: huge }]
  } }));
  const output = budgetEnvelopeRows(rows);
  assert.equal(output.length, MAX_ENVELOPE_ROWS);
  assert.equal(output[0].envelope.subject.length, MAX_ENVELOPE_FIELD_CHARS);
  assert.equal(output[0].envelope.from.length, 4);
  assert.equal(output[0].envelope.from[0].name.length, 128);
  assert.equal(output[0].envelope.from[0].address.length, 254);
  assert.ok(output.reduce((sum, row) => sum + textSize(row), 0) <= MAX_ENVELOPE_TOTAL_CHARS);
  assert.equal(rows[0].envelope.subject.length, 100000);
});

test('ordinary envelope values remain readable and ordered', () => {
  const rows = [{ uid: 7, flags: new Set(['\\Seen']), envelope: { subject: 'Hello', from: [{ name: 'A', address: 'a@example.test' }], date: new Date('2026-01-01') } }];
  const [row] = budgetEnvelopeRows(rows);
  assert.equal(row.uid, 7);
  assert.equal(row.envelope.subject, 'Hello');
  assert.deepEqual(row.envelope.from, [{ name: 'A', address: 'a@example.test' }]);
  assert.equal(row.flags, rows[0].flags);
  assert.equal(row.envelope.date, rows[0].envelope.date);
});

test('a bounded header prefix supplies decoded envelope fields without parsing body content', async () => {
  const prefix = Buffer.from('From: =?UTF-8?B?Sm9zw6k=?= <jose@example.test>\r\nSubject: =?UTF-8?B?Q2Fmw6k=?=\r\nDate: Tue, 1 Dec 2026 12:00:00 +0000\r\n\r\n' + 'x'.repeat(1000));
  const envelope = await envelopeFromPrefix(prefix);
  assert.equal(envelope.subject, 'Café');
  assert.deepEqual(envelope.from, [{ address: 'jose@example.test', name: 'José' }]);
  assert.equal((await envelopeFromPrefix(Buffer.from('Subject: ' + 'x'.repeat(MAX_ENVELOPE_HEADER_BYTES)))).subject, '');
  assert.equal((await envelopeFromPrefix(prefix, async () => { throw new Error('malformed header'); })).subject, '');
});

test('envelope fetch requests only short source prefixes in batches, then drops raw bytes', async () => {
  const requests = [];
  const source = Buffer.from('From: Sender <sender@example.test>\r\nSubject: Hello\r\n\r\nBody');
  const client = { async fetchAll(range, query, options) {
    requests.push({ range, query, options });
    return range.split(',').map(uid => ({ uid: Number(uid), flags: new Set(), internalDate: new Date('2026-12-01'), source }));
  } };
  const rows = await fetchBoundedEnvelopeRows(client, Array.from({ length: 23 }, (_, index) => index + 1), { uid: true, sourceFolder: 'Archive' });
  assert.equal(requests.length, 3);
  assert.deepEqual(requests.map(request => request.range.split(',').length), [10, 10, 3]);
  assert.deepEqual(requests[0].query.source, { start: 0, maxLength: MAX_ENVELOPE_HEADER_BYTES });
  assert.deepEqual(requests[0].options, { uid: true });
  assert.equal(rows.length, 23);
  assert.equal(rows[0].envelope.subject, 'Hello');
  assert.equal(rows[0].envelope.from[0].address, 'sender@example.test');
  assert.equal(rows[0].sourceFolder, 'Archive');
  assert.equal('source' in rows[0], false);
  assert.ok(ENVELOPE_IMAP_LIMITS.maxResponseSize > ENVELOPE_IMAP_LIMITS.maxLiteralSize);
});

test('oversized headers are skipped and oversized provider responses fail safely', async () => {
  const client = { async fetchAll() { return [{ uid: 1, source: Buffer.from('Subject: ' + 'x'.repeat(MAX_ENVELOPE_HEADER_BYTES)) }]; } };
  const [row] = await fetchBoundedEnvelopeRows(client, [1]);
  assert.equal(row.envelope.subject, '');
  assert.equal('source' in row, false);
  const oversized = { async fetchAll() { throw Object.assign(new Error('protocol limit'), { code: 'LiteralTooLarge' }); } };
  await assert.rejects(fetchBoundedEnvelopeRows(oversized, [1]), EnvelopeLimitError);
});

test('sequence fetches retain order and metadata for normal folders', async () => {
  const calls = [];
  const source = Buffer.from('From: A <a@example.test>\r\nSubject: Normal\r\n\r\n');
  const client = { async fetchAll(range, query, options) {
    calls.push({ range, options });
    return range.split(',').map(seq => ({ uid: Number(seq) + 100, seq: Number(seq), flags: new Set(['\\Seen']), internalDate: new Date('2026-12-01'), source }));
  } };
  const rows = await fetchBoundedEnvelopeRows(client, [2, 3, 4]);
  assert.deepEqual(rows.map(row => row.seq), [2, 3, 4]);
  assert.deepEqual(calls[0].options, { uid: false });
  assert.equal(rows[0].envelope.subject, 'Normal');
  assert.ok(rows[0].flags.has('\\Seen'));
});
