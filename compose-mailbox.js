export function snapshotMailbox(mail) {
  return Object.freeze({ address: mail.address, password: mail.password });
}

export function matchesComposeMailbox(session, expectedAddress) {
  return typeof expectedAddress === 'string' && expectedAddress !== '' &&
    session.mail?.address === expectedAddress;
}
