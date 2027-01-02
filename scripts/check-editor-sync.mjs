// Run the pinned editor's own allowlist and normalization checks in its disposable checkout.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const dir=resolve('.e2e/editor-check');
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const expected='57ee53d0e6b6e115a776965deec9314dc7301b43';
if(git('-C',dir,'rev-parse','HEAD')!==expected || git('-C',dir,'status','--porcelain'))
  throw Error('Expected a clean pinned editor checkout');
// The pin can predate shared changes already merged into the PR base.
// Always build the comparison from the tested HEAD, even for UI-only PRs.
for(const arg of ['--check',process.cwd(),'--check'])
  execFileSync(process.execPath,['sync-editor.mjs',arg],{cwd:dir,stdio:'inherit'});
