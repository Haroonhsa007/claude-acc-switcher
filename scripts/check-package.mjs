// Inspects the finished npm package for signs of tampering.
//
//   npm run scan                                  builds the package and checks it
//   node scripts/check-package.mjs package.tgz    checks a package that is already built
//
// It compares the package with what it is supposed to contain: which files, which parts of Node
// each file may use, no dependencies, nothing that runs on install, no network access and no
// disguised code. A new file or a new capability therefore fails here until someone adds it
// below, where a reviewer will see it. It is a tripwire, not proof that code is safe.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const FILES = ['package.json', 'README.md', 'LICENSE', 'docs/context-bridge.md'];
const CODE = {
  'bin/claude-acc.js': ['node:readline/promises', 'node:util'],
  'bin/context-bridge.js': ['node:fs', 'node:path', 'node:util'],
  'lib/accounts.js': ['node:child_process', 'node:crypto', 'node:fs', 'node:os', 'node:path'],
  'lib/claude.js': ['node:crypto', 'node:fs', 'node:os', 'node:path'],
  'lib/context-bridge.js': ['node:crypto', 'node:fs', 'node:path'],
  'lib/desktop.js': ['node:child_process', 'node:fs', 'node:os', 'node:path', 'node:sqlite', 'node:timers/promises'],
  'lib/files.js': ['node:crypto', 'node:fs', 'node:path', 'node:timers/promises'],
  'lib/keychain.js': ['node:child_process', 'node:os'],
};
const BIN = { 'claude-acc': 'bin/claude-acc.js', 'context-bridge': 'bin/context-bridge.js' };
const RUNS_ON_INSTALL = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare'];
const DEPENDENCIES = ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies'];

const FORBIDDEN = [
  [/\beval\b|\bFunction\s*\(|\bWebAssembly\b|\.constructor\b/, 'runs code built from text'],
  [/\bfetch\b|\bWebSocket\b|\bEventSource\b|\bXMLHttpRequest\b|https?:\/\//, 'may use the network'],
  [/\brequire\s*[(.[]|\bcreateRequire\b|\bgetBuiltinModule\b|\bprocess\s*\.\s*(binding|dlopen)\b/, 'loads modules in a way this check cannot follow'],
  [/\bglobalThis\b|\bprocess\s*\[|\bimport\s*\.\s*meta\s*\[/, 'reaches built-ins indirectly'],
  [/\batob\b|['"`]base64(url)?['"`]|(\\x[0-9a-f]{2}){6}|(\\u[0-9a-f]{4}){6}|[a-z0-9+/]{120}/i, 'contains encoded data'],
  [/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/, 'contains invisible characters'],
];

function walk(root, dir = '') {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const name = path.posix.join(dir, entry.name);
    return entry.isDirectory() ? walk(root, name) : [{ name, regular: entry.isFile() }];
  });
}

function checkCode(name, text, allowed) {
  const problems = [];
  text.split('\n').forEach((line, i) => {
    if (line.length > 400) problems.push(`${name}:${i + 1} is ${line.length} characters long, which can hide code`);
    for (const [pattern, reason] of FORBIDDEN) if (pattern.test(line)) problems.push(`${name}:${i + 1} ${reason}`);
  });
  const modules = [...text.matchAll(/\bfrom\s*(['"])(.*?)\1|\bimport\s*(['"])(.*?)\3/g)].map((m) => m[2] ?? m[4]);
  for (const [, argument] of text.matchAll(/\bimport\s*\(([^)]*)\)/g)) {
    const literal = /^\s*(['"])([^'"]+)\1\s*$/.exec(argument);
    if (literal) modules.push(literal[2]);
    else problems.push(`${name} imports a module chosen while running`);
  }
  for (const module of modules) {
    const local = path.posix.join(path.posix.dirname(name), module);
    if (module.startsWith('.') ? !Object.hasOwn(CODE, local) : !allowed.includes(module)) {
      problems.push(`${name} uses "${module}", which is not on its allowed list`);
    }
  }
  return problems;
}

/** Checks an unpacked package and returns a list of problems, empty when there are none. */
export function inspect(root) {
  const problems = [];
  const expected = new Set([...FILES, ...Object.keys(CODE)]);
  const found = walk(root);
  for (const { name, regular } of found) {
    if (!expected.has(name)) problems.push(`${name} is not supposed to be in the package`);
    else if (!regular) problems.push(`${name} is a link, not a file`);
  }
  const present = new Set(found.filter((f) => f.regular).map((f) => f.name));
  for (const name of expected) if (!present.has(name)) problems.push(`${name} is missing`);

  for (const [name, allowed] of Object.entries(CODE)) {
    if (present.has(name)) problems.push(...checkCode(name, fs.readFileSync(path.join(root, name), 'utf8'), allowed));
  }
  if (present.has('package.json')) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    for (const field of DEPENDENCIES) {
      const value = pkg[field];
      if (value === true || Object.keys(value ?? {}).length) problems.push(`package.json adds ${field}`);
    }
    for (const script of RUNS_ON_INSTALL) {
      if (pkg.scripts?.[script]) problems.push(`package.json runs a "${script}" script during installation`);
    }
    const same = Object.keys(pkg.bin ?? {}).length === Object.keys(BIN).length
      && Object.entries(BIN).every(([command, file]) => path.posix.normalize(pkg.bin?.[command] ?? '') === file);
    if (!same) problems.push('package.json installs different commands than expected');
  }
  return problems;
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${path.basename(command)} failed: ${result.stderr || result.error?.message}`);
  return result.stdout;
}

function main(given) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'package-check-'));
  try {
    let tarball = given && path.resolve(given);
    if (!tarball) {
      if (!process.env.npm_execpath) throw new Error('Run this with `npm run scan`, or give it a package file.');
      run(process.execPath, [process.env.npm_execpath, 'pack', '--ignore-scripts', '--pack-destination', temp]);
      tarball = path.join(temp, fs.readdirSync(temp).find((name) => name.endsWith('.tgz')));
    }
    // Relative names, because some versions of tar read "C:" as the name of another computer.
    fs.copyFileSync(tarball, path.join(temp, 'check.tgz'));
    fs.mkdirSync(path.join(temp, 'out'));
    const tar = (...args) => {
      const result = spawnSync('tar', args, { cwd: temp, encoding: 'utf8' });
      if (result.status !== 0) throw new Error(`Could not unpack the package: ${result.stderr || result.error?.message}`);
      return result.stdout;
    };
    const outside = tar('-tzf', 'check.tgz').split(/\r?\n/).filter((n) => n && (!n.startsWith('package/') || n.split('/').includes('..')));
    if (outside.length) throw new Error(`The package writes outside its own folder: ${outside[0]}`);
    tar('-xzf', 'check.tgz', '-C', 'out');
    const problems = inspect(path.join(temp, 'out', 'package'));
    if (problems.length) {
      console.error(`Package check FAILED:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
      console.error('\nIf a change is intended, update the lists in scripts/check-package.mjs and explain it in the pull request.');
      process.exitCode = 1;
    } else {
      console.log(`Package check passed: ${FILES.length + Object.keys(CODE).length} expected files, no dependencies, no install scripts, no network use, no disguised code.`);
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try {
    main(process.argv[2]);
  } catch (err) {
    console.error(`Package check FAILED: ${err.message}`);
    process.exitCode = 1;
  }
}
