import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../',import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'context-package-'));
const home = path.join(temp,'home');
fs.mkdirSync(home);
const fixture = path.join(root,'test','fixtures','chatgpt-export-derived.json');
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run with npm run test:package.');
const env = {...process.env, npm_config_cache:path.join(temp,'npm-cache'), HOME:home, USERPROFILE:home, CLAUDE_ACC_DIR:path.join(home,'.claude-acc'), CLAUDE_CONFIG_DIR:path.join(home,'.claude'), CLAUDE_USER_DATA_DIR:path.join(home,'desktop')};
function run(args,cwd=root){
  const r=spawnSync(process.execPath,[npmCli,...args],{cwd,encoding:'utf8',env});
  assert.equal(r.status,0,r.stderr||String(r.error||''));
  return r.stdout;
}
try {
  const packs=JSON.parse(run(['pack','--json','--pack-destination',temp,'--ignore-scripts']));
  assert.equal(packs.length,1);
  const {filename,files}=packs[0];
  for(const name of ['bin/claude-acc.js','bin/context-bridge.js','lib/context-bridge.js','docs/context-bridge.md','package.json','README.md','LICENSE']){
    const file=files.find(f=>f.path===name);assert.ok(file,name);
    if(name.startsWith('bin/') && process.platform!=='win32') assert.ok(file.mode & 0o111,name+' executable');
  }
  assert.ok(!files.some(f=>f.path.startsWith('test/')));
  const install=path.join(temp,'install');
  fs.mkdirSync(install);
  fs.writeFileSync(path.join(install,'package.json'),JSON.stringify({name:'isolated-smoke',version:'0.0.0',private:true}));
  run(['install','--offline','--ignore-scripts','--no-audit','--no-fund','--no-save',path.join(temp,filename)],install);
  const exec=(...args)=>run(['exec','--offline','--',...args],install);
  assert.match(exec('context-bridge','--help'),/Portable context/);
  assert.match(exec('claude-acc','--help'),/Switch between your Claude Code accounts/);
  const listed=exec('context-bridge','list','--export',fixture);assert.match(listed,/fixture-canonical-id/);
  const out=path.join(install,'handoff.md');
  assert.match(exec('context-bridge','pack','--export',fixture,'--conversation','fixture-canonical-id','--out',out),/Created a new context pack/);
  assert.match(fs.readFileSync(out,'utf8'),/fixture-user-4/);
  console.log('Packed tarball, installed locally offline, executed both CLI entry points and extracted sanitized fixture on '+process.platform+' / '+process.version+'.');
} finally { fs.rmSync(temp,{recursive:true,force:true}); }
