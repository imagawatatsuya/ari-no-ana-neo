// Run the pinned editor's own allowlist and normalization checks in its disposable checkout.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const dir=resolve('.e2e/editor-check');
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const expected='982bef115d81ceef36bdfaca12db711ae24e706c';
if(git('-C',dir,'rev-parse','HEAD')!==expected || git('-C',dir,'status','--porcelain'))
  throw Error('Expected a clean pinned editor checkout');
const manifest=JSON.parse(readFileSync(dir+'/public/editor-source.json','utf8'));
const inputs=Object.keys(manifest.hashes).map(path=>path.replace('lib/editorIndentation.ts','shared/editorIndentation.ts'));
const base=process.argv[2];
if(base && !/^[a-f0-9]{40}$/.test(base)) throw Error('Invalid base');
if(base && !git('diff','--name-only',base,'HEAD','--',...inputs,'package.json','scripts/check-editor-sync.mjs','.github/workflows/ci.yml')) {
  console.log('No shared inputs changed');
} else {
  for(const arg of ['--check',process.cwd(),'--check'])
    execFileSync(process.execPath,['sync-editor.mjs',arg],{cwd:dir,stdio:'inherit'});
}
