// Seeded property tests for context-bridge. No dependencies.
//   CONTEXT_BRIDGE_FUZZ_SEED        first seed (default 20250101)
//   CONTEXT_BRIDGE_FUZZ_ITERATIONS  cases per property (default: set per property)
// Case i uses seed + i, so a reported seed with ITERATIONS=1 replays that case alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPack, extractTranscript, listConversations, readExport, transcript } from '../lib/context-bridge.js';

const integer = (name, fallback, max) => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(raw) || Number(raw) > max) throw new Error(`${name} must be a whole number up to ${max}.`);
  return Number(raw);
};
const SEED = integer('CONTEXT_BRIDGE_FUZZ_SEED', 20250101, 0xffffffff);
const ITERATIONS = integer('CONTEXT_BRIDGE_FUZZ_ITERATIONS', 0, 1_000_000);
const CANARY = 'CANARY';

/** mulberry32: small, fast and identical on every platform. */
function random(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), state | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const int = n => Math.floor(next() * n);
  const pick = list => list[int(list.length)];
  return {
    int, pick, chance: p => next() < p,
    many: (max, make) => Array.from({ length: int(max + 1) }, (_, i) => make(i)),
    shuffle(list) {
      const copy = [...list];
      for (let i = copy.length - 1; i > 0; i--) { const j = int(i + 1); [copy[i], copy[j]] = [copy[j], copy[i]]; }
      return copy;
    },
  };
}
function property(name, iterations, body) {
  test(name, t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'context-fuzz-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
    for (let i = 0; i < (ITERATIONS || iterations); i++) {
      const seed = (SEED + i) >>> 0;
      try { body(random(seed), dir); }
      catch (cause) {
        throw new Error(`Failed at case ${i}. Replay with CONTEXT_BRIDGE_FUZZ_SEED=${seed} CONTEXT_BRIDGE_FUZZ_ITERATIONS=1. ${cause.message}`, { cause });
      }
    }
  });
}
function write(dir, name, value) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, value);
  return file;
}
/** Runs fn. A throw must be a plain Error with a short, printable, input-free message. */
function attempt(fn) {
  try { return { value: fn() }; }
  catch (error) {
    assert.equal(Object.getPrototypeOf(error), Error.prototype, 'unexpected error type: ' + error.stack);
    assertSafeMessage(error.message);
    return { error };
  }
}
function assertSafeMessage(message) {
  assert.match(message, /^[\x20-\x7e]{1,2000}$/, 'message is not short printable text');
  assert.ok(!message.includes(CANARY), 'message contains input content');
}

// ------------------------------------------------------------- generators

const ODD_IDS = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '0', ' x ', '\u{1f600}', 'a"b\\c', 'a\u2028b'];
const message = (role, parts, extra = {}) => ({ author: { role }, content: { content_type: 'text', parts }, ...extra });

/** A valid conversation plus the root-to-active path, known from how it was built. */
function tree(r, maxNodes = 24) {
  const size = 1 + r.int(maxNodes);
  const odd = r.shuffle(ODD_IDS);
  const ids = Array.from({ length: size }, (_, i) => (r.chance(0.15) && odd.length ? odd.pop() : CANARY + '-n' + i));
  const parents = ids.map((_, i) => (i ? r.int(i) : -1));
  const listsChildren = r.chance(0.5) ? () => true : () => r.chance(0.5);
  const nodes = ids.map((id, i) => {
    const node = { parent: i ? ids[parents[i]] : null, message: message('user', [CANARY + ' text ' + i]) };
    if (r.chance(0.5)) node.id = id;
    if (listsChildren()) node.children = r.shuffle(ids.filter((_, k) => k && parents[k] === i));
    return [id, node];
  });
  const active = r.int(size), route = [];
  for (let i = active; i >= 0; i = parents[i]) route.unshift(i);
  const conversation = { id: CANARY + '-c', title: CANARY, current_node: ids[active], mapping: Object.fromEntries(r.shuffle(nodes)) };
  return { conversation, ids, parents, route };
}

