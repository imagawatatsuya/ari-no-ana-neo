import { emptyDraft, sealDraft, unsealDraft, type DraftFields } from './adminDraftCrypto';
import { isAuthorIndentMode } from '../types';

const context = (owner:string) => JSON.stringify(['ari-admin-rescue-v1',owner]);
export const rescueLimit = 8 * 1024 * 1024;

export async function exportRescue(fields:DraftFields, owner:string, secret:string) {
  const encrypted=await sealDraft(fields,secret,context(owner));
  if (new Blob([encrypted]).size>rescueLimit) throw Error();
  return encrypted;
}

export async function importRescue(encrypted:string, owner:string, secret:string) {
  if (encrypted.length>rescueLimit || !encrypted.startsWith('-----BEGIN PGP MESSAGE-----')) throw Error();
  const fields=await unsealDraft<DraftFields>(encrypted,secret,context(owner),rescueLimit);
  if (!fields || !isAuthorIndentMode(fields.authorIndentMode) ||
      Object.keys(fields).some(k=>!Object.keys(emptyDraft()).includes(k) && !['xHandle','xUrl'].includes(k)) ||
      Object.values(fields).some(v=>typeof v!=='string') ||
      !Object.keys(emptyDraft()).every(k=>typeof fields[k as keyof DraftFields]==='string')) throw Error();
  return fields;
}
