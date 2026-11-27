import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { defaults, settings } from '../config.js';
import { loginDesigns } from '../login-designs.js';
import { networkSections } from '../network-guide.js';
import { themes } from '../themes.js';

const config = { ...defaults, imapHost: 'imap.example.test', smtpHost: 'smtp.example.test' };

test('each color theme works with every login layout and can keep a custom accent', () => {
  assert.equal(new Set(themes.map(theme => theme.id)).size, 10);
  assert.equal(new Set(loginDesigns.map(design => design.id)).size, 10);
  for (const theme of themes) {
    for (const design of loginDesigns) {
      const value = settings({ ...config, theme: theme.id, loginDesign: design.id });
      assert.equal(value.accent, theme.accent);
      assert.equal(value.loginDesign, design.id);
    }
    const customized = settings({ ...config, theme: theme.id, accentMode: 'custom', accent: '#2222aa' });
    assert.equal(customized.accent, '#2222aa');
  }
  const old = { ...config, theme: 'midnight', accent: '#ff7a00' };
  delete old.accentMode;
  delete old.loginDesign;
  assert.equal(settings(old).accent, '#ff7a00');
  assert.equal(settings(old).loginDesign, 'studio');
  assert.throws(() => settings({ ...config, loginDesign: 'unknown' }));
  assert.throws(() => settings({ ...config, theme: 'unknown' }));
});

test('every appearance card ships its actual preview through the installer', async () => {
  const manifest = JSON.parse(await readFile(new URL('../install-files.json', import.meta.url)));
  for (const [group, options] of [['logins', loginDesigns], ['themes', themes]]) {
    for (const option of options) {
      const file = 'public/previews/' + group + '/' + option.id + '.webp';
      const bytes = await readFile(new URL('../' + file, import.meta.url));
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
      assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
      assert.ok(manifest.includes(file), file + ' must be installed');
    }
  }
});

test('the router guide uses the actual public, backend and provider ports', () => {
  const sections = networkSections({ ...config, port: 8181, origin: 'https://webmail.example.test:8443', imapPort: 1993, smtpPort: 1465 });
  const text = sections.flatMap(section => section.items).join(' ');
  for (const piece of ['webmail.example.test','8443','8181','imap.example.test on 1993','smtp.example.test on 1465','MX','DKIM','_dmarc','PTR']) {
    assert.ok(text.includes(piece), piece);
  }
});
