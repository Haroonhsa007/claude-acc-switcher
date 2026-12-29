// Read-stability, exclusive publication and CLI message tests for context-bridge.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildPack, listConversations, readInput, TEMPLATE, terminalJSON, writeNew, MAX_INPUT } from '../lib/context-bridge.js';

const BIN = fileURLToPath(new URL('../bin/context-bridge.js', import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const CHUNK = 64 * 1024;
const windows = process.platform === 'win32';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'context-output-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}
function noteFile(t, text = 'Decision: keep it simple.') {
  const dir = tempDir(t), note = path.join(dir, 'note.md');
  fs.writeFileSync(note, text);
  return { dir, note, out: path.join(dir, 'out.md') };
}
const temps = dir => fs.readdirSync(dir).filter(n => n.startsWith('.context-bridge-'));
const errno = code => Object.assign(new Error('simulated ' + code + ' /private/native/path'), { code });
const cli = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });

// ---- readInput ----

// Run change() once, after `after` bytes have been read through the descriptor.
function changingIo(after, change, extra = {}) {
  let seen = 0, done = false;
  return { ...fs, ...extra, readSync(...args) {
    const n = fs.readSync(...args);
    seen += n;
    if (!done && seen >= after) { done = true; change(); }
    return n;
  } };
}
// Hide every metadata change, so only the content comparison can notice an edit.
function frozenStats() {
  let first;
  return { fstatSync: (fd, options) => first ??= fs.fstatSync(fd, options) };
}
function overwriteAt(file, text, position) {
  const fd = fs.openSync(file, 'r+');
  try { fs.writeSync(fd, text, position); } finally { fs.closeSync(fd); }
}
const changed = /^Error: Input changed while being read; retry with a stable copy\.$/;

test('normal reads are unaffected at and around chunk boundaries', t => {
  const { note } = noteFile(t);
  for (const size of [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, 2 * CHUNK, 2 * CHUNK + 7]) {
    const text = 'x'.repeat(size);
    fs.writeFileSync(note, text);
    assert.equal(readInput(note), text, 'size ' + size);
    if (size) assert.equal(readInput(note, size), text, 'limit equal to size ' + size);
    if (size > 1) assert.throws(() => readInput(note, size - 1), /size limit/);
  }
  const split = 'x'.repeat(CHUNK - 1) + '\u{1f600}end';
  fs.writeFileSync(note, split);
  assert.equal(readInput(note), split);
});
test('same-size modification during the read is detected', t => {
  const { note } = noteFile(t, 'original');
  assert.throws(() => readInput(note, MAX_INPUT, changingIo(8, () => overwriteAt(note, 'REPLACED', 0))), changed);
});
test('content comparison alone detects a same-size edit when all metadata is unchanged', t => {
  const { note } = noteFile(t, 'original');
  assert.throws(() => readInput(note, MAX_INPUT, changingIo(8, () => overwriteAt(note, 'REPLACED', 0), frozenStats())), changed);
  // An edit to an already-read region while a multi-chunk first pass is running.
  fs.writeFileSync(note, 'a'.repeat(3 * CHUNK));
  assert.throws(() => readInput(note, MAX_INPUT, changingIo(CHUNK, () => overwriteAt(note, 'b', 10), frozenStats())), changed);
});
test('modification that restores timestamps is detected', t => {
  const { note } = noteFile(t, 'original');
  const before = fs.statSync(note);
  assert.throws(() => readInput(note, MAX_INPUT, changingIo(8, () => {
    overwriteAt(note, 'REPLACED', 0);
    fs.utimesSync(note, before.atime, before.mtime);
  })), changed);
});
test('identity and sub-millisecond metadata changes are detected', t => {
  const { note } = noteFile(t);
  for (const key of ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs']) {
    let calls = 0;
    const io = { ...fs, fstatSync(fd, options) {
      const s = fs.fstatSync(fd, options);
      if (++calls === 2) s[key] += 1n;
      return s;
    } };
    assert.throws(() => readInput(note, MAX_INPUT, io), changed, key);
    assert.equal(calls, 2);
  }
});
test('growth and truncation during the read are detected', t => {
  const { note } = noteFile(t);
  for (const extra of [{}, frozenStats()]) {
    fs.writeFileSync(note, 'original');
    assert.throws(() => readInput(note, MAX_INPUT, changingIo(8, () => fs.appendFileSync(note, 'more'), extra)), changed);
  }
  for (const extra of [{}, frozenStats()]) {
    fs.writeFileSync(note, 'original');
    assert.throws(() => readInput(note, MAX_INPUT, changingIo(8, () => fs.truncateSync(note, 3), extra)), changed);
  }
});
test('the descriptor is closed after success and after a detected change', t => {
  const { note } = noteFile(t, 'original');
  let closed = 0;
  const closeSync = fd => { closed++; fs.closeSync(fd); };
  readInput(note, MAX_INPUT, { ...fs, closeSync });
  assert.throws(() => readInput(note, MAX_INPUT, changingIo(8, () => fs.appendFileSync(note, '!'), { closeSync })), changed);
  assert.equal(closed, 2);
});

