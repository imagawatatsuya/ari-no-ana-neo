#!/usr/bin/env node
// Read-only validation using the actual ARI app parser. No network or posting.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const [repoPath, manuscriptPath, ...args] = process.argv.slice(2);
if (!repoPath || !manuscriptPath) {
  console.error('Usage: validate.mjs <ari-repo> <manuscript.txt> [--footnotes N] [--margins N] [--min-body N] [--full-format] [--baseline FILE] [--name-map JSON] [--allow-ruby-base BASE] [--first-ruby-manifest FILE] [--list-ruby]');
  process.exit(2);
}
const options = { allow: new Set() };
for (let i = 0; i < args.length; i++) {
  const k = args[i];
  if (k === '--full-format' || k === '--list-ruby') options[k] = true;
  else if (['--footnotes','--margins','--min-body','--baseline','--name-map','--allow-ruby-base','--first-ruby-manifest'].includes(k)) {
    const v = args[++i];
    if (!v || v.startsWith('--')) throw new Error('Missing value: '+k);
    if (k === '--allow-ruby-base') options.allow.add(v);
    else if (['--footnotes','--margins','--min-body'].includes(k)) {
      if (!/^\d+$/.test(v) || !Number.isSafeInteger(Number(v))) throw new Error('Invalid count: '+k);
      options[k] = Number(v);
    } else options[k] = v;
  } else throw new Error('Unknown option: '+k);
}
if (options['--name-map'] && !options['--baseline']) throw new Error('--name-map requires --baseline');

const repo = resolve(repoPath);
const load = path => import(pathToFileURL(resolve(repo,path)).href);
const {noteFields,noteReferences,rubyBase,rubyToken,formatSpans,formatKinds,formatHeaderLength} = await load('components/FootnoteRenderer.tsx');
const {lintNotes,changedNoteReferences} = await load('lib/manuscriptLint.ts');
const {lintFormat} = await load('lib/formatLint.ts');
const {publicationErrors} = await load('lib/manuscriptValidation.ts');
const {countBodyCharacters} = await load('utils.ts');

