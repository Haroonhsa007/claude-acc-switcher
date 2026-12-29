// Packs the project, installs the tarball offline in a temporary folder and runs both commands
// with a temporary home. Never publishes, and never sees a real login. Run with
// `npm run test:package`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = path.join(root, 'test', 'fixtures', 'chatgpt-export-derived.json');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run with npm run test:package.');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'context-package-'));
const home = path.join(temp, 'home');
fs.mkdirSync(home);
// Drop inherited Claude settings and logins, then point every home-like location at `temp`.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|ANTHROPIC)/i.test(key))),
  HOME: home,
  USERPROFILE: home,
  CLAUDE_ACC_DIR: path.join(home, '.claude-acc'),
  CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
  CLAUDE_USER_DATA_DIR: path.join(home, 'desktop'),
  npm_config_cache: path.join(temp, 'npm-cache'),
  // `npm run` passes on the real .npmrc location, which can hold a publish token.
  npm_config_userconfig: path.join(home, '.npmrc'),
};

function run(args, cwd = root, status = 0) {
  const result = spawnSync(process.execPath, [npmCli, ...args], { cwd, encoding: 'utf8', env });
  assert.equal(result.status, status, `npm ${args[0]}: ${result.stderr || result.error || result.stdout}`);
  return result;
}

try {
  // npm 10 and 11 print an array here; npm 12 prints an object keyed by package name.
  const packs = Object.values(JSON.parse(run(['pack', '--json', '--pack-destination', temp, '--ignore-scripts']).stdout));
  assert.equal(packs.length, 1);
  const { filename, files } = packs[0];
  const packed = files.map((f) => f.path);
  for (const name of ['bin/claude-acc.js', 'bin/context-bridge.js', 'lib/accounts.js', 'lib/context-bridge.js', 'docs/context-bridge.md', 'package.json', 'README.md', 'LICENSE']) {
    assert.ok(packed.includes(name), `${name} is missing from the tarball`);
  }
  // An allowlist, so tests, fixtures, videos, workflows, the lockfile and local tracking files
  // all fail here, as does anything new that was not meant to be published.
  const allowed = /^((bin|lib)\/[\w-]+\.js|docs\/context-bridge\.md|package\.json|README\.md|LICENSE)$/;
  assert.deepEqual(packed.filter((name) => !allowed.test(name)), [], 'unexpected files in the tarball');
  if (process.platform !== 'win32') {
    for (const f of files.filter((file) => file.path.startsWith('bin/'))) {
      assert.equal(f.mode & 0o111, 0o111, `${f.path} is not executable`);
    }
  }

  const install = path.join(temp, 'install');
  fs.mkdirSync(install);
  fs.writeFileSync(path.join(install, 'package.json'), JSON.stringify({ name: 'isolated-smoke', version: '0.0.0', private: true }));
  run(['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--no-save', path.join(temp, filename)], install);
  const exec = (args, status) => run(['exec', '--offline', '--', ...args], install, status);

  assert.match(exec(['claude-acc', '--help']).stdout, /Switch between your Claude Code accounts/);
  assert.match(exec(['claude-acc', 'list']).stdout, /No saved accounts yet/);

  assert.match(exec(['context-bridge', '--help']).stdout, /Portable context/);
  const shown = exec(['context-bridge', '--version']).stdout.trim();
  assert.ok(shown.split(/\s+/).includes(version), `--version printed "${shown}", expected ${version}`);
  assert.match(exec(['context-bridge', 'list', '--export', fixture]).stdout, /fixture-canonical-id/);

  const out = path.join(install, 'handoff.md');
  const pack = ['context-bridge', 'pack', '--export', fixture, '--conversation', 'fixture-canonical-id'];
  const before = fs.readdirSync(install).sort();
  exec([...pack, '--dry-run']);
  exec([...pack, '--dry-run', '--out', out]);
  assert.deepEqual(fs.readdirSync(install).sort(), before, '--dry-run wrote a file');

  const created = exec([...pack, '--out', out]).stdout;
  assert.match(created, /Created a new context pack/);
  assert.ok(created.includes(`Output: ${out}`), 'the output path was not reported');
  assert.deepEqual(fs.readdirSync(install).sort(), [...before, 'handoff.md'].sort(), 'a temporary file was left behind');
  const content = fs.readFileSync(out, 'utf8');
  assert.match(content, /fixture-user-4/);

  // A different selection, so an overwrite could not go unnoticed.
  const note = path.join(install, 'note.md');
  fs.writeFileSync(note, 'A different note.\n');
  exec(['context-bridge', 'pack', '--note', note, '--out', out], 1);
  assert.equal(fs.readFileSync(out, 'utf8'), content, 'an existing output was changed');

  console.log(`Package smoke test passed on ${process.platform} with Node ${process.version}: ${packed.length} files packed, installed offline, both commands run.`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