// ---- writeNew ----

test('successful publication returns its result shape and leaves no temp file', t => {
  const { dir, out } = noteFile(t);
  assert.deepEqual(writeNew(out, 'hello \u{1f600}'), { output: out, cleanupWarning: null });
  assert.equal(fs.readFileSync(out, 'utf8'), 'hello \u{1f600}');
  assert.equal(fs.statSync(out).nlink, 1);
  assert.deepEqual(temps(dir), []);
  if (!windows) assert.equal(fs.statSync(out).mode & 0o777, 0o600);
});
test('cleanup failure after publication is a warning and the output is complete', t => {
  const { dir, out } = noteFile(t);
  let calls = 0;
  const started = performance.now();
  const r = writeNew(out, 'complete', { ...fs, unlinkSync() { calls++; throw errno('EBUSY'); } });
  assert.ok(performance.now() - started < 1000);
  assert.ok(calls > 1 && calls <= 10, 'bounded attempts: ' + calls);
  assert.equal(r.output, out);
  assert.match(r.cleanupWarning, /temporary/);
  assert.ok(!r.cleanupWarning.includes(dir));
  assert.equal(fs.readFileSync(out, 'utf8'), 'complete');
  assert.equal(temps(dir).length, 1);
});
test('transient locks are retried; other cleanup errors are not', t => {
  const { dir } = noteFile(t);
  for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
    let calls = 0;
    const io = { ...fs, unlinkSync(p) { if (++calls < 3) throw errno(code); fs.unlinkSync(p); } };
    assert.equal(writeNew(path.join(dir, code + '.md'), 'x', io).cleanupWarning, null);
    assert.equal(calls, 3);
  }
  assert.deepEqual(temps(dir), []);
  let calls = 0;
  assert.ok(writeNew(path.join(dir, 'eio.md'), 'x', { ...fs, unlinkSync() { calls++; throw errno('EIO'); } }).cleanupWarning);
  assert.equal(calls, 1);
});
test('failed publication keeps the original error, leaves no output and removes the temp file', t => {
  const { dir, out } = noteFile(t);
  for (const code of ['ENOTSUP', 'EPERM', 'EXDEV', 'EIO']) {
    const original = errno(code);
    const forbidden = () => assert.fail('no fallback is allowed');
    const io = { ...fs, linkSync() { throw original; }, renameSync: forbidden, copyFileSync: forbidden };
    assert.throws(() => writeNew(out, 'x', io), e => e === original && e.code === code && e.linkFailed === true && !e.cleanupFailed);
    assert.ok(!fs.existsSync(out));
    assert.deepEqual(temps(dir), []);
  }
});
test('failed publication with failed cleanup is flagged on the original error', t => {
  const { dir, out } = noteFile(t);
  const original = errno('ENOTSUP');
  const io = { ...fs, linkSync() { throw original; }, unlinkSync() { throw errno('EIO'); } };
  assert.throws(() => writeNew(out, 'x', io), e => e === original && e.cleanupFailed === true);
  assert.ok(!fs.existsSync(out));
  assert.equal(temps(dir).length, 1);
});
test('existing file and directory destinations are refused unchanged', t => {
  const { dir, note } = noteFile(t, 'keep me');
  const folder = path.join(dir, 'folder.md');
  fs.mkdirSync(folder);
  for (const target of [note, folder]) {
    assert.throws(() => writeNew(target, 'new'), { code: 'EEXIST' });
    assert.deepEqual(temps(dir), []);
  }
  assert.equal(fs.readFileSync(note, 'utf8'), 'keep me');
  assert.deepEqual(fs.readdirSync(folder), []);
});
function symlink(t, target, link, type) {
  try { fs.symlinkSync(target, link, type); return true; }
  catch (err) {
    if (windows && err.code === 'EPERM') { t.skip('creating symlinks needs a Windows privilege'); return false; }
    throw err;
  }
}
test('symlink destination is refused and its target is unchanged', t => {
  const { dir, note, out } = noteFile(t, 'keep me');
  if (!symlink(t, note, out, 'file')) return;
  assert.throws(() => writeNew(out, 'new'), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(note, 'utf8'), 'keep me');
  assert.deepEqual(temps(dir), []);
});
test('dangling symlink destination is refused and its target is not created', t => {
  const { dir, note, out } = noteFile(t);
  const missing = path.join(dir, 'missing.md');
  if (!symlink(t, missing, out, 'file')) return;
  assert.throws(() => writeNew(out, 'new'), { code: 'EEXIST' });
  assert.ok(!fs.existsSync(missing));
  assert.deepEqual(temps(dir), []);
  const r = cli('pack', '--note', note, '--dry-run', '--out', out);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /would be refused/);
});
test('temp file is created beside the output even through "symlink/.."', { skip: windows && 'Windows resolves ".." before following links' }, t => {
  const { dir } = noteFile(t);
  fs.mkdirSync(path.join(dir, 'real', 'inner'), { recursive: true });
  fs.symlinkSync(path.join(dir, 'real', 'inner'), path.join(dir, 'link'));
  let tmp;
  writeNew(dir + '/link/../out.md', 'x', { ...fs, linkSync(a, b) { tmp = fs.realpathSync.native(a); fs.linkSync(a, b); } });
  assert.equal(path.dirname(tmp), fs.realpathSync.native(path.join(dir, 'real')));
  assert.equal(fs.readFileSync(path.join(dir, 'real', 'out.md'), 'utf8'), 'x');
});

