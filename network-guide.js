export function networkSections(config) {
  const origin = new URL(config.origin);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  const webHost = local ? 'webmail.example.org' : origin.hostname;
  const httpsPort = origin.protocol === 'https:' ? origin.port || '443' : '443';
  return [
    { title: 'Open webmail from home', items: [
      'On the same computer, use the local address. No router forwarding or public DNS is needed.',
      'For other devices on your LAN, give the HTTPS reverse proxy a LAN address and a hostname your devices can resolve. Keep the router’s WAN ports closed.'
    ] },
    { title: 'Open webmail from the internet', items: [
      'Reserve a LAN IP for the HTTPS reverse proxy. In your router’s Port Forwarding or NAT screen, forward inbound TCP ' + httpsPort + ' to the proxy’s HTTPS listener. Allow that port in the proxy host firewall.',
      'For a standard Caddy setup, use public TCP 443 for HTTPS and forward TCP 80 to the proxy for HTTP redirects and HTTP-01 certificate validation. DNS-based validation can work with 80 closed. If your public HTTPS port is custom, configure certificate validation separately.',
      'Point the proxy at the Kinode Mail web listener on port ' + config.port + '. Keep that backend private. When both processes share a host, use 127.0.0.1.',
      'Create a DNS A record for ' + webHost + ' pointing to the proxy’s public IPv4 address. Add AAAA only if the proxy is reachable over IPv6 and its firewall permits HTTPS. Point an existing proxy hostname or a tunnel at that service when you use one.',
      'Test from a phone with Wi-Fi turned off. If your ISP uses carrier-grade NAT, ask for a public IP or use an HTTPS tunnel.'
    ] },
    { title: 'Connect an existing mail provider', items: [
      'Allow outbound TCP from webmail to ' + config.imapHost + ' on ' + config.imapPort + ' for IMAP and to ' + config.smtpHost + ' on ' + config.smtpPort + ' for SMTP submission. These connections originate on your server and need no inbound router rule.',
      'Keep your provider’s MX, SPF, DKIM and DMARC records. Adding a webmail hostname alone requires no change to mail delivery.'
    ] },
    { title: 'Run the mail server yourself', items: [
      'For a home mail server receiving internet mail, forward inbound TCP 25 to its SMTP listener and allow it in the host firewall. Direct outbound delivery also needs outbound TCP 25. Check ISP restrictions or use an SMTP relay.',
      'Devices outside your LAN that connect directly to IMAP or SMTP submission need those listeners exposed too, commonly TCP 993 for IMAPS and TCP 587 with STARTTLS or 465 with implicit TLS. If only webmail connects internally, keep those ports private.',
      'Create an A record for mail.example.org pointing to the mail server’s public IPv4 address. Add AAAA only for working IPv6. At the domain root (@), add MX with priority 10 and target mail.example.org. Use your own domain and a hostname with address records for the MX target.',
      'At @, publish one SPF TXT record covering every authorized sender and relay. For a single IPv4 sender an example is v=spf1 ip4:203.0.113.10 -all. Replace the example address and merge with any existing SPF record.',
      'Enable DKIM signing on your mail server and publish its generated public key at SELECTOR._domainkey. Use the exact selector and TXT value it gives you. A provider may instead supply a CNAME.',
      'Publish DMARC as TXT at _dmarc. A starting example is v=DMARC1; p=none. Check alignment and reports before moving to quarantine or reject. To receive aggregate reports, add rua=mailto: with a mailbox you control.',
      'Ask the IP provider to set reverse DNS (PTR) for the sending IP to mail.example.org. That hostname should resolve back to the same IP. Use an SMTP relay if your provider cannot supply reverse DNS.'
    ] }
  ];
}
export function networkGuide(config, esc) {
  const cards = networkSections(config).map(({ title, items }) =>
    '<section class="card"><h2>' + esc(title) + '</h2><ul>' + items.map(item => '<li>' + esc(item) + '</li>').join('') + '</ul></section>');
  return '<div class="network-guide">' + cards.join('') + '</div>';
}
