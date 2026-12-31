// Mirror private.reserved_author and private.profile_fields in the v20 migration.
export function reservedAuthor(author: string) {
  const key = author.normalize('NFKC').replace(/[\u0001-\u0020\u007F-\u00A0\u00AD\u034F\u061C\u115F\u1160\u1680\u17B4\u17B5\u180B-\u180F\u2000-\u200F\u2028-\u202F\u205F-\u206F\u2800\u3000\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFFB\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]/gu, '');
  return /^管理人(\(@[A-Za-z0-9_]+\))?$/.test(key);
}

export type Profile = { xHandle?: string; xUrl?: string };
const routes = new Set('i home explore search settings messages notifications login logout signup intent share compose tos privacy account hashtag help about download jobs communities bookmarks lists premium grok'.split(' '));

export function profileFields(handle?: string | null): Profile {
  if (typeof handle !== 'string' || !/^@[A-Za-z0-9_]{1,15}$/.test(handle) || routes.has(handle.slice(1).toLowerCase())) return {};
  return { xHandle: handle, xUrl: 'https://x.com/' + handle.slice(1) };
}
export function profileError({ xHandle = '', xUrl = '' }: Profile) {
  if (xHandle === '' && xUrl === '') return '';
  const expected = profileFields(xHandle).xUrl;
  if (!xHandle) return '保存されたURLに対応するXアカウント名を入力するか、URLを解除してください。';
  if (!expected) return 'Xアカウント名は @ に続けて半角英数字と _ で入力してください（1〜15文字、サイト内の予約パスを除く）。';
  return expected === xUrl ? '' : '保存されたプロフィールURLがXアカウント名と一致しません。名前を確認してURLを再生成してください。';
}