const bytes = readFileSync(manuscriptPath);
const source = new TextDecoder('utf-8', {fatal:true,ignoreBOM:true}).decode(bytes);
const sourceHash = createHash('sha256').update(bytes).digest('hex');
const split = text => {
  const fields=noteFields(text);
  const body=text.slice(0,fields[0]?.start ?? text.length);
  const refs=noteReferences(body);
  return {fields,body,refs};
};
// Substitute exact visible annotation targets; no global deletion of ordinary brackets.
function plainBody({body,refs}) {
  let s=body;
  for (const r of [...refs].reverse()) {
    s=s.slice(0,r.start)+(r.hasTarget ? r.label : '')+s.slice(r.end);
  }
  return rubyBase(s).replace(/［＃[^］\r\n]+］/gu,'');
}
function notesText({fields},text) {
  return fields.map((f,i)=>({key:f.key,text:rubyBase(text.slice(f.end,fields[i+1]?.start ?? text.length))}));
}
const parsed=split(source);
const {fields,body,refs}=parsed;
const footRefs=refs.filter(r=>r.key.startsWith('^'));
const marginRefs=refs.filter(r=>r.key.startsWith('@'));
const footDefinitions=fields.filter(f=>f.key.startsWith('^')).length;
const marginDefinitions=fields.filter(f=>f.key.startsWith('@')).length;
const footNumbers=new Set(footRefs.map(r=>r.key)).size;
const rubies=[...source.matchAll(rubyToken)].map(m=>({base:m[1],reading:m[2],offset:m.index}));
const suspect=rubies.filter(r=>!options.allow.has(r.base) && (
  /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(r.base) ||
  (/[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u.test(r.base) &&
   !/^[\p{Script=Katakana}ー・\s.･]+$/u.test(r.reading))
));
const formatCounts=Object.fromEntries(formatKinds.map(k=>[k,0]));
function visit(spans) {for(const span of spans) {formatCounts[span.kind]++;visit(span.children ?? []);}}
visit(formatSpans(source));
const plain=plainBody(parsed);
const bodyCharacters=countBodyCharacters(plain);
const diagnostics=[...lintNotes(source),...lintFormat(source)];
const publication=publicationErrors(source);
const failures=[];
if(publication.length) failures.push('ARI publicationErrors: '+publication.length);
if(diagnostics.length!==0) failures.push('ARI lint diagnostics: '+diagnostics.length);
if(suspect.length) failures.push('Suspicious ruby: '+suspect.length);
if(options['--footnotes']!==undefined && (footDefinitions!==options['--footnotes']||footNumbers!==options['--footnotes'])) failures.push('Footnote count mismatch');
if(options['--margins']!==undefined && (marginDefinitions!==options['--margins']||marginRefs.length!==options['--margins'])) failures.push('Margin note count mismatch');
if(options['--min-body']!==undefined && bodyCharacters<options['--min-body']) failures.push('Body character count below minimum');
if(options['--full-format']) {
  if(!formatHeaderLength(source)) failures.push('Missing ARI format V1 header');
  const missing=formatKinds.filter(k=>!formatCounts[k]);
  if(missing.length) failures.push('Missing format kinds: '+missing.join(', '));
  if(!footNumbers || !marginRefs.length || !rubies.length) failures.push('Full format requires footnotes, margin notes and ruby');
}
let baseline=null;
if(options['--baseline']) {
  const old=readFileSync(options['--baseline'],'utf8');
  const oldParsed=split(old);
  const mapping=options['--name-map'] ? JSON.parse(readFileSync(options['--name-map'],'utf8')) : {};
  if(!mapping||Array.isArray(mapping)||typeof mapping!=='object'||Object.entries(mapping).some(([k,v])=>!k||typeof v!=='string'||!v)) throw new Error('Name map must be an object with nonempty strings');
  const names=Object.keys(mapping).sort((a,b)=>b.length-a.length);
  const pattern=names.length?new RegExp(names.map(n=>n.replace(/[.*+?^$\u007b\u007d()|[\]\\]/g,'\\$&')).join('|'),'gu'):null;
  const normalize=s=>pattern?s.replace(pattern,m=>mapping[m]):s;
  const structural=s=>[...s.matchAll(/［＃[^］\r\n]+］/gu)].map(m=>m[0]);
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const changes=changedNoteReferences(old,source);
  baseline={
    bodyMatches:normalize(plainBody(oldParsed))===plain,
    noteDefinitionsMatch:same(notesText(oldParsed,old).map(n=>({key:n.key,text:normalize(n.text)})),notesText(parsed,source)),
    noteReferencesMatch:same(oldParsed.refs.map(r=>[r.key,r.label,r.hasTarget]),refs.map(r=>[r.key,r.label,r.hasTarget])),
    formatMatches:same(structural(old),structural(source)),
    changedNoteReferences:changes
  };
  if(!baseline.bodyMatches||!baseline.noteDefinitionsMatch||!baseline.noteReferencesMatch||!baseline.formatMatches||changes.length) failures.push('Baseline comparison failed');
}
// Explicit first-use expectations for names/concepts. Manifest is curated by the authoring agent;
// substring matches are deliberately conservative and require contextual review for homographs.
let firstRuby=null;
if(options['--first-ruby-manifest']) {
  const manifest=JSON.parse(readFileSync(options['--first-ruby-manifest'],'utf8'));
  if(!Array.isArray(manifest)||manifest.some(x=>!x||typeof x.term!=='string'||!x.term||typeof x.markup!=='string'||!x.markup.includes('《')||rubyBase(x.markup)!==x.term))
    throw new Error('First-ruby manifest must be an array of {term, markup}, with markup rendering to term');
  const segments=[body,...fields.map((f,i)=>source.slice(f.end,fields[i+1]?.start ?? source.length))];
  const visible=s=>plainBody({body:s,refs:noteReferences(s)});
  firstRuby=manifest.map(({term,markup})=>{
    const index=segments.findIndex(s=>visible(s).includes(term));
    if(index<0)return {term,passed:false,reason:'term absent'};
    const segment=segments[index], at=segment.indexOf(markup);
    if(at<0)return {term,passed:false,reason:'first segment lacks required ruby'};
    if(visible(segment.slice(0,at)).includes(term))return {term,passed:false,reason:'earlier unannotated occurrence'};
    return {term,passed:true,segment:index};
  });
  if(firstRuby.some(x=>!x.passed))failures.push('First-ruby manifest failed: '+firstRuby.filter(x=>!x.passed).length);
}
const result={passed:!failures.length,bodyCharacters,sourceCharacters:source.length,sha256:sourceHash,
  footnotes:{definitions:footDefinitions,numbers:footNumbers,references:footRefs.length},
  margins:{definitions:marginDefinitions,references:marginRefs.length},
  rubyCount:rubies.length,suspiciousRuby:suspect,formats:formatCounts,
  diagnostics,publicationErrorCount:publication.length,baseline,firstRuby,failures};
if(options['--list-ruby'])result.rubies=rubies;
console.log(JSON.stringify(result,null,2));
if(failures.length)process.exitCode=1;
