import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { restrictedContent, restrictedPath } from './release-policy.mjs';

let rejected = 0;
function inspect(file, published) {
  const path = published ? 'dist/' + file : file;
  if (restrictedPath(file, published) || !lstatSync(path).isFile()
      || restrictedContent(readFileSync(path, 'utf8'))) rejected++;
}
function walk(dir = '') {
  for (const entry of readdirSync('dist/' + dir,{withFileTypes:true})) {
    const file = dir + entry.name;
    if (entry.isDirectory() && !restrictedPath(file,true)) walk(file + '/');
    else inspect(file,true);
  }
}
try {
  for (const file of execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean)) inspect(file,false);
  if (!lstatSync('dist').isDirectory() || !lstatSync('dist/index.html').isFile()) throw Error();
  walk();
  console.log('Release policy rejected files:', rejected);
  if (rejected) process.exitCode = 1;
} catch {
  console.error('Release inspection incomplete');
  process.exitCode = 1;
}
