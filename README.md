# Kinode Mail

Self-hosted webmail for an existing IMAP and SMTP service. It includes an inbox that updates automatically, a themed message reader, attachments, signatures, multiple mailbox sessions, and sign-in with a passkey or hardware security key.

## Screenshots

These screenshots use a local demo installation with fictional accounts and messages.

| Inbox | Composer | Administration |
| --- | --- | --- |
| ![Inbox with a message open](docs/screenshots/inbox.png) | ![Draft with recipients and formatting controls](docs/screenshots/compose.png) | ![Mail server settings](docs/screenshots/administration.png) |

## Install

Install Node.js 22.19 or later with npm. On Windows, Linux, or macOS, clone this repository and run the installer from the checkout.

```sh
git clone https://github.com/KinodeLLC/kinode-mail.git
cd kinode-mail
node install.mjs
```

The installer asks where to place the application. Choose a directory that does not exist yet under an existing parent directory other users cannot replace. It rejects unsafe or symlinked parents and checks that the new directory stays in place while installing. On Windows, it grants access to the installing user, Administrators, and SYSTEM on the new directory. If a different account runs Kinode Mail, grant that account access to the application and use a separate private writable `MAIL_DATA_DIR`. To specify the destination directly, use `node install.mjs --dir "/path/to/kinode-mail"`. The installer copies the release files there and installs the locked npm dependencies. You can also run from the checkout with `npm ci --omit=dev --ignore-scripts`.

## First run

In the installed directory, run:

```sh
npm run setup
npm start
```

Setup runs in the local terminal. It asks for the listen address, web port, public origin, mail endpoints, site name, and initial administrator credentials. The password prompt hides your input. The initial configuration can only be created once. There is no default administrator password.

Open the public origin to sign in to a mailbox. Open `/admin` to manage the installation. **Connection settings** controls the mail endpoints, web address, and port. Restart webmail after changing those settings. **Appearance** lets you choose any of 10 mail colors and 10 login layouts, upload a PNG logo, and set your accent or source link. Appearance settings take effect on the next page load. [View the theme and login gallery](docs/appearance.md).

| Setting | Example | Use |
| --- | --- | --- |
| Listen address and port | `127.0.0.1`, `8080` | Binds only the local interface by default |
| Public origin | `https://webmail.example.org` | Exact URL users enter, including a nonstandard port |
| IMAP | `imap.example.org:993`, TLS | Incoming mail and folders |
| SMTP | `smtp.example.org:587`, STARTTLS | Authenticated outbound submission |
| SMTP alternative | `smtp.example.org:465`, TLS | Implicit TLS submission |

Each mailbox signs in with its full email address and mailbox password. The same credentials must work for IMAP and SMTP. Use an app password if your provider requires one. Providers that require OAuth exclusively need a different authentication integration.

### Bundled with hMailServer

The Kinode hMailServer fork can ship Kinode Mail in the same installer. Its service starts `bundled-start.js` with `KINODE_MAIL_BUNDLED_HMAIL=1` and a restricted, writable `MAIL_DATA_DIR`. On a fresh installation, it listens only on `127.0.0.1:8080` and opens `/setup` in the local browser. `KINODE_MAIL_SETUP_PORT` can change that setup port. Setup verifies the native hMailServer **Administrator** password and lets you add an initial domain and mailbox, or leave those blank to use existing ones. It also sets the webmail port, origin, and local IMAP/SMTP endpoints. The service then starts normal webmail in the same process.

The native Administrator account is the only web administration identity in bundled mode. Its password stays in the active server session for admin actions and is never saved to Kinode Mail's config or a browser cookie. Open **Administration → Domains and mailboxes** to add domains and mailboxes, change mailbox passwords, or remove mailboxes. Removing a mailbox deletes its stored messages. Standalone Kinode Mail continues to use its own terminal setup and web administrator account.

## Install a mail server

Administrators can open **Mail server installation** from `/admin` and download a launcher for the machine that will host their mailboxes. The same scripts ship in the `installers/` directory. A separate mail host lets Kinode Mail share an existing HTTPS port through a reverse proxy.