// ---- real concurrent processes ----

test('concurrent processes: exactly one publishes, content is the winner\'s, losers clean up', async t => {
  const dir = tempDir(t), WORKERS = 4, ROUNDS = 5;
  // Hold each real CLI process immediately before its real link call until all are ready.
  const preload = path.join(dir, 'gate.mjs');
  fs.writeFileSync(preload, `import fs from 'node:fs';
const link = fs.linkSync, cell = new Int32Array(new SharedArrayBuffer(4));
fs.linkSync = (a, b) => {
  fs.writeFileSync(process.env.GATE_READY, '');
  const deadline = Date.now() + 20000;
  while (!fs.existsSync(process.env.GATE_GO)) {
    if (Date.now() > deadline) throw new Error('gate timeout');
    Atomics.wait(cell, 0, 0, 1);
  }
  return link(a, b);
};
`);
  const notes = Array.from({ length: WORKERS }, (_, i) => {
    const note = path.join(dir, 'note' + i + '.md');
    fs.writeFileSync(note, ('worker ' + i + '\n').repeat(20000));
    return note;
  });
  const expected = notes.map(note => buildPack({ notes: [note] }));
  for (let round = 0; round < ROUNDS; round++) {
    const folder = path.join(dir, 'round' + round), gates = path.join(dir, 'gates' + round);
    fs.mkdirSync(folder); fs.mkdirSync(gates);
    const out = path.join(folder, 'out.md'), go = path.join(gates, 'go');
    let exited = 0;
    const runs = notes.map((note, i) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, BIN, 'pack', '--note', note, '--out', out],
        { env: { ...process.env, GATE_READY: path.join(gates, 'ready' + i), GATE_GO: go }, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '', stderr = '';
      child.stdout.on('data', d => stdout += d);
      child.stderr.on('data', d => stderr += d);
      child.on('error', reject);
      child.on('close', status => { exited++; resolve({ status, stdout, stderr }); });
    }));
    const deadline = Date.now() + 20000;
    while (fs.readdirSync(gates).length < WORKERS && !exited && Date.now() < deadline) await new Promise(r => setTimeout(r, 2));
    const ready = fs.readdirSync(gates).length;
    fs.writeFileSync(go, '');
    const results = await Promise.all(runs);
    assert.equal(ready, WORKERS, 'all workers reached the link step: ' + results.map(r => r.stderr).join(''));
    const winners = results.flatMap((r, i) => r.status === 0 ? [i] : []);
    assert.equal(winners.length, 1, JSON.stringify(results));
    assert.ok(fs.readFileSync(out, 'utf8') === expected[winners[0]], 'content is exactly the winner\'s');
    for (const [i, r] of results.entries()) {
      if (i === winners[0]) continue;
      assert.equal(r.status, 1);
      assert.equal(r.stdout, '');
      assert.match(r.stderr, /output already exists/);
    }
    assert.deepEqual(fs.readdirSync(folder), ['out.md']);
  }
});

