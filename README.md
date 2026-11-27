# Kinode Mail

Self-hosted webmail for an existing IMAP and SMTP service. It includes an inbox that updates automatically, a themed message reader, attachments, signatures, multiple mailbox sessions, and sign-in with a passkey or hardware security key.

![A fictional team's inbox with a message open in the dark reading pane](docs/screenshots/inbox.png)

The screenshots use a local demo installation with fictional accounts and messages.

## Install

Install Node.js 22.19 or later with npm. On Windows, Linux, or macOS, clone this repository and run the installer from the checkout.

```sh
git clone https://github.com/KinodeLLC/kinode-mail.git
cd kinode-mail
node install.mjs
```

The installer asks where to place the application. Choose a new or empty directory that your service account can read and write. To specify it directly, use `node install.mjs --dir "/path/to/kinode-mail"`. The installer copies the release files there and installs the locked npm dependencies. You can also run from the checkout with `npm ci --omit=dev --ignore-scripts`.

## First run

In the installed directory, run:

```sh
npm run setup
npm start
```

Setup runs in the local terminal. It asks for the listen address, web port, public origin, mail endpoints, site name, and initial administrator credentials. The password prompt hides your input. The initial configuration can only be created once. There is no default administrator password.

Open the public origin to sign in to a mailbox. Open `/admin` and sign in with the local administrator account to change the endpoints, site name, PNG logo, theme, accent, public source link, bind address, or port. Restart the webmail process after saving. Mailboxes, aliases, passwords, and delivery rules are managed with your mail provider.

![Administration settings for a demo installation using its own mail servers](docs/screenshots/administration.png)

| Setting | Example | Use |
| --- | --- | --- |
| Listen address and port | `127.0.0.1`, `8080` | Binds only the local interface by default |
| Public origin | `https://webmail.example.org` | Exact URL users enter, including a nonstandard port |
| IMAP | `imap.example.org:993`, TLS | Incoming mail and folders |
| SMTP | `smtp.example.org:587`, STARTTLS | Authenticated outbound submission |
| SMTP alternative | `smtp.example.org:465`, TLS | Implicit TLS submission |

Each mailbox signs in with its full email address and mailbox password. The same credentials must work for IMAP and SMTP. Use an app password if your provider requires one. Providers that require OAuth exclusively need a different authentication integration.

## Hosting and persistence

For a remote deployment, put an HTTPS reverse proxy in front of the listener. Forward the original Host header and restrict access to the backend port to the proxy. For local testing, use an origin such as `http://localhost:8080`. TLS certificate verification is enabled for IMAP and SMTP. For an internal certificate authority, configure Node's `NODE_EXTRA_CA_CERTS` with the path to your trusted PEM bundle.

Run webmail as a dedicated operating-system account under your service manager with the installed directory as its working directory and `node server.js` as its command. Sessions live in memory and end when the process restarts. Run one instance per data directory.

State defaults to `data/` in the installed application directory. To store it elsewhere, set `MAIL_DATA_DIR` to an absolute path for both setup and the running process. Restrict filesystem permissions to the service account. Back up the complete data directory, including the generated encryption key. Stop the service before restoring it. Upgrades can be installed to a new directory and started with the existing `MAIL_DATA_DIR`.

## Mail behavior

![A draft message in the demo mailbox with recipients, subject, and formatting controls](docs/screenshots/compose.png)

- The active mailbox list checks for new mail every 15 seconds while visible and when the tab regains focus. It preserves the open message and selection.
- Message backgrounds follow the reading pane. External HTTPS images load by default. Opening a message can contact its sender's image host. The message's **Hide images** control disables those requests for that view.
- Incoming spam classification belongs to the delivery service. Enable that provider’s spam filtering and delivery to its Junk folder. Webmail recognizes IMAP SPECIAL-USE folders, including `\Junk`, and exposes a Junk action for manual filing. Standard folder names are used when a provider supplies no roles.
- To register a passkey or hardware key, sign in with the mailbox password, open **Settings**, and register the device at the configured public origin. To use it again, enter the mailbox address and choose **Use a passkey or security key**. The server stores the credential’s public key and an encrypted mailbox password so it can open IMAP and SMTP connections. After changing the mailbox password, log in with the new password. Changing mail servers requires mailbox password sign-in again.

## Development and license

Run `npm ci --ignore-scripts` and `npm test`. To work on the interface, edit `public/` and the templates in `server.js`.

Kinode Mail is distributed under the [GNU Affero General Public License version 3](LICENSE). Dependency licenses are included with the installed npm packages. The **Source code** link points to the project repository. When serving a modified version, configure it to point to the corresponding source offered to your users.