| Server | Local launch | Requirements |
| --- | --- | --- |
| hMailServer | Double-click the official Windows executable, or run `Install-hMailServer.ps1` in PowerShell. The PowerShell launcher verifies the download and opens the vendor setup wizard. | 64-bit Windows and permission to install a Windows service. The launcher pins [5.7.2 build 3164](https://github.com/hmailserver/hmailserver/releases/tag/hMailServer-5.7.2-b3164). The 5.6 series is archived. |
| Stalwart | Double-click `Install-Stalwart.cmd` on Windows or run `sh Install-Stalwart.sh` on Linux or macOS. | Docker Engine with the Compose v2 plugin, Linux containers and free ports 25, 465, 993 and loopback ports 8081 and 8443. |

The Stalwart launchers use the same digest-pinned multi-platform image and persistent Docker volumes. They stop if an existing container or data volume uses the installation’s name. After setup, configure your public HTTPS reverse proxy for the mail hostname to reach the local HTTPS listener on 8443 using the [Stalwart reverse proxy settings](https://stalw.art/docs/install/platform/docker/#reverse-proxy). Use DNS-based certificate issuance or supply a trusted certificate for IMAP and SMTP. Open `http://127.0.0.1:8081/admin` on the Docker host and retrieve the bootstrap password locally with `docker logs kinode-mail-stalwart`. Complete the wizard, restart with `docker restart kinode-mail-stalwart` and follow the [official guide](https://stalw.art/docs/install/platform/docker/) to configure DNS, certificates and mailbox accounts. For public mail delivery, verify the mail host’s inbound and outbound TCP port 25, DNS records and reverse DNS.

Once the mail server is ready, enter its certificate hostname and TLS listeners in Kinode Mail administration. Stalwart’s defaults for webmail are IMAP 993 and SMTP 465 with implicit TLS. Each PowerShell launcher accepts `-DryRun`; the Windows and shell launchers accept `--dry-run` to print its intended installation without starting services.

## Hosting and persistence

### Router ports and DNS

Open **Admin → Router and DNS** for instructions using your configured hostname and ports.

| How you use Kinode Mail | Router and firewall | DNS |
| --- | --- | --- |
| On one computer or your home LAN | Leave inbound WAN forwarding off. For other LAN devices, use a locally reachable HTTPS proxy. | Localhost needs no DNS. LAN clients can use a local DNS record for the proxy. |
| Public webmail connected to a provider | Forward **TCP 443** to the HTTPS reverse proxy. A standard Caddy install also uses **TCP 80** for redirects and HTTP certificate validation. Keep the app's internal port private. Permit outbound connections to your provider's IMAP and SMTP ports. | Create an **A** record for `webmail` pointing to your public IPv4 address. Add **AAAA** only for working IPv6. Keep your provider's existing mail records. |
| Run the delivery server yourself | Forward **TCP 25** to the mail server for incoming mail. Direct delivery also uses outbound TCP 25. To support external mail clients, expose **993** for IMAPS and **587** for submission with STARTTLS or **465** for implicit TLS. | Add the mail records below using the values from your delivery server. |

For a home router, reserve the proxy or mail server's LAN address. Set the forwarding destination to that address, allow the matching port in the host firewall, and test the public hostname from a cellular connection. A hosted tunnel can provide HTTPS access when your ISP uses carrier-grade NAT. [Caddy HTTPS setup](https://caddyserver.com/docs/automatic-https).

For your **own mail delivery server**, replace the example names and addresses with yours. `@` means the root of your DNS zone.

| Record | DNS name | Value |
| --- | --- | --- |
| A, optionally AAAA | `mail` | Public address of the mail server. Publish AAAA only for working IPv6. |
| MX | `@` | Priority `10`, target `mail.example.org.` |
| TXT for SPF | `@` | One policy covering every sender. For a single IPv4 sender, an example is `v=spf1 ip4:203.0.113.10 -all`. Merge with any existing SPF record. |
| TXT for DKIM | `SELECTOR._domainkey` | Copy the exact selector and public key generated by your signing server. Use a CNAME if your provider specifies one. |
| TXT for DMARC | `_dmarc` | Start with `v=DMARC1; p=none`. Add a reporting address you control and verify alignment before enforcing quarantine or rejection. |
| PTR for reverse DNS | Sending public IP | Ask your IP provider to set this to `mail.example.org`; its forward record should resolve back to that IP. |

IMAP and submission use your provider's configured ports. Changing the webmail port has no effect on mail routing. [Mail submission and access standards](https://www.rfc-editor.org/rfc/rfc8314.html) · [SMTP delivery](https://www.rfc-editor.org/rfc/rfc5321.html) · [Sender DNS requirements](https://support.google.com/a/answer/81126).

For a remote deployment, put an HTTPS reverse proxy in front of the listener. Forward the original Host header and restrict access to the backend port to the proxy. For local testing, use an origin such as `http://localhost:8080`. TLS certificate verification is enabled for IMAP and SMTP. For an internal certificate authority, configure Node's `NODE_EXTRA_CA_CERTS` with the path to your trusted PEM bundle.

Run webmail as a dedicated operating-system account under your service manager with the installed directory as its working directory and `node server.js` as its command. Sessions live in memory and end when the process restarts. Run one instance per data directory.

State defaults to `data/` in the installed application directory. To store it elsewhere, set `MAIL_DATA_DIR` to an absolute path for both setup and the running process. Restrict filesystem permissions to the service account. Back up the complete data directory, including the generated encryption key. Stop the service before restoring it. Upgrades can be installed to a new directory and started with the existing `MAIL_DATA_DIR`.

## Settings

Settings open as a page inside webmail at `/mail/settings?tab=<name>`.

- **General**: messages per page (25, 50, or 75), default reply, external images, desktop notifications, the new mail sound, keyboard shortcuts, and the signature.
- **Display**: contrast, text size, list density, reading pane layout, and message colors.
- **Themes**: 11 background pictures, 14 color themes, or the person's own photo. The **Modern** layout shows one full-width list with categories and message previews, and adds a template editor for text size, spacing, colors, and what each row shows. **Classic** keeps the ribbon and reading pane. Search in Modern covers whole folders and message text, with options for sender, size, date, folder, and attachments.
- **AI Inbox**: a page of suggested to-dos and topics from up to 50 recent Inbox messages. It is off until a person picks a service.
- **Links**: the person's own links, opened from the dots at the top right of the Modern layout.
- **Mail apps**: the IMAP and SMTP settings for other mail apps.
- **Offline**: keeps recent mail in the browser for reading and searching without a connection, and holds messages sent offline in an Outbox until the connection returns. Each person turns it on per browser.
- **Passkeys**: adds and removes passkeys and hardware keys.

With the bundled hMailServer, Settings also has forwarding, automatic replies, filters, blocked senders, and mailbox password changes. `mailbox-hmail.ps1` signs in to hMailServer as the mailbox itself and changes only that mailbox. Turning on forwarding and changing the password ask for the current mailbox password. Other mail servers do not show these options.

Page size, default reply, image, and signature choices save with the mailbox in the data directory. Display, notification, shortcut, and offline choices save in the browser.

### AI Inbox

Each person connects their own AI service in one of two ways:

- **An API key** for OpenAI, Anthropic, Google Gemini, xAI, Mistral, DeepSeek, Groq, OpenRouter, Together AI, Fireworks AI, Cerebras, Cohere, Perplexity, Novita AI, or Chutes. The key is stored encrypted in the data directory.
- **A plan or app on their own computer**: Claude Code, Codex, Gemini CLI, Ollama, or LM Studio. On Windows, **Connect this computer** in Settings downloads a file that installs a small helper and starts it at each sign-in. On Mac or Linux, Settings shows the command to run. The helper, `mail-helper.mjs`, asks the mail server for work using a code made for that mailbox, and runs the app with its tools off. The AI sign-in stays on that computer.

Updating the page sends the senders, subjects, dates, and opening text of recent messages to the chosen service. The summary is saved with the mailbox and is deleted when AI Inbox is turned off.

## Mail behavior

Use the **⋯** menu beside a folder to mark its messages as read, move them to Trash, or empty Trash permanently. [Using folder actions](docs/folder-actions.md)

- The active mailbox list checks for new mail every 15 seconds while visible and when the tab regains focus. It preserves the open message and selection.
- The composer keeps long messages in a scrollable editor. Rich text, recipients, and attachment changes save to Drafts three seconds after the last edit. **Save draft** and **Send** are also available at any time.
- Messages show in their original colors on a white page. Choose **Match the theme** under **Settings → Display** to blend them with the reading pane. External HTTPS images stay blocked when you open a message unless you choose **Always show** in Settings. Use **Show images** for that message if you trust its sender; doing so contacts the image host and may reveal when and where you read it. Embedded images still display.
- Incoming spam classification belongs to the delivery service. Enable that provider’s spam filtering and delivery to its Junk folder. Webmail recognizes IMAP SPECIAL-USE folders, including `\Junk`, and exposes a Junk action for manual filing. Standard folder names are used when a provider supplies no roles.
- To register a passkey or hardware key, sign in with the mailbox password, open **Settings**, and register the device at the configured public origin. To use it again, enter the mailbox address and choose **Use a passkey or security key**. The server stores the credential’s public key and an encrypted mailbox password so it can open IMAP and SMTP connections. After changing the mailbox password, log in with the new password. Changing mail servers requires mailbox password sign-in again.

## Development and license

Run `npm ci --ignore-scripts` and `npm test`. To work on the interface, edit `public/` and the templates in `server.js`.

Kinode Mail is distributed under the [GNU Affero General Public License version 3](LICENSE). Dependency licenses are included with the installed npm packages. The **Source code** link points to the project repository. When serving a modified version, configure it to point to the corresponding source offered to your users.
