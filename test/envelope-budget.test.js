import assert from 'node:assert/strict';
import test from 'node:test';
import { budgetEnvelopeRows, MAX_ENVELOPE_FIELD_CHARS, MAX_ENVELOPE_ROWS, MAX_ENVELOPE_TOTAL_CHARS } from '../envelope-budget.js';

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
