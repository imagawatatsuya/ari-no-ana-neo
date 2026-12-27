import { readFile, writeFile, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, relative, sep, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';

const base = new URL('../', import.meta.url);
const read = name => readFile(new URL(name, base), 'utf8');
const dir = await realpath(resolve(process.argv[2] || '.'));
const rel = relative(await realpath(fileURLToPath(base)),dir);
if (!isAbsolute(rel) && !rel.startsWith('..'+sep)) {
  throw Error('リポジトリ外の出力先ディレクトリを指定してください。');
}
const source = (await read('node_modules/openpgp/dist/openpgp.min.js')).replace(/\/\/# sourceMappingURL=.*/g,'');
const template = await read('scripts/snapshot.sql.in');
const format = (await read('scripts/snapshot-format.mjs')).replace(/^export /gm,'');
const ui = format + '\n' + (await read('scripts/recovery-kit.js')).replace('__TEMPLATE__', () => JSON.stringify(template));
const scripts = [source,ui].map(s=>s.replace(/\r\n?/g,'\n'));
if (scripts.some(s=>/<\/script/i.test(s))) throw Error('Unexpected script end');
const hashes = scripts.map(s=>"'sha256-"+createHash('sha256').update(s).digest('base64')+"'").join(' ');
const html = (await read('scripts/recovery-kit.html')).replace('__HASHES__',hashes)
  .replace('__SCRIPTS__',()=>scripts.map(s=>'<script>'+s+'</script>').join('\n'));
await writeFile(resolve(dir,'ari-recovery.html'),html,{flag:'wx',mode:0o600});
