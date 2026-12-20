// Mail helper: lets AI Inbox use the AI plan you are signed in to on this
// computer. It asks your mail server for work, runs the AI app you picked, and
// sends back the answer. Your AI sign-in never leaves this computer.
//
// The connect file from Settings, AI Inbox sets it up on Windows. Anywhere else:
//   node mail-helper.mjs https://your-mail-site YOUR-CODE
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

const here = import.meta.dirname, saved = path.join(here, 'connect.json'), installing = process.argv[2] === '--install', installed = process.argv.length < 3 || installing;
const readSaved = () => { try { return JSON.parse(readFileSync(saved, 'utf8')); } catch { return {}; } };
const [site, code] = installed ? [readSaved().site, readSaved().code] : process.argv.slice(2);
let origin;
try {
  const target = new URL(site);
  if (target.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(target.hostname)) throw new Error();
  origin = target.origin;
} catch { origin = ''; }
if (!origin || !/^[0-9a-f]{64}\.[\w-]{43}$/.test(code || '')) {
  console.error('Connect this computer again from Settings, AI Inbox in your webmail.');
  process.exit(1);
}

const windows = process.platform === 'win32';
const runKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', runName = 'KinodeMailHelper';
const quiet = (command, args) => new Promise(resolve => spawn(command, args, { windowsHide: true, stdio: 'ignore' }).on('error', () => resolve(1)).on('close', resolve));
if (installing) {
  const script = path.join(here, 'mail-helper.mjs');
  const starts = await quiet('reg', ['add', runKey, '/v', runName, '/t', 'REG_SZ', '/d', `conhost.exe --headless "${process.execPath}" "${script}"`, '/f']);
  spawn(process.execPath, [script], { cwd: here, detached: true, windowsHide: true, stdio: 'ignore' }).unref();
  console.log(starts === 0 ? 'Connected. AI Inbox will also connect by itself each time you sign in to Windows.' : 'Connected for now. Windows did not allow it to start by itself, so open this file again after a restart.');
  process.exit(0);
}
// One helper per code. A second copy leaves the first one to it.
if (windows) {
  const lock = createServer();
  await new Promise(resolve => { lock.once('error', () => { console.log('The helper is already running on this computer.'); process.exit(0); }); lock.listen('\\\\.\\pipe\\kinode-mail-helper-' + createHash('sha256').update(code).digest('hex').slice(0, 24), resolve); });
  lock.unref();
}
function note(text) {
  console.log(text);
  if (installed) try { writeFileSync(path.join(here, 'last-message.txt'), `${new Date().toLocaleString()}  ${text}\n`); } catch { /* Only a convenience. */ }
}
// Arguments are fixed words or a checked model name, and the mail itself goes
// in through standard input, so nothing from an email reaches the command line.
function run(command, args, input, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, shell: windows, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', errors = '';
    const timer = setTimeout(() => { if (windows) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); else child.kill(); }, 280000);
    child.stdout.on('data', chunk => { if (output.length < 1000000) output += chunk; });
    child.stderr.on('data', chunk => { if (errors.length < 100000) errors += chunk; });
    child.on('error', error => { clearTimeout(timer); reject(error.code === 'ENOENT' ? new Error(`${command} is not installed on this computer.`) : error); });
    child.on('close', status => {
      clearTimeout(timer);
      if (status === 0) return resolve(output.trim());
      const missing = /not recognized|not found/i.test(errors) && errors.length < 400;
      reject(new Error(missing ? `${command} is not installed on this computer.` : `${command} stopped: ${(errors || output).trim().slice(-160)}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
async function local(base, job) {
  const response = await fetch(base + '/chat/completions', {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(280000),
    body: JSON.stringify({ model: job.model, messages: [{ role: 'system', content: job.system }, { role: 'user', content: job.prompt }] })
  }).catch(() => { throw new Error('The AI app on this computer is not running.'); });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error?.message || `The AI app answered with error ${response.status}.`);
  return body.choices?.[0]?.message?.content || '';
}
async function answer(job) {
  if (job.model && !/^[A-Za-z0-9][\w./:@-]{0,119}$/.test(job.model)) throw new Error('That model name cannot be used.');
  const prompt = `${job.system}\n\n${job.prompt}`;
  const model = flag => job.model ? [flag, job.model] : [];
  if (job.provider === 'ollama') return local('http://127.0.0.1:11434/v1', job);
  if (job.provider === 'lmstudio') return local('http://127.0.0.1:1234/v1', job);
  // Each app runs in an empty folder with its tools off.
  const folder = await mkdtemp(path.join(tmpdir(), 'mail-helper-'));
  try {
    if (job.provider === 'claude') return await run('claude', ['-p', '--tools', windows ? '""' : '', '--strict-mcp-config', '--no-session-persistence', '--output-format', 'text', ...model('--model')], prompt, folder);
    if (job.provider === 'codex') {
      await run('codex', ['exec', '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral', '--color', 'never', '-o', 'answer.txt', ...model('--model'), '-'], prompt, folder);
      return (await readFile(path.join(folder, 'answer.txt'), 'utf8')).trim();
    }
    if (job.provider === 'gemini') return await run('gemini', ['--approval-mode', 'plan', '--skip-trust', '-p', windows ? '"Answer the request above."' : 'Answer the request above.', ...model('-m')], prompt, folder);
    throw new Error('This helper does not know that AI app. Download it again from Settings.');
  } finally { await rm(folder, { recursive: true, force: true }).catch(() => {}); }
}

async function post(route, body) {
  return fetch(origin + route, { method: 'POST', headers: { authorization: `Bearer ${code}`, 'content-type': 'application/json' }, body: JSON.stringify(body || {}), redirect: 'error', signal: AbortSignal.timeout(60000) });
}
note(installed ? `Connected to ${origin}.` : `Connected to ${origin}. Leave this window open while you use AI Inbox. Press Ctrl+C to stop.`);
for (;;) {
  try {
    const response = await post('/mail-helper/next');
    if (response.status === 401) {
      note('This computer was disconnected. Connect it again from Settings, AI Inbox.');
      // Stop starting with Windows, unless a newer connection took over.
      if (installed && readSaved().code === code) {
        if (windows) await quiet('reg', ['delete', runKey, '/v', runName, '/f']);
        await rm(saved, { force: true }).catch(() => {});
      }
      process.exit(1);
    }
    if (response.status === 204) continue;
    if (!response.ok) throw new Error('busy');
    const job = await response.json();
    note(`${new Date().toLocaleTimeString()}  Reading your inbox with ${job.provider}...`);
    let result;
    try { result = { id: job.id, text: await answer(job) }; } catch (error) { result = { id: job.id, error: error.message }; }
    note(result.error ? `  ${result.error}` : '  Done.');
    await post('/mail-helper/result', result);
  } catch { await new Promise(resolve => setTimeout(resolve, 5000)); }
}