// ---- CLI ----

// Run the real CLI with some fs functions replaced by ones that throw `code`.
function faultyCli(dir, faults, ...args) {
  const preload = path.join(dir, 'fault.mjs');
  fs.writeFileSync(preload, `import fs from 'node:fs';
for (const [name, code] of Object.entries(${JSON.stringify(faults)})) {
  const real = fs[name];
  fs[name] = (...args) => {
    // Node itself opens .js and .json files while loading the CLI.
    if (name === 'openSync' && !/\\.(md|tmp)$/.test(String(args[0]))) return real(...args);
    throw Object.assign(new Error(code + ': native /private/native/path'), { code });
  };
}
`);
  return spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, BIN, ...args], { encoding: 'utf8' });
}
function assertPrivate(r, dir) {
  assert.ok(!r.stderr.includes(dir) && !r.stderr.includes(path.basename(dir)), r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, /native\/path|Decision: keep|\n\s+at /);
}

test('CLI success prints the existing sentence and the output exactly as typed', t => {
  const { dir, note } = noteFile(t);
  const typed = '.' + path.sep + 'typed name.md';
  let r = spawnSync(process.execPath, [BIN, 'pack', '--note', note, '--out', typed], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'Created a new context pack. Review it before sharing.\nOutput: ' + typed + '\n');
  r = spawnSync(process.execPath, [BIN, 'template', '--out', 'template.md'], { encoding: 'utf8', cwd: dir });
  assert.equal(r.stdout, 'Created a new context template.\nOutput: template.md\n');
  assert.equal(r.stderr, '');
  assert.equal(fs.readFileSync(path.join(dir, 'template.md'), 'utf8'), TEMPLATE);
});
test('CLI explains an existing output, a missing file and a missing folder', t => {
  const { dir, note, out } = noteFile(t);
  fs.writeFileSync(out, 'mine');
  let r = cli('pack', '--note', note, '--out', out);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /output already exists\. Nothing was overwritten/);
  assert.equal(fs.readFileSync(out, 'utf8'), 'mine');
  assertPrivate(r, dir);
  for (const args of [
    ['pack', '--note', path.join(dir, 'absent.md'), '--out', path.join(dir, 'new.md')],
    ['template', '--out', path.join(dir, 'absent', 'new.md')],
  ]) {
    r = cli(...args);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /was not found/);
    assert.equal(r.stdout, '');
    assertPrivate(r, dir);
  }
});
test('CLI explains filesystems without hard links and writes nothing', t => {
  const { dir, note, out } = noteFile(t);
  for (const code of ['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EPERM', 'EMLINK', 'EISDIR']) {
    const r = faultyCli(dir, { linkSync: code }, 'pack', '--note', note, '--out', out);
    assert.equal(r.status, 1, code);
    assert.match(r.stderr, /hard links\. Nothing was written\. Choose an output folder on another drive/, code);
    assert.equal(r.stdout, '');
    assert.ok(!fs.existsSync(out));
    assert.deepEqual(temps(dir), []);
    assertPrivate(r, dir);
  }
});
test('CLI separates permission errors from link errors and keeps the generic fallback', t => {
  const { dir, note, out } = noteFile(t);
  for (const code of ['EACCES', 'EPERM']) {
    const r = faultyCli(dir, { openSync: code }, 'pack', '--note', note, '--out', out);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /permission denied/);
    assert.doesNotMatch(r.stderr, /hard link/);
    assertPrivate(r, dir);
  }
  const r = faultyCli(dir, { fsyncSync: 'EIO' }, 'pack', '--note', note, '--out', out);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /operation failed/);
  assert.deepEqual(temps(dir), []);
  assertPrivate(r, dir);
});
test('CLI mentions a leftover temp file: warning on success, extra line on failure', t => {
  const { dir, note, out } = noteFile(t);
  let r = faultyCli(dir, { unlinkSync: 'EBUSY' }, 'pack', '--note', note, '--out', out);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Created a new context pack/);
  assert.match(r.stderr, /^Warning: .*temporary/m);
  assert.equal(fs.readFileSync(out, 'utf8'), buildPack({ notes: [note] }));
  assertPrivate(r, dir);
  r = faultyCli(dir, { linkSync: 'ENOTSUP', unlinkSync: 'EIO' }, 'pack', '--note', note, '--out', path.join(dir, 'b.md'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^Error: .*hard links/m);
  assert.match(r.stderr, /temporary file .*could not be removed/);
  assertPrivate(r, dir);
});
test('--version prints only the package version and combines with nothing', () => {
  const r = cli('--version');
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, VERSION + '\n', '']);
  for (const args of [['--version', '--version'], ['--version', '--help'], ['list', '--version'], ['help', '--version'],
    ['--version', '--dry-run'], ['--version', '--out', 'x.md'], ['--version=1']]) {
    const bad = cli(...args);
    assert.equal(bad.status, 2, args.join(' '));
    assert.equal(bad.stdout, '');
  }
});
test('--dry-run validates and summarises without creating files', t => {
  const { dir, note, out } = noteFile(t);
  const exp = path.join(dir, 'conversations.json');
  fs.writeFileSync(exp, JSON.stringify([{ id: 'one', title: 'T', current_node: 'n', mapping: { n: { parent: null,
    message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['private text'] } } } } }]));
  const before = fs.readdirSync(dir);
  const bytes = Buffer.byteLength(buildPack({ notes: [note], exports: [exp], ids: ['one'] }));
  const args = ['pack', '--note', note, '--export', exp, '--conversation', 'one', '--dry-run'];
  for (const extra of [[], ['--out', out]]) {
    const r = cli(...args, ...extra);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'Notes: 1\nConversations: 1\nOutput size: ' + bytes + ' bytes\nDry run: nothing was written.\n');
    assert.match(r.stderr, /1 processed/);
    assert.doesNotMatch(r.stdout + r.stderr, /private text/);
    assert.deepEqual(fs.readdirSync(dir), before);
  }
  const real = cli(...args.slice(0, -1), '--out', out);
  assert.equal(real.status, 0);
  assert.equal(fs.statSync(out).size, bytes);
});
test('--dry-run refuses what a real run would refuse', t => {
  const { dir, note } = noteFile(t);
  const before = fs.readdirSync(dir);
  for (const [status, pattern, ...args] of [
    [1, /would be refused/, '--note', note, '--out', note],
    [1, /was not found/, '--note', note, '--out', path.join(dir, 'absent', 'x.md')],
    [1, /was not found|operation failed/, '--note', note, '--out', path.join(note, 'x.md')],
    [1, /was not found/, '--note', path.join(dir, 'absent.md')],
    [2, /Markdown or text/, '--note', note, '--out', path.join(dir, 'x.pdf')],
    [2, /requires --note or --conversation/],
    [2, /Duplicate/, '--note', note, '--dry-run'],
  ]) {
    const r = cli('pack', '--dry-run', ...args);
    assert.equal(r.status, status, r.stderr);
    assert.match(r.stderr, pattern);
    assert.equal(r.stdout, '');
    assertPrivate(r, dir);
  }
  assert.equal(cli('template', '--dry-run', '--out', path.join(dir, 'x.md')).status, 2);
  assert.deepEqual(fs.readdirSync(dir), before);
  assert.match(cli('--help').stdout, /--dry-run[\s\S]*--version/);
});

