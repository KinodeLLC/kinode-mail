import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { asciiJson } from './mailbox-options.js';

const script = fileURLToPath(new URL('./mailbox-hmail.ps1', import.meta.url));

export function mailboxHmail(action, mailbox, values = {}) {
  if (process.platform !== 'win32') return Promise.reject(new Error('Bundled hMailServer mailbox settings require Windows.'));
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => { child.kill(); finish(new Error('hMailServer did not respond in time.')); }, 20000);
    child.stdout.on('data', chunk => { stdout += chunk; if (stdout.length > 1000000) child.kill(); });
    child.stderr.on('data', chunk => { stderr += chunk; if (stderr.length > 100000) child.kill(); });
    child.on('error', error => finish(error));
    child.on('close', () => {
      try {
        const result = JSON.parse(stdout.trim());
        if (result.ok) finish(null, result.data);
        else finish(new Error(result.error || 'hMailServer rejected the request.'));
      } catch { finish(new Error(stderr.trim().slice(0, 250) || 'hMailServer did not respond.')); }
    });
    child.stdin.on('error', error => finish(error));
    child.stdin.end(asciiJson({ ...values, action, login: mailbox.address, password: mailbox.password }));
  });
}
