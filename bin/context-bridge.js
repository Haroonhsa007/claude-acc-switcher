#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { buildPack, listConversations, readExports, TEMPLATE, writeNew } from '../lib/context-bridge.js';

const HELP = `Portable context for your own ChatGPT and Codex accounts (no auth handling).
  context-bridge template --out project-context.md
  context-bridge list --export conversations.json
  context-bridge pack --note project-context.md --out handoff.md
  context-bridge pack --export conversations.json --conversation ID --out handoff.md
Repeat --note, --export, or --conversation with distinct values to select more sources.
Diagnostics and extraction counts are printed to stderr. Review output before sharing.
`;
class UsageError extends Error {}
const usage = msg => { throw new UsageError(msg); };
const allowed = { template:['out'], list:['export'], pack:['note','export','conversation','out'] };
function parseCLI() {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals:true, tokens:true, strict:true,
      options:{ help:{type:'boolean',short:'h'}, note:{type:'string',multiple:true,default:[]},
        export:{type:'string',multiple:true,default:[]}, conversation:{type:'string',multiple:true,default:[]},
        out:{type:'string',multiple:true,default:[]} }
    });
  } catch { usage('Invalid option or missing option value. See --help.'); }
  const {values:v,positionals:[command,...more],tokens} = parsed;
  if (more.length) usage('Unexpected positional argument.');
  const optionNames = tokens.filter(t=>t.kind==='option').map(t=>t.name);
  if (optionNames.filter(x=>x==='help').length > 1 || v.out.length > 1) usage('Duplicate single-use option.');
  if (command && command !== 'help' && !Object.hasOwn(allowed,command)) usage('Unknown command. See --help.');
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
    if (!v.out.length) usage('Pack requires --out.');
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

try {
  const {command,v} = parseCLI();
  if (command === 'help') console.log(HELP);
  else if (command === 'list') {
    // Read and validate all exports before printing any valid-looking records.
    const list = readExports(v.export,report,{project:c=>listConversations([c])[0]});
    for (const entry of list) console.log(JSON.stringify(entry));
  } else if (command === 'template') {
    writeNew(v.out[0],TEMPLATE);
    console.log('Created a new context template.');
  } else if (command === 'pack') {
    const pack = buildPack({notes:v.note,exports:v.export,ids:v.conversation,onReport:report});
    writeNew(v.out[0],pack);
    console.log('Created a new context pack. Review it before sharing.');
  }
} catch (err) {
  // Never print native filesystem paths, input contents or raw parser errors.
  console.error(err.code ? 'Error: operation failed; check input/output existence, permissions, and filesystem hard-link support.' : 'Error: ' + err.message);
  process.exitCode = err instanceof UsageError ? 2 : 1;
}