/** Changes one relationship in a valid tree so that the graph must be invalid. */
function corrupt(r, { conversation: c, ids, parents }) {
  const target = r.int(ids.length), node = c.mapping[ids[target]];
  const kids = ids.filter((_, i) => i && parents[i] === target);
  const descendant = () => { let i = target; for (let steps = r.int(4); steps > 0; steps--) { const next = parents.indexOf(i, 1); if (next < 0) break; i = next; } return ids[i]; };
  // Includes names that exist on Object.prototype but not in this mapping.
  const unknown = r.pick([CANARY + '-unknown', ...ODD_IDS.filter(id => !ids.includes(id))]);
  const options = {
    'remove parent field': () => { delete node.parent; },
    'unknown parent': () => { node.parent = unknown; },
    'parent of wrong type': () => { node.parent = r.pick([0, false, '', [], {}, undefined]); },
    'parent is itself or a descendant': () => { node.parent = descendant(); },
    'mismatched node ID': () => { node.id = r.pick([CANARY + '-unknown', null, 1, '']); },
    'children of wrong type': () => { node.children = r.pick([null, {}, CANARY, 1]); },
    'unknown child': () => { node.children = [...kids, unknown]; },
    'root listed as a child': () => { node.children = [...kids, ids[0]]; },
    'node of wrong type': () => { c.mapping[ids[target]] = r.pick([null, [], CANARY, 1]); },
    'unknown active node': () => { c.current_node = unknown; },
    'active node of wrong type': () => { c.current_node = r.pick([null, 0, {}, [], undefined]); },
    'empty mapping': () => { c.mapping = {}; },
    'detached cycle': () => { c.mapping.loopA = { parent: 'loopB', message: null }; c.mapping.loopB = { parent: 'loopA', message: null }; },
    'second root': () => { c.mapping.extra = { parent: null, message: null }; },
  };
  if (target) options['non-root becomes a root'] = () => { node.parent = null; };
  if (kids.length) {
    options['repeated child'] = () => { node.children = [...kids, kids[0]]; };
    options['omitted child'] = () => { node.children = kids.slice(1); };
  }
  const name = r.pick(Object.keys(options));
  options[name]();
  return name;
}

// ------------------------------------------------------------- properties

property('random valid trees yield exactly the root-to-current_node path', 3000, r => {
  const { conversation, route } = tree(r);
  assert.deepEqual(transcript(conversation), route.map(i => ({ role: 'user', text: CANARY + ' text ' + i })));
});

property('every random graph corruption is rejected', 3000, r => {
  const generated = tree(r);
  const name = corrupt(r, generated);
  const { error } = attempt(() => transcript(generated.conversation));
  assert.ok(error, 'accepted: ' + name);
});

const TOKENS = ['{', '}', '[', ']', ',', ':', '"', '\\', 'null', 'true', '-1', '1e999', '""', '{}', '[]', '\\u0000', '\\ud800', '"parent":', '"id":', '"mapping":', '"__proto__":', ' ', '\n', '\u0000', '\u2028', CANARY];
property('mutated exports either parse to a valid result or fail with a plain, input-free Error', 5000, (r, dir) => {
  const source = Array.from({ length: 1 + r.int(2) }, (_, i) => ({ ...tree(r, 5).conversation, id: CANARY + '-' + i }));
  let bytes = Buffer.from(JSON.stringify(source));
  for (let edits = r.int(4); edits > 0; edits--) {
    const at = r.int(bytes.length + 1), length = r.int(12);
    const middle = r.pick([
      () => Buffer.alloc(0),
      () => Buffer.from(r.pick(TOKENS)),
      () => Buffer.from([r.int(256)]),
      () => bytes.subarray(r.int(bytes.length + 1)).subarray(0, 200),
    ])();
    bytes = Buffer.concat([bytes.subarray(0, at), middle, bytes.subarray(at + length)]);
  }
  const file = write(dir, 'mutated.json', bytes);
  const { value } = attempt(() => readExport(file));
  if (!value) return;
  const { conversations, issues, stats } = value;
  assert.equal(stats.accepted, conversations.length);
  assert.equal(stats.rejected, issues.length);
  assert.equal(stats.records, stats.accepted + stats.rejected);
  for (const issue of issues) assertSafeMessage(issue.reason);
  for (const c of conversations) {
    assert.ok(Object.hasOwn(c.mapping, c.current_node));
    const extracted = attempt(() => extractTranscript(c)).value;
    for (const m of extracted?.messages ?? []) assert.equal(typeof m.text, 'string');
  }
});

