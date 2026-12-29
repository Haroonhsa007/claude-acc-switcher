// Dependency-free lint checks. Run with `npm run lint`.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const TEXT = /\.(js|mjs|json|md|txt|yml|yaml)$/;
// Licence texts are kept exactly as their authors published them.
const VERBATIM = /(^|\/)[^/]*(LICENSE|NOTICE)[^/]*$/;

const git = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
if (git.status !== 0) throw new Error('git ls-files failed; run lint inside the git repository.');
const files = [...new Set(git.stdout.split('\0'))]
  .filter((name) => TEXT.test(name) && !VERBATIM.test(name) && fs.existsSync(path.join(root, name)))
  .sort();
if (!files.length) throw new Error('No files to check.');

const LINE_RULES = [
  [/\t/, 'tab character'],
  [/[^\S\t]+$/, 'trailing whitespace'],
  [/^(<{7}|\|{7}|>{7})( |$)|^={7}$/, 'merge conflict marker'],
  [/\/(Users|home)\/[\w.-]+\/|\b[A-Za-z]:[\\/]+Users[\\/]+[\w.-]+/, 'absolute home path'],
];

const problems = [];
for (const name of files) {
  const file = path.join(root, name);
  const text = fs.readFileSync(file, 'utf8');
  // Git may check files out with CRLF on Windows, so either line ending is accepted.
  text.split(/\r?\n/).forEach((line, i) => {
    for (const [pattern, message] of LINE_RULES) {
      if (pattern.test(line)) problems.push(`${name}:${i + 1}: ${message}`);
    }
  });
  if (text && !text.endsWith('\n')) problems.push(`${name}: missing final newline`);
  if (name.endsWith('.json')) {
    try { JSON.parse(text); } catch { problems.push(`${name}: invalid JSON`); }
  }
  if (/\.m?js$/.test(name)) {
    const check = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (check.status !== 0) {
      const reason = /^\w*Error: .*$/m.exec(check.stderr)?.[0] ?? 'node --check failed';
      problems.push(`${name}: ${reason}`);
    }
  }
}

for (const problem of problems) console.error(problem);
console.log(`Checked ${files.length} files: ${problems.length} problem${problems.length === 1 ? '' : 's'}.`);
if (problems.length) process.exitCode = 1;
