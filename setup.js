import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { dataDir, defaults, initialize } from './config.js';

async function setup() {
  try { await access(path.join(dataDir, 'config.json')); throw new Error('This installation already has an administrator. Open /admin to change settings.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Run setup in an interactive terminal.');
  let hidden = false;
  const output = new Writable({ write(chunk, encoding, done) { if (!hidden) process.stdout.write(chunk, encoding); done(); } });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  const ask = async (label, fallback = '') => (await rl.question(label + (fallback ? ' [' + fallback + ']' : '') + ': ')).trim() || fallback;
  const secret = async label => {
    process.stdout.write(label + ': ');
    hidden = true;
    try { return await rl.question(''); } finally { hidden = false; process.stdout.write('\n'); }
  };
  try {
    console.log('Kinode Mail setup\nData directory: ' + dataDir);
    const port = await ask('Web port', String(defaults.port));
    const bind = await ask('Listen address', defaults.bind);
    const origin = await ask('Public origin (HTTPS for remote access)', 'http://localhost:' + port);
    console.log('Using an existing mail provider? Enter its IMAP and SMTP settings below. To install your own mail server first, use the hMailServer or Stalwart launchers in the installers directory.');
    const imapHost = await ask('IMAP hostname');
    const imapMode = await ask('IMAP security (tls/starttls)', 'tls');
    const imapPort = await ask('IMAP port', imapMode === 'tls' ? '993' : '143');
    const smtpHost = await ask('SMTP hostname', imapHost);
    const smtpMode = await ask('SMTP security (tls/starttls)', 'starttls');
    const smtpPort = await ask('SMTP port', smtpMode === 'tls' ? '465' : '587');
    const name = await ask('Site name', defaults.name);
    const username = await ask('Administrator username', 'admin');
    const password = await secret('Administrator password (12 or more characters)');
    if (password !== await secret('Confirm password')) throw new Error('The passwords differ.');
    await initialize({ ...defaults, bind, port, origin, imapHost, imapMode, imapPort, smtpHost, smtpMode, smtpPort, name }, username, password);
    console.log('Setup complete. Run npm start, then open ' + origin + '/admin.');
    console.log('Local access needs no router forwarding or public DNS.');
    const website = new URL(origin);
    if (website.protocol === 'https:') {
      console.log('Public webmail: point your webmail DNS name (' + website.hostname + ') at the HTTPS proxy. Forward TCP ' + (website.port || '443') + ' to that proxy. Standard Caddy installations also use TCP 80 for redirects and certificate validation.');
    }
    console.log('Keep the webmail backend port ' + port + ' private. Allow outbound IMAP ' + imapHost + ':' + imapPort + ' and SMTP ' + smtpHost + ':' + smtpPort + '.');
    console.log('Open ' + origin + '/admin/network for the router and DNS guide, including records for running your own mail server.');
  } finally { rl.close(); }
}
setup().catch(error => { console.error(error.message); process.exitCode = 1; });