property('random JSON values never crash validation', 3000, (r, dir) => {
  const keys = ['id', 'conversation_id', 'title', 'mapping', 'current_node', 'parent', 'children', 'message', 'a', '__proto__', CANARY];
  const value = depth => r.pick([
    () => null, () => r.chance(0.5), () => r.int(100) - 50, () => r.pick(['a', '', ' ', CANARY]),
    () => (depth ? r.many(4, () => value(depth - 1)) : []),
    () => (depth ? Object.fromEntries(r.many(6, () => [r.pick(keys), value(depth - 1)])) : {}),
  ])();
  const file = write(dir, 'random.json', JSON.stringify(r.many(4, () => value(5))));
  const { value: result, error } = attempt(() => readExport(file));
  assert.ok(result, 'an array of unique-key records is always reported, not thrown: ' + error?.message);
  for (const issue of result.issues) assertSafeMessage(issue.reason);
});

property('duplicate-key detection agrees with the generator that wrote the JSON', 3000, (r, dir) => {
  // The generator writes raw text and knows the decoded key of every property,
  // so it is an oracle that shares no code with the scanner under test.
  const names = ['a', 'b', 'id', 'q"', 'b\\', '__proto__', '\u00e9', '', '{', ':', 'c d'];
  let duplicate = false;
  const space = () => r.pick(['', '', ' ', '\n', '\t\r ']);
  const encode = s => '"' + [...s].map(ch => (r.chance(0.3) ? '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0') : JSON.stringify(ch).slice(1, -1))).join('') + '"';
  const value = depth => {
    const kind = r.int(depth ? 5 : 3);
    if (kind === 0) return r.pick(['1', 'null', 'true', '-0.5e3']);
    if (kind < 3) return encode(r.pick(['a', '{"a":1,"a":2}', '\\', '"', '":', '],{"a":', 'x\\"']));
    if (kind === 3) return '[' + space() + r.many(3, () => value(depth - 1)).join(space() + ',' + space()) + space() + ']';
    const used = new Set();
    return '{' + space() + r.many(4, () => {
      const key = r.pick(names);
      if (used.has(key)) duplicate = true;
      used.add(key);
      return encode(key) + space() + ':' + space() + value(depth - 1);
    }).join(space() + ',' + space()) + space() + '}';
  };
  const raw = '[' + value(4) + ',' + value(4) + ']';
  JSON.parse(raw); // the generator must only write valid JSON
  const { error } = attempt(() => readExport(write(dir, 'keys.json', raw)));
  assert.equal(Boolean(error), duplicate, raw);
  if (error) assert.match(error.message, /Duplicate property/);
});

property('extraction returns only visible user and assistant text, and its counts add up', 4000, r => {
  const expected = [], stats = { processed: 0, skipped: 0, unsupported: 0, partial: 0, unsupportedParts: 0 };
  const mapping = {};
  let parent = null, total = 0;
  const add = m => { const id = 'n' + Object.keys(mapping).length; mapping[id] = { parent, message: m }; parent = id; };
  const badPart = () => r.pick([null, 5, true, ['HIDDEN'], {}, { text: 'HIDDEN' }, { type: 'image', text: 'HIDDEN' }, { type: 'text', content_type: 'thoughts', text: 'HIDDEN' },
    { type: 'text', text: ['HIDDEN'] }, { content_type: 'image_asset_pointer', asset_pointer: 'HIDDEN' }]);
  for (let left = 1 + r.int(12); left > 0; left--) {
    const role = r.pick(['user', 'assistant']), token = 'VISIBLE ' + r.int(1e6);
    const kind = r.int(7);
    if (kind === 0) { add(null); continue; }
    total++;
    if (kind === 1) { add(message(r.pick(['system', 'tool', 'developer', 'critic', 'User']), ['HIDDEN'])); stats.skipped++; }
    else if (kind === 2) {
      add(message(role, ['HIDDEN'], r.pick([{ recipient: 'browser' }, { channel: 'analysis' }, { channel: 'commentary' }, { metadata: { is_visually_hidden_from_conversation: true } }])));
      stats.skipped++;
    } else if (kind === 3) { add({ author: { role }, content: { content_type: r.pick(['code', 'thoughts', 'execution_output', 'x']), text: 'HIDDEN', parts: ['HIDDEN'] } }); stats.unsupported++; }
    else if (kind === 4) { add(message(role, r.pick([[], [''], [' \n']]))); stats.skipped++; }
    else {
      const good = r.many(3, i => token + '.' + i), bad = r.many(2, badPart);
      const wrapped = good.map(text => r.pick([text, { type: 'text', text }, { content_type: 'text', text }, { type: 'text', content_type: 'text', text }]));
      // Insert unsupported parts at random places without reordering the text.
      const parts = [...wrapped];
      for (const part of bad) parts.splice(r.int(parts.length + 1), 0, part);
      add({ ...message(role, parts, r.pick([{}, { recipient: 'all', channel: 'final', metadata: {} }, { recipient: null, channel: null, metadata: null }])) });
      mapping[parent].message.content.content_type = r.pick(['text', 'multimodal_text']);
      stats.unsupportedParts += bad.length;
      if (good.length) { expected.push({ role, text: good.join('\n') }); stats.processed++; if (bad.length) stats.partial++; }
      else if (bad.length) stats.unsupported++;
      else stats.skipped++;
    }
  }
  const result = extractTranscript({ id: 'c', current_node: parent, mapping });
  assert.deepEqual(result, { messages: expected, stats });
  assert.equal(result.stats.processed + result.stats.skipped + result.stats.unsupported, total);
  assert.ok(!JSON.stringify(result.messages).includes('HIDDEN'));
});

