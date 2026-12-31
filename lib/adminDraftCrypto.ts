import * as openpgp from 'openpgp';
import type { AuthorIndentMode } from '../types';

export type DraftFields = import('./authorProfile').Profile & {
  title: string; description: string; authorMessage: string; author: string;
  body: string; authorIndentMode: AuthorIndentMode;
};
export const emptyDraft = (): DraftFields => ({
  title: '', description: '', authorMessage: '', author: '', body: '', authorIndentMode: 'none',
});

export async function sealDraft(value: unknown, password: string, context: string) {
  if (!password || !globalThis.crypto?.subtle) throw new Error('暗号化を利用できません。');
  return await openpgp.encrypt({
    message: await openpgp.createMessage({ text: JSON.stringify({ context, value }) }),
    passwords: [password], format: 'armored',
  });
}

export async function sealManaged(value:unknown,key:string,context:string) {
  return 'ari2:'+await sealDraft(value,key,context);
}

export async function unsealDraft<T>(ciphertext: string, password: string, context: string, maxDecompressedMessageSize?:number): Promise<T> {
  const message = await openpgp.readMessage({ armoredMessage: ciphertext.replace(/^ari2:/,"") });
  const { data } = await openpgp.decrypt({ message, passwords: [password], format: 'utf8', config:maxDecompressedMessageSize ? {maxDecompressedMessageSize} : {} });
  const result = JSON.parse(data) as { context: string; value: T };
  if (result.context !== context) throw new Error('原稿の識別情報が一致しません。');
  return result.value;
}
