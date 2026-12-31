import { diffArrays } from 'diff';
import type { AuthorIndentMode } from '../types';

export const fields={title:'タイトル',description:'副題',author:'作者名',xHandle:'Xアカウント名',xUrl:'プロフィールURL',trip:'トリップ',authorMessage:'作者メッセージ',authorIndentMode:'字下げ',body:'本文・注釈'};
export type Field=keyof typeof fields;
export type Doc=Record<Field,string> & {authorIndentMode:AuthorIndentMode};

function Paragraph({before,after}:{before:string;after:string}){
 const segments=typeof Intl.Segmenter==='function'?new Intl.Segmenter('ja',{granularity:'grapheme'}):null;
 const split=(s:string)=>Array.from(segments!.segment(s),x=>x.segment);
 const parts=segments&&diffArrays(split(before),split(after),{timeout:25,maxEditLength:128});
 return <div className="revision-line">{parts?parts.map((part,i)=>{
   const text=part.value.join('');
   return part.removed?<del key={i}><span>削除</span>{text}</del>:part.added?<ins key={i}><span>追加</span>{text}</ins>:text;
 }):<><del>削除　{before}</del><ins>追加　{after}</ins></>}</div>;
}

function Lines({left,right}:{left:string;right:string}){
 const parts=diffArrays(left.split('\n'),right.split('\n'),{maxEditLength:600,timeout:120}) ??
   [{removed:true,added:false,value:[left]},{added:true,removed:false,value:[right]}];
 const line=(s:string)=>s||'（空行）';
 let budget=6000, pairs=16,skip=-1;
 return <>{parts.map((part,i)=>{
   if(i===skip)return null;
   const next=parts[i+1];
   if(part.removed&&next?.added&&part.value.length===1&&next.value.length===1&&pairs>0){
     const before=part.value[0],after=next.value[0],size=before.length+after.length;
     if(before&&after&&size<=Math.min(2400,budget)){
       budget-=size;pairs--;skip=i+1;
       return <Paragraph key={i} before={before} after={after}/>;
     }
   }
   const text=part.value.map(line).join('\n');
   if(part.added)return <ins key={i}>＋ 追加　{text}</ins>;
   if(part.removed)return <del key={i}>− 削除　{text}</del>;
   const lines=part.value.map(line);
   return lines.length<=2?<p key={i}>{text}</p>:<div key={i} className="revision-context">
     {lines[0]}<details><summary>変更なしの{lines.length-2}行を表示</summary>{lines.slice(1,-1).join('\n')}</details>{lines[lines.length-1]}
   </div>;
 })}</>;
}

export function Changes({a,b}:{a:Doc;b:Doc}){
 const keys=(Object.keys(fields) as Field[]).filter(k=>(a[k]??'')!==(b[k]??''));
 return keys.length?<div className="revision-diff">{keys.map(k=><section key={k}>
   <h2>{fields[k]}</h2><Lines left={a[k]??''} right={b[k]??''}/>
 </section>)}</div>:<p>この2版の原稿は同じです。</p>;
}
