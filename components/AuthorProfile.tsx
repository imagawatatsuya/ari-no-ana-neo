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

export function ProfileInputs({ value, change }: { value: Profile; change: (fields: Profile) => void }) {
  const id = useId();
  const error = profileError(value);
  return <details className="author-profile" style={{minWidth:0,overflowWrap:'anywhere'}}>
    <summary>Xプロフィール（任意）{error ? ' 要確認' : value.xHandle}</summary>
    <p id={id}>両方を入力すると作者名の横に公開されます。解除するには両方を空欄にします。過去版には残ります。</p>
    <label>Xアカウント名<input {...inputOptions} placeholder="@abc"
      aria-describedby={id + " " + id + "-error"} value={value.xHandle ?? ''} onChange={e=>change({xHandle:e.target.value})}/></label>
    <label>プロフィールURL<input {...inputOptions} inputMode="url" placeholder="https://x.com/abc"
      aria-describedby={id + " " + id + "-error"} value={value.xUrl ?? ''} onChange={e=>change({xUrl:e.target.value})}/></label>
    <div id={id+"-error"} role="status">{error}</div>
  </details>;
}
