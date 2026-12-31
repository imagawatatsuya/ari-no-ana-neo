import { useId } from 'react';
import { profileError, profileFields, type Profile } from '../lib/authorProfile';
const inputOptions = { spellCheck:false, autoCorrect:'off', autoCapitalize:'none', autoComplete:'off' } as const;

export function AuthorName({ value }: { value: Profile & { author: string } }) {
  const { xHandle, xUrl } = profileFields(value.xHandle);
  return <span style={{ overflowWrap:'anywhere' }}>{value.author || '名無し'}
    {xUrl && xUrl === value.xUrl && <>（<a style={{textDecoration:'underline',textUnderlineOffset:'0.15em'}} href={xUrl} target="_blank" rel="noopener noreferrer"
      aria-label={xHandle + ' のXプロフィール（新しいタブで開く）'}>{xHandle}</a>）</>}
  </span>;
}

export function AuthorInfo({ value, preview = false }: {
  value: Profile & { author: string; authorMessage?: string };
  preview?: boolean;
}) {
  const message = value.authorMessage?.trim();
  const error = preview && profileError(value);
  return <div className="author-info" style={{ padding: '4px 8px', fontSize: 16, overflowWrap: 'anywhere' }}>
    <b>■作者</b>
    <div style={{ marginLeft: '3%' }}>
      {preview && !value.author.trim() ? '作者名が未入力です。' : <AuthorName value={value}/>}
    </div>
    {error && <p role="alert">{error} 編集に戻って修正してください。</p>}
    {message && <div style={{ marginTop: 8 }}>
      <b>■メッセージ</b>
      <div style={{ marginLeft: '3%', whiteSpace: 'pre-wrap' }}>{message}</div>
    </div>}
  </div>;
}

export function ProfileInputs({ value, change }: { value: Profile; change: (fields: Profile) => void }) {
  const id = useId();
  const error = profileError(value);
  const url = profileFields(value.xHandle).xUrl;
  const update = (xHandle: string) => change({ xHandle, xUrl: profileFields(xHandle).xUrl ?? '' });
  return <details className="author-profile" style={{minWidth:0,overflowWrap:'anywhere'}}>
    <summary>Xプロフィール（任意）{error ? ' 要確認' : value.xHandle}</summary>
    <p id={id}>@から始まる名前を入力するとURLが自動生成され、作者名の横にリンクが付きます。空欄で解除できます。過去版には残ります。</p>
    <label>Xアカウント名<input type="text" {...inputOptions} placeholder="@abc"
      aria-invalid={!!error} aria-describedby={id + " " + id + "-error"} value={value.xHandle ?? ''} onChange={e=>update(e.target.value)}/></label>
    <label>プロフィールURL（自動生成）<input type="text" readOnly value={error ? '' : url ?? ''}/></label>
    {error && (url || value.xUrl) && <button type="button" onClick={()=>update(value.xHandle ?? '')}>
      {url ? '入力した名前からURLを再生成' : '保存されているURLを解除'}
    </button>}
    <div id={id+"-error"} role="status">{error}</div>
  </details>;
}
