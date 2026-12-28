// Only invoked after an explicit request to open an old encrypted copy.
// No form submission, username, persistent state or password-manager login fields.
export function legacyRecovery<T>(read:(secret:string)=>Promise<T>):Promise<T>{
  return new Promise((resolve,reject)=>{
    const dialog=document.createElement('dialog');
    const label=document.createElement('label');
    label.textContent='旧形式の復元専用です。作成時のパスフレーズを入力してください。管理者パスワードは入力しないでください。';
    const input=document.createElement('input');
    input.type='password';input.autocomplete='off';
    label.append(input);
    const open=document.createElement('button'),cancel=document.createElement('button');
    open.type=cancel.type='button';
    open.textContent='この控えを復元';cancel.textContent='キャンセル';
    dialog.style.maxWidth='min(26rem,90vw)';
    input.style.display='block';input.style.maxWidth='100%';
    const dispose=()=>{input.value='';dialog.remove();observer.disconnect();};
    const observer=new MutationObserver(()=>{if(!root?.isConnected)dialog.close();});
    const root=document.querySelector('.admin-drafts')??document.querySelector('.admin-layout');
    if(!root){reject(Error());return;}
    observer.observe(document.body,{subtree:true,childList:true});
    dialog.onclose=()=>{dispose();reject(Error('旧形式の復元を中止しました。'));};
    cancel.onclick=()=>dialog.close();
    open.onclick=()=>{
      if(!input.value)return;
      const result=read(input.value);
      dialog.onclose=null;dialog.close();dispose();resolve(result);
    };
    dialog.append(label,open,cancel);root.append(dialog);dialog.showModal();input.focus();
  });
}
