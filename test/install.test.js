import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const installer = fileURLToPath(new URL('../install.mjs', import.meta.url));

async function fixture() {
  const root = await mkdtemp(path.join(process.platform === 'win32' ? homedir() : tmpdir(), '.kinode-install-test-'));
  const source = path.join(root, 'source');
  const target = path.join(root, 'target');
  await mkdir(source);
  await copyFile(installer, path.join(source, 'install.mjs'));
  await writeFile(path.join(source, 'package.json'), JSON.stringify({ name: 'install-fixture', version: '1.0.0', private: true }));
  await writeFile(path.join(source, 'package-lock.json'), JSON.stringify({ name: 'install-fixture', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'install-fixture', version: '1.0.0' } } }));
  const fakeNpm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  await writeFile(path.join(source, fakeNpm), process.platform === 'win32'
    ? '@echo off\r\necho launched>canary.txt\r\nexit /b 17\r\n'
    : '#!/bin/sh\necho launched > canary.txt\nexit 17\n');
  if (process.platform !== 'win32') await chmod(path.join(source, fakeNpm), 0o755);
  await writeFile(path.join(source, 'install-files.json'), JSON.stringify(['package.json', 'package-lock.json', fakeNpm]));
  return { root, source, target };
}

function windowsTool(name, args, extraEnv = {}) {
  const systemRoot = process.env.SystemRoot || process.env.WINDIR;
  return spawnSync(path.join(systemRoot, 'System32', name), args, {
    encoding: 'utf8', shell: false, env: { ...process.env, ...extraEnv },
  });
}

function run(source, target) {
  return spawnSync(process.execPath, [path.join(source, 'install.mjs'), '--dir', target], {
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, PATH: `${target}${path.delimiter}${process.env.PATH || ''}` },
  });
}

test('installer runs the trusted npm CLI despite a target-local npm command', async () => {
  const { root, source, target } = await fixture();
  try {
    const result = run(source, target);
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    await assert.rejects(readFile(path.join(target, 'canary.txt')), { code: 'ENOENT' });
    assert.equal(JSON.parse(await readFile(path.join(target, 'package-lock.json'), 'utf8')).name, 'install-fixture');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('installer rejects an existing empty destination before copying files', async () => {
  const { root, source, target } = await fixture();
  try {
    await mkdir(target);
    const result = run(source, target);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /directory that does not exist yet/);
    await assert.rejects(readFile(path.join(target, 'package.json')), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Windows installer rejects a parent writable by other local users', { skip: process.platform !== 'win32' }, async () => {
  const { root, source } = await fixture();
  try {
    const shared = path.join(root, 'shared');
    const target = path.join(shared, 'target');
    await mkdir(shared);
    const grant = windowsTool('icacls.exe', [shared, '/grant', '*S-1-5-32-545:(OI)(CI)M']);
    assert.equal(grant.status, 0, grant.stderr || grant.error?.message);
    const result = run(source, target);
    assert.equal(result.status, 1, result.stderr || result.error?.message);
    assert.match(result.stderr, /Unsafe Windows installation directory/);
    await assert.rejects(stat(target), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Windows installer protects the new target ACL before copying', { skip: process.platform !== 'win32' }, async () => {
  const { root, source, target } = await fixture();
  try {
    const result = run(source, target);
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    const data = path.join(target, 'data');
    await mkdir(data);
    await writeFile(path.join(data, 'config.json'), '{}', { mode: 0o600 });
    const script = `$acl = [IO.Directory]::GetAccessControl($env:KINODE_TEST_TARGET)
$rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { @{ sid = $_.IdentityReference.Value; rights = [int64]$_.FileSystemRights } })
$configAcl = [IO.File]::GetAccessControl([IO.Path]::Combine($env:KINODE_TEST_TARGET, 'data', 'config.json'))
$configRules = @($configAcl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.IdentityReference.Value })
@{ protected = $acl.AreAccessRulesProtected; current = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value; rules = $rules; configSids = $configRules } | ConvertTo-Json -Compress -Depth 4`;
    const acl = windowsTool('WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { KINODE_TEST_TARGET: target });
    assert.equal(acl.status, 0, acl.stderr || acl.error?.message);
    const inspected = JSON.parse(acl.stdout);
    assert.equal(inspected.protected, true);
    const trusted = new Set([inspected.current, 'S-1-5-18', 'S-1-5-32-544']);
    assert.deepEqual(new Set(inspected.rules.map(rule => rule.sid)), trusted);
    assert.deepEqual(new Set(inspected.configSids), trusted);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