// ---- terminal safety ----

const UNSAFE = /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;
test('titles lose control and bidi characters and never end in half a surrogate pair', () => {
  const title = text => listConversations([{ id: 'x', title: text }])[0].title;
  assert.equal(title('a\x1b[31mb\x9b2Jc\u202ed\u200be\ufefff\r\ng'), 'a [31mb 2Jc d e f g');
  assert.equal(title('x'.repeat(159) + '\u{1f600}'), 'x'.repeat(159));
  assert.equal(title('x'.repeat(158) + '\u{1f600}tail'), 'x'.repeat(158) + '\u{1f600}');
});
test('list output cannot carry terminal controls through the ID, and the ID still round-trips', t => {
  const { dir, out } = noteFile(t);
  const id = 'id\x1b]0;x\x07\x7f\x9b31m\u202e\u200b\ufeffend', exp = path.join(dir, 'conversations.json');
  fs.writeFileSync(exp, JSON.stringify([{ id, title: 'a\x9b\u2066b', current_node: 'n', mapping: { n: { parent: null,
    message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['hello'] } } } } }]));
  const r = cli('list', '--export', exp);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout.slice(0, -1) + r.stderr.replaceAll('\n', ''), UNSAFE);
  assert.deepEqual(JSON.parse(r.stdout), { id, title: 'a b' });
  assert.equal(JSON.parse(terminalJSON(id)), id);
  assert.equal(cli('pack', '--export', exp, '--conversation', JSON.parse(r.stdout).id, '--out', out).status, 0);
});
