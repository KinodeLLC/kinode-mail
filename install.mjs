import { cp, mkdir, readFile, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPosixParents, capturePosixTarget, verifyPosixTarget } from './installer-path.mjs';

const source = path.dirname(fileURLToPath(import.meta.url));
const arg = process.argv.slice(2);
const windowsAclScript = String.raw`
$ErrorActionPreference = 'Stop'
try {
  $target = $env:KINODE_INSTALL_TARGET
  $current = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $system = New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
  $admins = New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')
  if ($env:KINODE_INSTALL_PHASE -eq 'check') {
    $parent = New-Object IO.DirectoryInfo([IO.Path]::GetDirectoryName($target))
    if (-not $parent.Exists) { throw 'The parent directory must already exist on Windows.' }
    $trusted = @($current.Value, $system.Value, $admins.Value, 'S-1-3-0', 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
    $first = $true
    for ($directory = $parent; $null -ne $directory; $directory = $directory.Parent) {
      if (($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'The destination parent contains a reparse point.' }
      $acl = $directory.GetAccessControl()
      $owner = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
      if ($trusted -notcontains $owner) { throw 'The destination parent has an untrusted owner.' }
      # The direct parent must not be writable by another user. Ancestors must
      # not let another user delete or change permissions on the path below.
      $danger = if ($first) { 0xD0156L } else { 0xD0040L }
      foreach ($rule in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
        if ($rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow) { continue }
        if ($trusted -contains $rule.IdentityReference.Value) { continue }
        if (-not $first -and ($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) -ne 0) { continue }
        if (([int64]$rule.FileSystemRights -band $danger) -ne 0) { throw 'The destination parent allows another user to change it.' }
      }
      $first = $false
    }
  } elseif ($env:KINODE_INSTALL_PHASE -eq 'protect') {
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    $acl.SetOwner($current)
    $inherit = [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
    $propagate = [Security.AccessControl.PropagationFlags]::None
    foreach ($sid in @($current, $system, $admins)) {
      $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', $inherit, $propagate, 'Allow')))
    }
    [IO.Directory]::SetAccessControl($target, $acl)
    if (-not [IO.Directory]::GetAccessControl($target).AreAccessRulesProtected) { throw 'Could not protect the destination permissions.' }
  } else { throw 'Invalid installer ACL phase.' }
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}`;

function windowsAcl(phase, target) {
  const systemRoot = process.env.SystemRoot || process.env.WINDIR;
  if (!systemRoot || !path.isAbsolute(systemRoot)) throw new Error('Cannot locate the Windows system directory.');
  const powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', windowsAclScript], {
    encoding: 'utf8', shell: false, windowsHide: true,
    env: { ...process.env, KINODE_INSTALL_PHASE: phase, KINODE_INSTALL_TARGET: target },
  });
  if (result.error || result.status !== 0) throw new Error('Unsafe Windows installation directory: ' + (result.stderr?.trim() || result.error?.message || 'ACL check failed.'));
}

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
  if (process.platform === 'win32') windowsAcl('check', target);
  else await checkPosixParents(target);
  try { await mkdir(target, { mode: 0o700 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Choose a directory that does not exist yet.');
    throw error;
  }
  if (process.platform === 'win32') windowsAcl('protect', target);
  const posixTarget = process.platform === 'win32' ? null : await capturePosixTarget(target);
  const manifest = JSON.parse(await readFile(path.join(source, 'install-files.json'), 'utf8'));
  for (const file of manifest) {
    if (posixTarget) await verifyPosixTarget(target, posixTarget);
    await mkdir(path.dirname(path.join(target, file)), { recursive: true });
    if (posixTarget) await verifyPosixTarget(target, posixTarget);
    await cp(path.join(source, file), path.join(target, file), { force: false, errorOnExist: true });
  }
  // Run npm's CLI with this Node executable. Never search cwd or PATH for npm.cmd.
  const nodeDir = path.dirname(process.execPath);
  const npmLocations = process.platform === 'win32'
    ? ['node_modules/npm/bin/npm-cli.js']
    : ['../lib/node_modules/npm/bin/npm-cli.js', '../share/nodejs/npm/bin/npm-cli.js', 'node_modules/npm/bin/npm-cli.js'];
  let npmCli;
  for (const location of npmLocations) {
    const candidate = path.resolve(nodeDir, location);
    try {
      if ((await stat(candidate)).isFile()) { npmCli = candidate; break; }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  if (!npmCli) throw new Error('Cannot find npm beside Node.js. Install Node.js with npm, then retry.');
  if (posixTarget) await verifyPosixTarget(target, posixTarget);
  const result = spawnSync(process.execPath, [npmCli, 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: target, stdio: 'inherit', shell: false });
  if (result.error || result.status !== 0) throw new Error('Dependency installation failed. In the destination directory, retry npm ci --omit=dev --ignore-scripts.');
  if (posixTarget) await verifyPosixTarget(target, posixTarget);
  console.log('Installed in ' + target + '\nOpen that directory, run npm run setup, then npm start.');
  console.log('If you need a mail server, see the local installers directory. Router ports and DNS records are listed in README.md and in Admin → Router and DNS.');
}
install().catch(error => { console.error(error.message); process.exitCode = 1; });
