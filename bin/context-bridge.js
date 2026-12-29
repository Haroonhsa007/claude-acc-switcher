#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildPack, listConversations, readExports, TEMPLATE, terminalJSON, writeNew } from '../lib/context-bridge.js';

const HELP = `Portable context for your own ChatGPT and Codex accounts (no auth handling).
  context-bridge template --out project-context.md
  context-bridge list --export conversations.json
  context-bridge pack --note project-context.md --out handoff.md
  context-bridge pack --export conversations.json --conversation ID --out handoff.md
  context-bridge pack --note project-context.md --dry-run
  context-bridge --version
Repeat --note, --export, or --conversation with distinct values to select more sources.
--dry-run reads and validates everything but writes nothing; --out is then optional.
A dry run cannot tell whether the output filesystem supports hard links, which a real run needs.
An existing output is never overwritten.
Diagnostics and extraction counts are printed to stderr. Review output before sharing.
`;
class UsageError extends Error {}
const usage = msg => { throw new UsageError(msg); };
const allowed = { template:['out'], list:['export'], pack:['note','export','conversation','out','dry-run'] };
function parseCLI() {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals:true, tokens:true, strict:true,
      options:{ help:{type:'boolean',short:'h'}, version:{type:'boolean'}, 'dry-run':{type:'boolean'}, note:{type:'string',multiple:true,default:[]},
        export:{type:'string',multiple:true,default:[]}, conversation:{type:'string',multiple:true,default:[]},
        out:{type:'string',multiple:true,default:[]} }
    });
  } catch { usage('Invalid option or missing option value. See --help.'); }
  const {values:v,positionals:[command,...more],tokens} = parsed;
  if (more.length) usage('Unexpected positional argument.');
  const optionNames = tokens.filter(t=>t.kind==='option').map(t=>t.name);
  if (['help','version','dry-run'].some(n=>optionNames.filter(x=>x===n).length > 1) || v.out.length > 1) usage('Duplicate single-use option.');
  if (command && command !== 'help' && !Object.hasOwn(allowed,command)) usage('Unknown command. See --help.');
  if (v.version) {
    if (command || optionNames.length > 1) usage('--version cannot be combined with anything else.');
    return {command:'version',v};
  }
  if (v.help || command === 'help' || !command) {
    if (optionNames.some(x=>x!=='help')) usage('Help or no command cannot be combined with operation options.');
    return {command:'help',v};
  }
  for (const name of optionNames) if (!allowed[command].includes(name)) usage('Unsupported option for ' + command + '. See --help.');
  for (const key of ['note','export','conversation','out']) {
    if (v[key].some(x=>!x.trim())) usage('Empty option value.');
    if (new Set(v[key]).size !== v[key].length) usage('Duplicate --' + key + ' value.');
  }
  if (command === 'list' && !v.export.length) usage('List requires --export.');
  if (command === 'template' && !v.out.length) usage('Template requires --out.');
  if (command === 'pack') {
    if (!v.out.length && !v['dry-run']) usage('Pack requires --out.');
    if (!v.note.length && !v.conversation.length) usage('Pack requires --note or --conversation.');
    if (Boolean(v.export.length)!==Boolean(v.conversation.length)) usage('Pack requires --export and --conversation together.');
  }
  if (v.out.length && !/\.(md|txt)$/i.test(v.out[0])) usage('Output must be a Markdown or text file.');
  if (v.note.some(x=>!/\.(md|txt)$/i.test(x))) usage('Notes must be Markdown or text files.');
  return {command,v};
}
function report(r) {
  if (r.kind === 'export') {
    console.error('Export ' + r.source + ': ' + r.accepted + ' accepted, ' + r.rejected + ' rejected of ' + r.records + ' records.');
    for (const issue of r.issues.slice(0,12)) console.error('  Record ' + issue.record + ': ' + issue.reason);
  } else console.error('Conversation ' + r.selection + ': ' + r.processed + ' processed, ' + r.skipped + ' skipped, ' + r.unsupported + ' unsupported, ' + r.partial + ' partial, ' + r.unsupportedParts + ' unsupported parts.');
}

// Refuse, without writing, any output a real run would refuse. lstat also sees
// dangling symlinks, which publication treats as existing.
function checkOutput(out) {
  try { fs.lstatSync(out); }
  catch (err) {
    if (err.code !== 'ENOENT') throw err;
    if (!fs.statSync(path.dirname(out)).isDirectory()) throw new Error('The output folder was not found.');
    return;
  }
  throw new Error('Output already exists; a real run would be refused. Nothing was written.');
}
function write(out,text,message) {
  const {output,cleanupWarning} = writeNew(out,text);
  console.log(message + '\nOutput: ' + output);
  if (cleanupWarning) console.error('Warning: ' + cleanupWarning);
}
// Windows reports an unsupported CreateHardLink call (FAT/exFAT) as EISDIR.
const NO_HARD_LINKS = ['ENOTSUP','EOPNOTSUPP','ENOSYS','EXDEV','EPERM','EMLINK','EISDIR'];
// Never return native filesystem paths, input contents or raw parser errors.
function describe(err) {
  if (!err.code) return err.message;
  if (err.linkFailed && NO_HARD_LINKS.includes(err.code))
    return 'this filesystem cannot publish safely with hard links. Nothing was written. Choose an output folder on another drive.';
  if (err.code === 'EEXIST') return 'output already exists. Nothing was overwritten. Choose a new file name.';
  if (err.code === 'ENOENT') return 'an input file or the output folder was not found.';
  if (err.code === 'EACCES' || err.code === 'EPERM') return 'permission denied for an input file or the output folder.';
  return 'operation failed; check input/output existence, permissions, and filesystem hard-link support.';
}

try {
  const {command,v} = parseCLI();
  if (command === 'help') console.log(HELP);
  else if (command === 'version') console.log(JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8')).version);
  else if (command === 'list') {
    // Read and validate all exports before printing any valid-looking records.
    const list = readExports(v.export,report,{project:c=>listConversations([c])[0]});
    for (const entry of list) console.log(terminalJSON(entry));
  } else if (command === 'template') {
    write(v.out[0],TEMPLATE,'Created a new context template.');
  } else if (command === 'pack') {
    const pack = buildPack({notes:v.note,exports:v.export,ids:v.conversation,onReport:report});
    if (v['dry-run']) {
      if (v.out.length) checkOutput(v.out[0]);
      console.log('Notes: ' + v.note.length + '\nConversations: ' + v.conversation.length +
        '\nOutput size: ' + Buffer.byteLength(pack) + ' bytes\nDry run: nothing was written.');
    } else write(v.out[0],pack,'Created a new context pack. Review it before sharing.');
  }
} catch (err) {
  console.error('Error: ' + describe(err));
  if (err.cleanupFailed) console.error('A temporary file (.context-bridge-*.tmp) could not be removed from the output folder. Delete it manually.');
  process.exitCode = err instanceof UsageError ? 2 : 1;
}
