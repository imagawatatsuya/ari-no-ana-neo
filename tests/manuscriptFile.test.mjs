import test from 'node:test';
import assert from 'node:assert/strict';
import {File} from 'node:buffer';
import {readFile,parseFile,encodeFile,maxBytes} from '../lib/manuscriptFile.ts';
const draft={title:'例',author:'作',subtitle:'副',authorMessage:'補',content:'　序  a\tb\n\n末尾　\n',previewMode:'body',authorIndentMode:'raw'};
const file=(data,name='a.txt')=>new File([data],name);
test('portable file round trip excludes private fields and preserves whitespace',async()=>{
  for(const full of [true,false]){
    const blob=encodeFile({...draft,privateId:'must not export'},full);
    const result=await readFile(file(blob,full?'a.json':'a.txt'));
    assert.deepEqual(full?result.full:result.text,full?draft:draft.content);
    assert.equal(result.text.includes('must not export'),false);
  }
});
test('legacy text is a choice and never stripped implicitly',()=>{
  const header=JSON.stringify({title:'例',description:'副',authorMessage:'補',name:'作',authorIndentMode:'raw'});
  for(const sep of ['\n\n','\r\n\r\n']){
    const raw=header+sep+draft.content, r=parseFile(raw,false);
    assert.equal(r.text,raw);assert.equal(r.full,undefined);
    assert.deepEqual(r.legacy,{...draft,previewMode:'production'});
    assert.equal(parseFile('{"title":"例"}'+sep+'文',false).legacy,undefined);
  }
});
test('reject damaged and oversized imports, retain oversized exports',async()=>{
  const boundary='あ'.repeat(Math.floor(maxBytes/3))+'ab';
  assert.equal((await readFile(file(boundary))).text.length,boundary.length);
  const large=encodeFile({...draft,content:boundary+'x'},false);
  assert.equal(large.size,maxBytes+1);
  for(const f of [file(large),file(''),file(new Uint8Array([255])),file('a\0b'),file('{}','x.json'),
      file(JSON.stringify({...draft,owner:'private'}),'x.json'),file(JSON.stringify({...draft,previewMode:'bad'}),'x.json')])
    await assert.rejects(readFile(f));
});
