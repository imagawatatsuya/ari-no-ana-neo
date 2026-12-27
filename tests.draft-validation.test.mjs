import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyDrafts } from './lib/draftValidation.ts';

test('draft quarantine preserves exact text, rejects unknown formats and never edits source',()=>{
  const fields={title:'題',name:'著者',authorMessage:'伝言',description:'副題',authorIndentMode:'none',
    body:'　'.repeat(100001)+'\r\n\r\n｜雲《くも》[@]\n｜海[^]\n𠮷😀か\u3099\n　 '};
  const valid={id:crypto.randomUUID(),version:crypto.randomUUID(),updated:Date.now(),fields};
  const rows=[valid, null,{}, {...valid,updated:NaN},{...valid,version:undefined},
    {...valid,fields:{...fields,body:null}},{...valid,fields:{...fields,authorIndentMode:'next'}},
    {...valid,fields:{...fields,title:42}},{...valid,extra:1}];
  const before=structuredClone(rows);
  const {items,damaged}=classifyDrafts(rows);
  assert.deepEqual(items,[valid]);
  assert.equal(damaged.length,8);
  assert.equal(damaged[6].body,fields.body);
  assert.deepEqual(rows,before);
});
