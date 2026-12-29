// Included verbatim in the offline kit (minus export keywords).
export const snapshotFields = ['novels','comments','admin_users','auth_ids','history','drafts','revisions','key_checks','operations','correction_backups','article_events'];

export async function unpackSnapshot(input) {
  const legacy = !Object.hasOwn(input, 'format');
  let data = input;
  if (!legacy) {
    if (input.format !== 2 || typeof input.payload !== 'string' ||
        Object.keys(input).length !== 3) throw Error();
    const bytes = new TextEncoder().encode(input.payload);
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      b => b.toString(16).padStart(2, '0')).join('');
    if (digest !== input.sha256) throw Error();
    data = JSON.parse(input.payload);
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(data.generation) ||
        !Number.isFinite(Date.parse(data.created)) || !data.counts)
      throw Error();
  }
  const events = Object.hasOwn(data,'article_events');
  if (data.history?.includes('20261230000000_editorial_guardrails') && !events) throw Error();
  const fields = data.history?.includes('20270102000000_managed_manuscripts') ? [...snapshotFields,'keyring','legacy_copies'] : events ? snapshotFields : snapshotFields.slice(0,-1);
  if(data.history?.includes('20270103000000_public_editions'))fields.push('editions');
  if ((!legacy && Object.keys(data.counts).length !== fields.length) || Object.keys(data).length !== fields.length + (legacy ? 1 : 4) ||
      data.security_health !== true || fields.some(key =>
        !Array.isArray(data[key]) || (!legacy && data[key].length !== data.counts[key]))) throw Error();
  return {data, legacy};
}

export function compareGenerations(current, previous) {
  if (current.legacy || previous.legacy || previous.data.generation === current.data.generation ||
      Date.parse(previous.data.created) >= Date.parse(current.data.created)) throw Error();
  return [...snapshotFields,"keyring","legacy_copies","editions"].filter(key => (current.data.counts[key] ?? -1) < previous.data.counts[key]);
}
