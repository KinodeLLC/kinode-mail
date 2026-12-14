export const MAX_ENVELOPE_ROWS = 75;
export const MAX_ENVELOPE_FIELD_CHARS = 512;
export const MAX_ENVELOPE_TOTAL_CHARS = 64 * 1024;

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
