// Optional local interoperability check. Pass the aozora-wasm directory.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = process.argv[2];
if (!root) throw new Error('Pass the aozora-wasm directory');
const wasm = fs.readFileSync(path.join(root, 'browser/aozora_wasm.wasm'));
const { instance } = await WebAssembly.instantiate(wasm);
const e = instance.exports;
const request = JSON.parse(fs.readFileSync(path.join(root, 'fixture/w5-headings-request.json'), 'utf8'));
request.request.manuscriptTextUtf8 = [
  '試験', '作者', '', '［＃大見出し］第一章［＃大見出し終わり］',
  '［＃中見出し］節［＃中見出し終わり］', '［＃小見出し］小節［＃小見出し終わり］',
  '｜漢字《かんじ》［＃傍点］重要［＃傍点終わり］［＃太字］太字［＃太字終わり］［＃取消線］取消［＃取消線終わり］',
].join('\n');
const bytes = new TextEncoder().encode(JSON.stringify(request));
new Uint8Array(e.memory.buffer, 0, bytes.length).set(bytes);
const length = e.backend_convert(0, bytes.length);
const envelope = JSON.parse(new TextDecoder().decode(new Uint8Array(e.memory.buffer, e.backend_output_ptr(), length)));
assert.equal(envelope.result.status, 'SUCCEEDED');
const epub = Buffer.from(envelope.result.artifacts[0].bytes, 'base64').toString('utf8');
for (const marker of ['chap1', 'chap2', 'chap3', 'sesame', 'b', 'strike']) {
  assert.ok(epub.includes('class="' + marker + '"'), 'Missing ' + marker);
}
assert.ok(epub.includes('<ruby>'));
console.log('Aozora WASM: headings, ruby, emphasis, bold and strike verified');
