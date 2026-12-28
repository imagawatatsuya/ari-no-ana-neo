import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { restrictedPath, restrictedContent } from './release-policy.mjs';

const git=(...args)=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','ignore'],maxBuffer:32*1024*1024});
const seen=new Set();
let rejected=0;
function inspect(tree) {
  const ids=[];
  for (const line of git('ls-tree','-rz',tree).split('\0')) {
    if (!line) continue;
    const tab=line.indexOf('\t');
    const [mode,type,id]=line.slice(0,tab).split(' ');
    const file=line.slice(tab+1);
    if (type!=='blob'||!/^100(644|755)$/.test(mode)||restrictedPath(file,false)) {rejected++; continue;}
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  if(!ids.length) return;
  const data=execFileSync('git',['cat-file','--batch'],{
    input:ids.join('\n')+'\n',maxBuffer:64*1024*1024,stdio:['pipe','pipe','ignore']
  });
  let offset=0;
  for(const id of ids) {
    const end=data.indexOf(10,offset);
    const [sha,type,size]=data.toString('ascii',offset,end).split(' ');
    if(sha!==id || type!=='blob' || !/^\d+$/.test(size)) throw Error();
    offset=end+1+Number(size);
    if(data[offset]!==10) throw Error();
    if(restrictedContent(data.toString('utf8',end+1,offset))) rejected++;
    offset++;
  }
}
try {
  if(process.argv[2]==='index') inspect(git('write-tree').trim());
  else if(process.argv[2]==='push') {
    const tips=new Set();
    for(const line of readFileSync(0,'utf8').trim().split(/\r?\n/).filter(Boolean)){
      const [,local,,remote]=line.split(' ');
      if(![local,remote].every(s=>/^[0-9a-f]{40}$/.test(s))) throw Error();
      if(/^0+$/.test(local)) continue;
      tips.add(local);
      const name=process.argv[3];
      const known=name && /^[a-zA-Z0-9._-]+$/.test(name) && git('remote').trim().split('\n').includes(name);
      const range=/^0+$/.test(remote)
        ? known ? [local,'--not','--remotes='+name] : [local]
        : [remote+'..'+local];
      for(const sha of git('rev-list',...range).trim().split('\n').filter(Boolean)) tips.add(sha);
    }
    for(const sha of tips) inspect(sha);
  } else throw Error();
  if(rejected) {console.error('Git privacy check rejected entries:',rejected);process.exitCode=1;}
} catch {
  console.error('Git privacy check incomplete');process.exitCode=1;
}
