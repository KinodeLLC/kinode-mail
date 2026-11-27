import { fileURLToPath } from 'node:url';

const launchers = ['Install-hMailServer.ps1', 'Install-Stalwart.cmd', 'Install-Stalwart.ps1', 'Install-Stalwart.sh'];
const base = '/admin/mail-servers';
const hMailRelease = 'https://github.com/hmailserver/hmailserver/releases/tag/hMailServer-5.7.2-b3164';
const hMailInstaller = 'https://github.com/hmailserver/hmailserver/releases/download/hMailServer-5.7.2-b3164/hMailServer-5.7.2-B3164-x64.exe';
const stalwartGuide = 'https://stalw.art/docs/install/platform/docker/';

export function installMailServers(app, { requireAdmin, sendPage }) {
  for (const file of launchers) {
    app.get(base + '/download/' + file, requireAdmin, (req, res) => {
      res.download(fileURLToPath(new URL('./installers/' + file, import.meta.url)), file);
    });
  }
  app.get(base, requireAdmin, (req, res) => {
    sendPage(req, res, 'Mail server installation', `
      <p>Run a launcher on the computer that will host your mail. After setting up its domain, certificate and first mailbox, enter its IMAP and SMTP endpoints in <a href="/admin">webmail administration</a>.</p>
      <section class="card"><h2>hMailServer on Windows</h2>
      <p>The PowerShell launcher downloads the official 64-bit Windows installer for 5.7.2 build 3164, verifies its SHA-256 digest and opens the setup wizard. Approve the Windows elevation prompt to install the service.</p>
      <p><a class="button" href="${hMailInstaller}">Download Windows installer</a> <a href="${base}/download/Install-hMailServer.ps1">Download checksum-verifying launcher</a></p>
      <p>Double-click the downloaded executable to open the setup wizard. The PowerShell launcher checks the executable against the SHA-256 digest from the <a href="${hMailRelease}">official release</a>. Use hMailServer Administrator to create domains and accounts and configure TLS listeners. Older 5.6.x releases are archived.</p></section>
      <section class="card"><h2>Stalwart with Docker</h2>
      <p>Choose the launcher for your Docker host. It starts the official Stalwart image using Docker Compose and creates persistent volumes for configuration and messages. It requires Docker with Linux containers and the Compose v2 plugin.</p>
      <p><a class="button" href="${base}/download/Install-Stalwart.cmd">Download Windows launcher</a> <a class="button" href="${base}/download/Install-Stalwart.sh">Download shell launcher</a></p>
      <p>Double-click the Windows launcher on the Docker host, or run <code>sh Install-Stalwart.sh</code> on Linux or macOS. Stalwart publishes SMTP on 25, TLS submission on 465 and IMAPS on 993. The setup wizard uses loopback port 8081. The HTTPS admin service uses loopback 8443.</p>
      <p>On the Docker host, open <code>http://127.0.0.1:8081/admin</code> and use the temporary administrator password from <code>docker logs kinode-mail-stalwart</code>. Complete the wizard, then run <code>docker restart kinode-mail-stalwart</code>. Follow the <a href="${stalwartGuide}">Stalwart guide</a> to publish DNS, configure TLS and create a mailbox. Forward your public HTTPS mail hostname to the local HTTPS listener on 8443 using the vendor’s reverse proxy settings. Use a DNS challenge or install a trusted certificate for IMAP and SMTP.</p><p>In Kinode Mail, set IMAP to the mail certificate hostname on 993 and SMTP to the same hostname on 465. Choose implicit TLS for both.</p></section>
      <p><a href="/admin">Back to webmail administration</a></p>`);
  });
}
