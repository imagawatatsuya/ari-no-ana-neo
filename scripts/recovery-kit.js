// Runs exclusively in the offline operator file built by build-recovery-kit.mjs.
(() => {
  const $ = id => document.getElementById(id);
  const sql = __TEMPLATE__;
  const links = [];
  const download = (name,text,label) => {
    const a = document.createElement('a');
    links.push(a.href = URL.createObjectURL(new Blob([text],{type:'application/octet-stream'})));
    a.download = name;
    a.textContent = label;
    $('files').append(a);
  };
  async function run(create) {
    const passphrase = $('pass').value;
    const repeated = $('again').value;
    $('pass').value = $('again').value = '';
    if (create && (passphrase.trim().length < 16 || repeated !== passphrase)) {
      $('result').textContent = '16文字以上で同じパスフレーズを入力してください。';
      return;
    }
    $('check').disabled = $('create').disabled = true;
    $('result').textContent = '処理中…';
    try {
      const armoredKey = create ? (await openpgp.generateKey({
        type:'rsa',rsaBits:3072,userIDs:[{name:'Ari Recovery'}],passphrase
      })).privateKey : await $('key').files[0].text();
      const locked = await openpgp.readPrivateKey({armoredKey});
      if (locked.isDecrypted()) throw Error();
      const privateKey = await openpgp.decryptKey({privateKey:locked,passphrase});
      const pub = privateKey.toPublic();
      const id = pub.getFingerprint();
      const file = !create && $('backup').files[0];
      const sample = crypto.randomUUID();
      const bytes = file ? new Uint8Array(await file.arrayBuffer()) : await openpgp.encrypt({
        message:await openpgp.createMessage({text:sample}),encryptionKeys:pub,format:'binary'
      });
      const {data} = await openpgp.decrypt({message:await openpgp.readMessage({binaryMessage:bytes}),decryptionKeys:privateKey});
      let info = '鍵の確認成功';
      if (file) {
        const b = JSON.parse(data);
        const fields = ['novels','comments','admin_users','auth_ids','history','drafts','revisions','key_checks','operations','correction_backups'];
        if (b.security_health !== true || fields.some(k=>!Array.isArray(b[k]))) throw Error();
        info = '復号成功　作品 '+b.novels.length+' 件、感想 '+b.comments.length+' 件。DB復元試験は別途必要です。';
      } else if (data !== sample) throw Error();
      if (create) {
        download(id+'-private.asc',armoredKey,'① 秘密鍵を隔離先に保存（持ち出し禁止）');
        download(id+'-public.asc',pub.armor(),'② 公開鍵を保存');
        download(id+'.sql',sql.replace('__PUBLIC_KEY__',()=>pub.armor().trim()),'③ 取得用SQLを保存（開発PCにはこれだけ渡す）');
        $('create').disabled = true;
      }
      $('result').textContent = info+'　指紋 '+id;
    } catch {
      $('result').textContent = '確認できません。元の鍵とバックアップを残し、入力とファイルを確認してください。';
    } finally {
      $('check').disabled = false;
      $('create').disabled = links.length > 0;
    }
  }
  $('create').onclick = () => run(true);
  $('check').onclick = () => run(false);
  $('result').textContent = '準備完了';
})();
