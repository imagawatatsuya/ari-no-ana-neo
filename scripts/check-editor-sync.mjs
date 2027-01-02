// Run the pinned editor's own allowlist and normalization checks in its disposable checkout.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const dir=resolve('.e2e/editor-check');
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const expected='52a70d2846d3345d1162dd9b5629e6d739e98d7e';
if(git('-C',dir,'rev-parse','HEAD')!==expected || git('-C',dir,'status','--porcelain'))
  throw Error('Expected a clean pinned editor checkout');
// The pin can predate shared changes already merged into the PR base.
// Always build the comparison from the tested HEAD, even for UI-only PRs.
for(const arg of ['--check',process.cwd(),'--check'])
  execFileSync(process.execPath,['sync-editor.mjs',arg],{cwd:dir,stdio:'inherit'});
