import { createHash } from 'node:crypto';
import { readFile, writeFile, readdir, lstat, realpath } from 'node:fs/promises';
import { join, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMessage } from 'openpgp';

export async function inventory(directory, register = false) {
  const dir = await realpath(directory);
  const rel = relative(await realpath(fileURLToPath(new URL('../',import.meta.url))),dir);
  if (!isAbsolute(rel) && !rel.startsWith('..'+sep)) throw Error();
  const index = join(dir,'inventory.json');
  const names = await readdir(dir);
  const old = names.includes('inventory.json') ? JSON.parse(await readFile(index,'utf8')) : [];
  if (!Array.isArray(old) || !old.length && !register) throw Error();
  const rows = [];
  for (const name of names.filter(n=>/\.pgp$/i.test(n)).sort()) {
    const path = join(dir,name);
    if (!(await lstat(path)).isFile()) throw Error();
    const bytes = await readFile(path);
    const message = await readMessage({binaryMessage:bytes});
    if (!message.getEncryptionKeyIDs().length) throw Error();
    rows.push({ name, bytes:bytes.length, sha256:createHash('sha256').update(bytes).digest('hex') });
  }
  if (!rows.length || old.some(r=>!rows.some(n=>n.name===r.name && n.sha256===r.sha256 && n.bytes===r.bytes))) throw Error();
  if (register) await writeFile(index,JSON.stringify(rows),{flag:'wx',mode:0o600});
  else if (old.length !== rows.length) throw Error();
  return rows.length;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  inventory(process.argv[2],process.argv[3]==='--register')
    .then(count=>console.log(JSON.stringify({count,integrity:true})))
    .catch(()=>{console.error('台帳未作成・重複・不一致、または暗号文を確認できません。全世代を保持してください。');process.exitCode=1;});
}
