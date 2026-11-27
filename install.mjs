import { cp, mkdir, readdir, readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const source = path.dirname(fileURLToPath(import.meta.url));
const arg = process.argv.slice(2);
async function install() {
  if (arg.length && (arg.length !== 2 || arg[0] !== '--dir' || !arg[1])) throw new Error('Usage: node install.mjs [--dir DIRECTORY]');
  let chosen = arg[1];
  if (!chosen) {
    if (!process.stdin.isTTY) throw new Error('Specify the installation directory with --dir.');
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const suggested = path.join(homedir(), 'kinode-mail');
    try { chosen = await prompt.question('Installation directory [' + suggested + ']: ') || suggested; }
    finally { prompt.close(); }
  }
  const target = path.resolve(chosen);
  await mkdir(target, { recursive: true, mode: 0o700 });
  if ((await readdir(target)).length) throw new Error('Choose a new or empty directory to protect existing files.');
  const manifest = JSON.parse(await readFile(path.join(source, 'install-files.json'), 'utf8'));
  for (const file of manifest) {
    await mkdir(path.dirname(path.join(target, file)), { recursive: true });
    await cp(path.join(source, file), path.join(target, file), { force: false, errorOnExist: true });
  }
  // Only fixed arguments are passed to the shell, and the chosen path stays in cwd.
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npm, ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: target, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.error || result.status !== 0) throw new Error('Dependency installation failed. In the destination directory, retry npm ci --omit=dev --ignore-scripts.');
  console.log('Installed in ' + target + '\nOpen that directory, run npm run setup, then npm start.');
  console.log('If you need a mail server, see the local installers directory. Router ports and DNS records are listed in README.md and in Admin → Router and DNS.');
}
install().catch(error => { console.error(error.message); process.exitCode = 1; });
