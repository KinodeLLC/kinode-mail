export function isDirectLoopback(req) {
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress);
}

export function isSetupHost(host, port) {
  return ['127.0.0.1', 'localhost', '[::1]'].some(name => host === `${name}:${port}`);
}
