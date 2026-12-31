import {diffLines} from 'diff';
import type {DraftFields} from './adminDraftCrypto';

export const labels={title:'タイトル',description:'副題',author:'作者',xHandle:'Xアカウント名',xUrl:'プロフィールURL',authorMessage:'作者メッセージ',authorIndentMode:'字下げ',body:'本文'};
export type Field=keyof DraftFields;
type Change={field:Field;line:number;before:string;after:string;whole?:boolean};
export function draftChanges(server:DraftFields,local:DraftFields) {
  const changes:Change[]=[];
  for(const field of Object.keys(labels) as Field[]){
    const before=server[field]??'',after=local[field]??'';
    if(before===after) continue;
    if(field!=='body'){changes.push({field,line:1,before,after});continue;}
    const parts=diffLines(before,after,{maxEditLength:512,timeout:75});
    if(!parts){changes.push({field,line:1,before,after,whole:true});continue;}
    let line=1,group:Change|undefined;
    for(const part of parts){
      if(part.added||part.removed){
        if(!group){group={field,line,before:'',after:''};changes.push(group);}
        if(part.added)group.after+=part.value;
        else group.before+=part.value;
      }else group=undefined;
      if(!part.added)line+=part.count;
    }
  }
  return changes;
}
