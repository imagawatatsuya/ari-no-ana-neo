export type Manuscript = {
  title:string; subtitle:string; author:string; authorMessage:string; content:string;
  authorIndentMode:'raw'|'jisage'|'none'; previewMode:'body'|'production';
};
export const maxBytes=2*1024*1024;
export type Source = {text:string; full?:Manuscript; legacy?:Manuscript};

function valid(m:Manuscript) {
  return [m.title,m.subtitle,m.author,m.authorMessage,m.content].every(v=>typeof v==='string'&&!v.includes('\0')&&!/[\uD800-\uDFFF]/u.test(v))
    && ['raw','jisage','none'].includes(m.authorIndentMode) && ['production','body'].includes(m.previewMode);
}

// Never spread a database row or browser storage record into the exported document.
export function encodeFile(m:Manuscript, full:boolean) {
  const {title,subtitle,author,authorMessage,content,authorIndentMode,previewMode}=m;
  const value=full?JSON.stringify({title,subtitle,author,authorMessage,content,authorIndentMode,previewMode},null,2):content;
  return new Blob([value],{type:full?'application/json':'text/plain;charset=utf-8'});
}

export function downloadFile(m:Manuscript,full:boolean) {
  const blob=encodeFile(m,full);
  if((blob.size>maxBytes || !blob.size || !valid(m)) &&
    !window.confirm('このファイルはサイズまたは内容により再読み込みできない可能性があります（上限2 MiB）。切り詰めずに保存しますか？'))return;
  const link=document.createElement('a');
  link.download=full?'ari-manuscript.json':'ari-body.txt';
  link.href=URL.createObjectURL(blob);
  try {link.click()} finally {window.setTimeout(()=>URL.revokeObjectURL(link.href),30000)}
}

export function parseFile(text:string,json:boolean):Source {
  if(!text || text.includes('\0'))throw Error('invalid text');
  if(json){
    const m=JSON.parse(text);
    if(!m || typeof m!=='object' || Object.keys(m).length!==7 || !valid(m))throw Error('invalid manuscript');
    return {text,full:m};
  }
  const split=/\r?\n\r?\n/.exec(text);
  if(split && text.startsWith('{')){
    try {
      const meta=JSON.parse(text.slice(0,split.index));
      const legacy:Manuscript={title:meta.title,subtitle:meta.description,author:meta.name,
        authorMessage:meta.authorMessage,authorIndentMode:meta.authorIndentMode,
        content:text.slice(split.index+split[0].length),previewMode:'production'};
      if(Object.keys(meta).length===5 && valid(legacy))return {text,legacy};
    } catch { /* Ordinary prose may start with braces. */ }
  }
  return {text};
}

export async function readFile(file:File) {
  if(!file.size || file.size>maxBytes || !/\.(txt|json)$/i.test(file.name))throw Error('invalid file');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
  return parseFile(text,/\.json$/i.test(file.name));
}
