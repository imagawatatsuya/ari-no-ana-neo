// Never echo DOM, URLs, request bodies or screenshots to a CI log.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const counts = { network:0, timeout:0, assertion:0, other:0 };
for (const path of await readdir('test-results',{recursive:true}).catch(()=>[])) {
  if (!path.endsWith('error-context.md')) continue;
  const error = (await readFile(join('test-results',path),'utf8')).split('# Test source')[0];
  const kind = /net::ERR_|Failed to fetch/.test(error) ? 'network'
    : /timed? ?out/i.test(error) ? 'timeout' : /expect\(/.test(error) ? 'assertion' : 'other';
  counts[kind]++;
}
console.log('Browser failure counts',counts);