/** Independent CommonMark fence scanner; see context-bridge-security.test.js for its own tests. */
function scan(markdown) {
  const outside = [], blocks = [];
  let open = null;
  for (const line of markdown.split(/\r\n|\n|\r/)) {
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (open) {
      if (fence && fence[1][0] === open.char && fence[1].length >= open.size && !fence[2].trim()) { blocks.push(open.lines.join('\n')); open = null; }
      else open.lines.push(line);
    } else if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) open = { char: fence[1][0], size: fence[1].length, lines: [] };
    else outside.push(line);
  }
  return { outside: outside.join('\n'), blocks, balanced: open === null };
}
property('random hostile Markdown always stays inside its own balanced block', 1500, (r, dir) => {
  const piece = () => r.pick([
    () => '`'.repeat(1 + r.int(9)), () => '~'.repeat(3 + r.int(5)), () => '`'.repeat(3 + r.int(3)) + 'js x="1"',
    () => r.pick(['\n', '\n', '\n\n', '\r', '\r\n', '\u2028', '\u2029', '\u0085', '\u000b']), () => ' '.repeat(r.int(5)), () => '\t',
    () => r.pick(['# h', '===', '---', '> q', '- l', '1. n', '<!--', '-->', '<script>', '</pre>', '[a]: b', '\\', '|', '\u202e', '\u0000', 'word']),
  ])();
  const hostile = () => 'x' + r.many(25, piece).join('');
  const texts = Array.from({ length: 1 + r.int(4) }, hostile), note = hostile(), title = hostile();
  const build = (messages, noteText, heading) => {
    const mapping = Object.fromEntries(messages.map((value, i) => ['n' + i, { parent: i ? 'n' + (i - 1) : null, message: message(i % 2 ? 'assistant' : 'user', [value]) }]));
    const exp = write(dir, 'e.json', JSON.stringify([{ id: 'c', title: heading, current_node: 'n' + (messages.length - 1), mapping }]));
    return buildPack({ notes: [write(dir, 'n.md', noteText)], exports: [exp], ids: ['c'] });
  };
  const pack = build(texts, note, title);
  const actual = scan(pack), benign = scan(build(texts.map(() => 'plain'), 'plain', 'plain'));
  assert.ok(actual.balanced, 'unbalanced fences');
  assert.equal(actual.outside, benign.outside, 'imported text escaped its block');
  const lines = value => value.replace(/\r\n|\r/g, '\n').replace(/\n$/, '');
  assert.deepEqual(actual.blocks.toSpliced(2, 1), ['n.md', lines(note), ...texts.map(lines)]);
  assert.equal(JSON.parse(actual.blocks[2]).id, 'c');
  for (const value of [note, ...texts]) assert.ok(pack.includes(value), 'source text was altered');
});

property('listed titles are short, well formed and free of control characters', 3000, r => {
  const units = ['a', ' ', '\u{1f600}', '\u00e9', '\u001b[31m', '\u0000', '\u007f', '\u009b', '\u202e', '\u2066', '\u200b', '\ufeff', '\r\n', '\u2028'];
  const title = 'x'.repeat(r.int(170)) + r.many(40, () => r.pick(units)).join('');
  const [entry] = listConversations([{ id: 'c', title }]);
  assert.ok(entry.title.length <= 160);
  assert.ok(entry.title.isWellFormed());
  assert.doesNotMatch(entry.title, /[\x00-\x1f\x7f-\x9f\u061c\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]/);
});
