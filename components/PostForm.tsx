import { reservedAuthor } from '../lib/authorProfile';
import React, { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { EditorHelp, AnnotationTools, editPreviewNote, type Revision } from './AnnotationTools';
import { manuscriptInput, ManuscriptEditor, type EditorHandle } from './ManuscriptEditor';
import { AuthorIndentMode, Novel, SubmitResult } from '../types';
import { formatManuscriptPages, formatDate, countBodyCharacters, resolveAuthorName, getCooldownRemainSec, markCooldown, cooldownErrorText, LAST_POST_KEY } from '../utils';
import { FootnoteRenderer, FootnoteMode, annotationSummary, formatHeaderLength } from './FootnoteRenderer';
import { AuthorIndentModeControl } from './AuthorIndentModeControl';
import { formatReaderBody } from '../services/jisageAdapter';
import { BASE_PATH, navigate } from '../router';
import { FileInput, FileExports } from './ManuscriptFile';
import { downloadFile } from '../lib/manuscriptFile';
import { JournalPdfButton } from './JournalPdfButton';
import { portableDraft } from '../lib/draftStorage';
import { usePostDraft } from './usePostDraft';
import { DelayedNotice } from './DelayedNotice';
import { usePreviewReturn } from './usePreviewReturn';
import { NearbyPreview } from './NearbyPreview';
import { PreviewReturnButton } from './PreviewReturnButton';
import { publicationErrors } from '../lib/manuscriptValidation';

interface PostFormProps {
  onComplete: () => void;
  onPost: (novel: Novel, checkOnly?:boolean) => Promise<SubmitResult>;
  leaveGuard?: React.MutableRefObject<(() => Promise<boolean>) | null>;
  initialAuthorIndentMode?: AuthorIndentMode;
  footnoteMode?: FootnoteMode;
}

// 入力長制限
const MAX_TITLE = 200;
const MAX_DESCRIPTION = 500;
const MAX_AUTHOR_MESSAGE = 500;
const MAX_NAME = 100;
const MAX_BODY = 100000;

const CharCount: React.FC<{ value: string; max: number }> = ({ value, max }) => (
  <div className="comment-form-count">{value.length.toLocaleString()} / {max.toLocaleString()}</div>
);

export const PostForm: React.FC<PostFormProps> = ({ onPost, onComplete, leaveGuard, footnoteMode, initialAuthorIndentMode = 'none' }) => {
  const [mode, setMode] = useState<'input' | 'preview'>('input');
  const [authorIndentMode, setAuthorIndentMode] = useState<AuthorIndentMode>(initialAuthorIndentMode);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [authorMessage, setAuthorMessage] = useState('');
  const [name, setName] = useState('');
  const [body, setBody] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ title?: string; body?: string }>({});
  const focusError = useRef(false);
  React.useLayoutEffect(() => {
    if (focusError.current && mode === 'input') {
      focusError.current = false;
      document.querySelector<HTMLElement>('#post-panel-input [aria-invalid="true"]')?.focus();
    }
  }, [fieldErrors, mode]);
  const [formMessage, setFormMessage] = useState<{ type: 'error' | 'info'; text: string } | null>(null);
  const [clearing, setClearing] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const [baseline, setBaseline] = useState('');
  const editor = useRef<EditorHandle>(null);
  const previewReturn = usePreviewReturn(area, mode === 'preview', () => { if (validate()) switchToPreview(); });
  const returnToEdit = (position?: number, index?: number) => { previewReturn.returnAt(position, index); setMode('input'); };
  const [hint, setHint] = useState('');
  const applyRevision = (change: Revision) => {
    const scroll = area.current?.scrollTop ?? 0;
    const tooLong = change.text.length > MAX_BODY && change.text !== body;
    flushSync(() => {
      setMode('input');
      setHint(tooLong ? '10万文字を超えるため追加できません。本文を短くしてください。' : change.hint ?? '');
      if (!tooLong) setBody(change.text);
    });
    if (tooLong) area.current?.scrollIntoView({ block: 'center' });
    else editor.current?.reveal(change, scroll);
  };

  const fields = { title, description, authorMessage, name, body, authorIndentMode };
  const local = usePostDraft(fields, (draft,sending) => {
    pending.current = sending ? {content:JSON.stringify(draft),id:sending} : undefined;
    setUncertain(!!sending);
    setTitle(draft.title); setDescription(draft.description); setAuthorMessage(draft.authorMessage);
    setName(draft.name); setBaseline(draft.body); setBody(draft.body); setMode('input');
    setAuthorIndentMode(draft.authorIndentMode);
    setFormMessage({ type: 'info', text: '下書きを復元しました。' });
  }, leaveGuard, isSubmitting || clearing);

  const authorName = resolveAuthorName(name);
  const isReserved = reservedAuthor(authorName);
  const countedBody = formatHeaderLength(body) ? annotationSummary(body) : body;
  const livePageCount = formatManuscriptPages(countedBody);
  const previewDate = formatDate(new Date().toISOString());
  const previewPageCount = livePageCount;

  const validate = (): boolean => {
    const next: { title?: string; body?: string } = {};
    if (!title.trim()) next.title = 'タイトルは必須です。';
    if (!body.trim()) next.body = '本文は必須です。';
    setFieldErrors(next);
    if (isReserved || Object.keys(next).length > 0) {
      focusError.current = true;
      setFormMessage(null);
      setMode('input');
      return false;
    }
    setFieldErrors({});
    return true;
  };

  const switchToPreview = () => {
    setFieldErrors({});
    setFormMessage(null);
    previewReturn.capture();
    setMode('preview');
  };

  const inFlight = useRef(false);
  const pending = useRef<{content:string; id:string}>();
  const [uncertain,setUncertain] = useState(false);
  const handleSubmit = async (checkOnly = false) => {
    if (local.blocked || inFlight.current) return;
    if (publicationErrors(body).length) {
      setFormMessage({ type: 'error', text: '原稿の点検にエラーがあります。編集画面で確認してください。' });
      setMode('input');
      return;
    }

    let remainSec: number;
    try { remainSec = getCooldownRemainSec(LAST_POST_KEY); }
    catch { setFormMessage({ type: 'error', text: '投稿間隔を確認できません。原稿を手元に保存してください。' }); return; }
    if (!checkOnly && remainSec > 0) {
      setFormMessage({ type: 'error', text: cooldownErrorText(remainSec) });
      return;
    }

    setFormMessage(null);
    inFlight.current = true;
    setIsSubmitting(true);
    try {
      let id: string | undefined;
      const content = JSON.stringify(fields);
      if (pending.current && pending.current.content !== content) {
        setFormMessage({type:'error',text:'前の投稿結果を確認してください。変更した内容は自動で再送しません。'});
        setIsSubmitting(false); return;
      }
      try { id = await local.submissionId(); }
      catch {
        setFormMessage({type:'error',text:'端末の下書きの保存状態を確認してください。競合時は別の原稿として保存してください。'});
        setIsSubmitting(false); return;
      }
      id = pending.current?.id ?? id ?? crypto.randomUUID();
      pending.current = {content,id};
      const result = await onPost({
        id,
        title: title.trim(),
        description: description.trim() || undefined,
        authorMessage: authorMessage.trim() || undefined,
        author: authorName,
        body,
        authorIndentMode,
        date: new Date().toISOString(),
        viewCount: 0,
        commentCount: 0,
        voteCount: 0,
        voteSum: 0,
      },checkOnly);

      if (!result.ok) {
        if (result.rejected && !uncertain && !local.current?.sending) {
          await local.rejected();
          pending.current = undefined;
        }
        setUncertain(!!pending.current);
        setFormMessage({ type: 'error', text: result.message });
        setIsSubmitting(false);
        return;
      }

      pending.current = undefined; setUncertain(false);
      if (result.notice) {
        window.alert(result.notice);
      }

      try { markCooldown(LAST_POST_KEY); } catch { /* The post has already succeeded. */ }
      if (!await local.clear(true)) window.alert('投稿は完了しましたが端末に下書きが残っています。再投稿しないでください。');
      onComplete();
    } catch {
      setUncertain(!!pending.current);
      setFormMessage({ type: 'error', text: '投稿中にエラーが発生しました。入力内容は保持されています。' });
      setIsSubmitting(false);
    }
    finally { inFlight.current = false; }
  };

  const clearForm = () => {
    pending.current=undefined; setUncertain(false);

    setTitle('');
    setDescription('');
    setAuthorMessage('');
    setName('');
    setBaseline(''); setBody('');
    setHint('');
    setAuthorIndentMode('none');
    setFieldErrors({});
    setMode('input');
  };

  const handleClear = async () => {
    const hasContent = Boolean(
      title || description || authorMessage || name || body || authorIndentMode !== 'none',
    );
    if ((hasContent || local.current) && !window.confirm(local.disabled ? '入力欄を消去しますか？以前の保存分は残ります。' : '入力中の内容を消去しますか？下書きも消えます。')) return;
    setClearing(true);
    if (await local.clear(false)) { clearForm(); setFormMessage(null); }
    setClearing(false);
  };

  const handleSubmitClick = () => {
    if (local.blocked) return;
    let remainSec: number;
    try { remainSec = getCooldownRemainSec(LAST_POST_KEY); }
    catch { setFormMessage({ type: 'error', text: '投稿間隔を確認できません。原稿を手元に保存してください。' }); return; }
    if (remainSec > 0) {
      setFormMessage({ type: 'error', text: cooldownErrorText(remainSec) });
      return;
    }
    if (!validate()) return;
    if (!window.confirm(local.temporary ? '一時編集中です。端末に保存されません。この内容で投稿しますか？' : '投稿後の編集・削除はできません。この内容で投稿しますか？')) return;
    void handleSubmit();
  };

  // Group only successful acknowledgements. All guards still use local.status.
  const [writing,setWriting] = useState(false);
  React.useEffect(() => {
    if (local.status !== 'saved') {
      setWriting(local.status === 'saving');
      return;
    }
    if (!writing) return;
    const timer = window.setTimeout(() => setWriting(false), 500);
    return () => window.clearTimeout(timer);
  }, [local.status, local.current?.updated, writing]);
  if (local.status === 'loading') return <div data-route-pending=""><DelayedNotice pending={!local.delayed}><p role="status">{local.delayed ? '下書きを確認中… まもなく一時編集に切り替えます。' : '下書きを確認中…'}</p></DelayedNotice></div>;
  const notice = writing && local.status === 'saved' ? 'saving' : local.status;
  return (
    <div className="post-form">
      <div className="post-form-header">
        <a
          href={BASE_PATH + '/'}
          className="post-form-back"
          onClick={(e) => { e.preventDefault(); void local.leave().then(ok => { if (ok) navigate('/'); }); }}
        >
          戻る
        </a>
        <h1 className="section-title" tabIndex={-1}><span aria-hidden="true">■ </span>新規投稿</h1>
      </div>

      {mode==='input' && <p className="post-intro">空の投稿欄では「原稿を読み込む」からJSONでタイトルや作者情報も取り込めます。本文の貼り付けもできます。投稿前にプレビューで確認してください。
        <a href="https://imagawatatsuya.github.io/ari-preview-editor/" target="_blank" rel="noopener noreferrer">執筆用エディタを開く</a></p>}
      {formMessage && (
        <div
          className={`form-message form-message--${formMessage.type}`}
          role={formMessage.type === 'error' ? 'alert' : 'status'}
          aria-atomic="true"
        >
          {formMessage.text}
        </div>
      )}

      <div className="draft-storage">
        <span role={notice==='failed'||notice==='conflict'?'alert':'status'} aria-atomic="true" aria-live={notice==='saving'?'off':undefined}>{{
          empty: '', saving: '端末に保存中…', saved: 'この端末に保存済み（このブラウザ） ' + (local.current ? new Date(local.current.updated).toLocaleTimeString() : ''),
          private: '端末への保存はオフです', failed: 'この端末に保存できません。閉じる前に「原稿一式（JSON）」で保存してください。',
          conflict: '別のタブで変更されました。手元の原稿を上書きせずに残せます。',
        }[notice]}</span>
        {local.temporary && <p>一時編集中です。入力は画面を閉じると失われます。</p>}
        {uncertain && <p role="alert">前の投稿結果が未確認です。同じ内容だけ再試行できます。
          <button type="button" className="classic-button" disabled={local.blocked || pending.current?.content!==JSON.stringify(fields)}
            onClick={()=>void handleSubmit(true)}>再送せず公開を確認</button>
          <button type="button" className="classic-button" disabled={isSubmitting} onClick={()=>{
            if (window.confirm('公開済み作品を確認しましたか？変更した内容は別の投稿になります。')) {
              pending.current=undefined; setUncertain(false); setFormMessage(null);
            }
          }}>結果を確認した</button></p>}
        {local.notice && <p>{local.notice}</p>}
        <fieldset disabled={isSubmitting || clearing || local.switching}>
          {local.status === 'failed' && <button type="button" disabled={local.disabled} className="classic-button" onClick={() => local.save()}>再試行</button>}
          {local.status === 'conflict' && (local.disabled ? <p>保存を再開し、最新版を確認してください。</p> : <>
            <button type="button" className="classic-button" onClick={() => local.save(true)}>別の原稿として保存</button>
            {local.other && <details><summary>変更内容を比較</summary>
              <div className="draft-diff">{[fields,local.other.fields].map((entry,i)=><div key={i}>
                <strong>{i ? '端末の保存版' : '現在の入力'}</strong>
                <pre>{[entry.title,entry.description,entry.name,entry.authorMessage,entry.authorIndentMode,entry.body].join('\n')}</pre>
              </div>)}</div>
              <button type="button" className="classic-button" onClick={()=>void local.choose(local.other!)}>最新版を開く</button>
            </details>}
          </>)}
          {(local.status==="failed"||local.status==="conflict"||mode==="preview")&&<FileExports compact draft={portableDraft(fields)}/>}
          {mode==='input' && !local.current && !local.blocked && !uncertain && !local.temporary &&
            (local.status==='empty'||local.status==='private') && !title&&!body&&!description&&!authorMessage&&!name &&
            <FileInput limited draft={portableDraft(fields)} notice={local.disabled?'この画面だけに読み込みます。':'このブラウザの下書きに保存します。'} apply={next=>{
              setTitle(next.title);setName(next.author);setDescription(next.subtitle);setAuthorMessage(next.authorMessage);
              setAuthorIndentMode(next.authorIndentMode);setBody(next.content);setFieldErrors({});setHint('');
              requestAnimationFrame(()=>area.current?.focus());
            }}/>}

          <label title="既に保存した下書きは消えません"><input type="checkbox" checked={local.disabled} onChange={e => void local.toggle(e.target.checked)} />この端末に保存しない</label>
          {!local.disabled && local.damaged.length > 0 && <details>
            <summary>読み込めない下書きが{local.damaged.length}件あります。元のデータは残しています。</summary>
            {local.damaged.map((copy,i) => <div key={i}>{i+1}　{copy ? <>
              {copy.title || '無題'}（本文 {copy.body.length}文字）
              <button type="button" className="classic-button" onClick={() => downloadFile(portableDraft(copy),true)}>読める項目をダウンロード</button>
              <button type="button" className="classic-button" onClick={() => void local.rescue(copy)}>別の下書きとして救出</button>
            </> : '読み取れる項目がありません'}</div>)}
          </details>}
          {!local.disabled && local.rows.length > 1 && <details>
            <summary>退避原稿の確認（{local.rows.length}件）</summary>
            {local.rows.map(row => <button type="button" className="classic-button" key={row.id} onClick={() => void local.choose(row)}>
              {row.sending && '【投稿未確認】'}{row.fields.title || '無題'}　{new Date(row.updated).toLocaleString()}
            </button>)}
          </details>}
        </fieldset>
      </div>
      {mode==='preview' && <div className="post-final-note" id="post-final-note">
        <strong>投稿後の編集・削除はできません。</strong> 誤字脱字や個人情報の記載を確認し、原稿はお手元にも保存してください。
      </div>}
      <div className="post-form-toolbar">
          <EditorHelp mode="post" area={area} preview={mode==='preview'} />
      <div className="post-form-tabs" role="tablist" aria-label="投稿モード">
        <button
          type="button"
          role="tab"
          id="post-tab-input"
          aria-selected={mode === 'input'}
          disabled={isSubmitting || clearing || local.switching}
          aria-controls="post-panel-input"
          className={`post-form-tab${mode === 'input' ? ' post-form-tab--active' : ''}`}
          onClick={() => { if (mode === 'preview') returnToEdit(); else setMode('input'); }}
        >
          入力
        </button>
        <button
          type="button"
          role="tab"
          id="post-tab-preview"
          aria-selected={mode === 'preview'}
          disabled={isSubmitting || clearing || local.switching}
          aria-controls="post-panel-preview"
          className={`post-form-tab${mode === 'preview' ? ' post-form-tab--active' : ''}`}
          onClick={switchToPreview}
        >
          プレビュー
        </button>
      </div>
      {mode === 'preview' && <button type="button" className="classic-button post-form-action-primary"
        aria-describedby="post-final-note" onClick={handleSubmitClick} disabled={local.blocked}>{isSubmitting ? '送信中...' : '投稿する'}</button>}
      </div>

      <div
        id="post-panel-input"
        role="tabpanel"
        aria-labelledby="post-tab-input"
        className={`post-form-panel${mode !== 'input' ? ' post-form-panel--hidden' : ''}`}
        hidden={mode !== 'input'}
      >
        <form onSubmit={(e) => { e.preventDefault(); switchToPreview(); }}>
          <fieldset disabled={clearing || isSubmitting || local.switching} className="post-fields">
          <table className="form-table">
            <tbody>
              <tr>
                <td className="form-label">タイトル（必須）</td>
                <td>
                  <input {...manuscriptInput}
                    type="text"
                    aria-label="タイトル"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      if (fieldErrors.title) setFieldErrors((prev) => ({ ...prev, title: undefined }));
                    }}
                    maxLength={MAX_TITLE}
                    style={{ width: '100%' }}
                    aria-invalid={!!fieldErrors.title}
                    aria-describedby={fieldErrors.title ? 'post-error-title' : 'post-count-title'}
                    aria-required="true"
                  />
                  {fieldErrors.title && (
                    <div id="post-error-title" className="form-field-error">{fieldErrors.title}</div>
                  )}
                  <div id="post-count-title"><CharCount value={title} max={MAX_TITLE} /></div>
                </td>
              </tr>

              <tr>
                <td className="form-label">名前</td>
                <td>
                  <input {...manuscriptInput}
                    type="text"
                    aria-label="名前"
                    aria-invalid={isReserved}
                    aria-describedby={isReserved ? "post-error-name" : undefined}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={MAX_NAME}
                    placeholder="名無し"
                    style={{ width: '100%' }}
                  />
                  {isReserved && <div id="post-error-name" role="alert">「管理人」は管理者専用の名前です。</div>}
                  <CharCount value={name} max={MAX_NAME} />
                </td>
              </tr>
              <tr><td colSpan={2}>
                <details className="post-optional" open={!!(description || authorMessage) || undefined}>
                  <summary>副題・作者からのメッセージ（任意）</summary>
                  <table style={{width:'100%'}}><tbody>
              <tr>
                <td className="form-label">副題</td>
                <td>
                  <input {...manuscriptInput}
                    type="text"
                    aria-label="副題"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    maxLength={MAX_DESCRIPTION}
                    placeholder="作品ページ上部に表示される副題（任意）"
                    style={{ width: '100%' }}
                  />
                  <CharCount value={description} max={MAX_DESCRIPTION} />
                </td>
              </tr>
              <tr>
                <td className="form-label">作者からのメッセージ</td>
                <td>
                  <textarea {...manuscriptInput}
                    aria-label="作者からのメッセージ"
                    value={authorMessage}
                    onChange={(e) => setAuthorMessage(e.target.value)}
                    maxLength={MAX_AUTHOR_MESSAGE}
                    placeholder="作品ページ下部に表示される作者からのメッセージ（任意）"
                    style={{ minHeight: 90 }}
                  />
                  <CharCount value={authorMessage} max={MAX_AUTHOR_MESSAGE} />
                </td>
              </tr>
                  </tbody></table>
                </details>
              </td></tr>
              <tr>
                <td className="form-label">字下げ</td>
                <td>
                  <AuthorIndentModeControl
                    mode={authorIndentMode}
                    onChange={setAuthorIndentMode}
                    name="post-author-indent-mode-input"
                    note="読者の表示設定とは別に保存されます。二字以上を含む手動空白は常に保持されます。"
                  />
                </td>
              </tr>
              <tr>
                <td className="form-label">本文（必須）</td>
                <td>
                  <AnnotationTools area={area} apply={applyRevision} hint={hint} setHint={setHint}>
                  <ManuscriptEditor baseline={baseline} ref={editor} area={area} value={body} apply={applyRevision} setHint={setHint}>
                  <textarea {...manuscriptInput}
                    ref={area}
                    aria-label="本文"
                    value={body}
                    onChange={(e) => {
                      setBody(e.target.value);
                      setHint('');
                      if (fieldErrors.body) setFieldErrors((prev) => ({ ...prev, body: undefined }));
                    }}
                    maxLength={MAX_BODY}
                    style={{ minHeight: 280 }}
                    aria-invalid={!!fieldErrors.body}
                    aria-describedby={fieldErrors.body ? 'post-error-body' : 'annotation-hint post-count-body'}
                    aria-required="true"
                  />
                  </ManuscriptEditor>
                  {mode==="input"&&local.status!=="failed"&&local.status!=="conflict"&&<FileExports compact draft={portableDraft(fields)}/>}
                  {fieldErrors.body && (
                    <div id="post-error-body" className="form-field-error">{fieldErrors.body}</div>
                  )}
                  <div id="post-count-body" className="post-form-stats">
                    <span>文字数: {countBodyCharacters(countedBody).toLocaleString()}（空白・改行除く）</span>
                    <span>入力: {body.length.toLocaleString()} / {MAX_BODY.toLocaleString()}</span>
                    {livePageCount && <span>原稿用紙: {livePageCount}</span>}
                  </div>
                  </AnnotationTools>
                </td>
              </tr>
            </tbody>
          </table>
          </fieldset>
        </form>

        <div className="post-form-note">
          ※ タイトルと本文は必須です。投稿はプレビュー画面から行います。
          <br />
          ※ HTMLタグは使えません。改行はそのまま保持されます。
          <br />
          ※ 保存がオンのときはこのブラウザに下書きとして自動保存されます。共用端末では他の人にも読めます。
        </div>
      </div>

      <div
        id="post-panel-preview"
        role="tabpanel"
        aria-labelledby="post-tab-preview"
        className={`post-form-panel${mode !== 'preview' ? ' post-form-panel--hidden' : ''}`}
        hidden={mode !== 'preview'}
       >
         <div className="journal-pdf-actions"><JournalPdfButton manuscript={{
           title, author: authorName, description, body, authorMessage,
         }} /></div>
         <AuthorIndentModeControl
           mode={authorIndentMode}
           onChange={setAuthorIndentMode}
           name="post-author-indent-mode-preview"
           note="投稿者の意図を確認するプレビューです。投稿本文は原文のまま保存されます。"
        />
        <table className="article-table">
          <tbody>
            <tr>
              <td className={title.trim() ? 'article-title' : 'article-title article-subtitle-empty'}>
                {title.trim() || '（タイトル未入力）'}
              </td>
            </tr>
            {previewPageCount && (
              <tr>
                <td className="article-page-count">{previewPageCount}</td>
              </tr>
            )}
            {description.trim() && (
              <tr>
                <td className="article-subtitle">{description.trim()}</td>
              </tr>
            )}
            <tr>
              <td className="article-body">
                <FootnoteRenderer
                  preview
                  previewPosition={previewReturn.previewPosition}
                  onPreviewEdit={isSubmitting ? undefined : returnToEdit}
                  onEditNote={isSubmitting ? undefined : target => applyRevision(editPreviewNote(area.current?.value ?? body, target))}
                  content={body}
                  indentMode="author"
                  authorIndentMode={authorIndentMode}
                  footnoteMode={footnoteMode}
                  formatBody={formatReaderBody}
                />
              </td>
            </tr>
          </tbody>
        </table>

        <div className="article-date" style={{ textAlign: 'right' }}>{previewDate} 公開（予定）</div>

        <div className="post-form-author">
          <div>
            <b>■作者</b>
            <div style={{ marginLeft: '3%' }}>{authorName}</div>
          </div>
          {authorMessage.trim() && (
            <div style={{ marginTop: 8 }}>
              <b>■メッセージ</b>
              <div style={{ marginLeft: '3%', whiteSpace: 'pre-wrap' }}>{authorMessage.trim()}</div>
            </div>
          )}
        </div>
      </div>

      {mode === 'input' && <NearbyPreview area={area} pointer={previewReturn.pointer} disabled={isSubmitting || clearing || local.switching} onPreview={switchToPreview} />}
      {mode === 'preview' && <PreviewReturnButton footer disabled={isSubmitting || clearing || local.switching} onReturn={() => returnToEdit()} />}

      <div className="post-form-actions">
        {mode === 'input' ? (
          <button type="button" className="classic-button post-form-action-primary" onClick={switchToPreview}>
            プレビュー
          </button>
        ) : null}
        {mode === 'input' && <button type="button" className="classic-button" disabled={isSubmitting || clearing || local.switching} onClick={handleClear}>
          クリア
        </button>}
      </div>
    </div>
  );
};
