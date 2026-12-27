// Included verbatim in the offline kit (minus export keywords).
export const snapshotFields = ['novels','comments','admin_users','auth_ids','history','drafts','revisions','key_checks','operations','correction_backups'];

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
        !Number.isFinite(Date.parse(data.created)) || Object.keys(data.counts).length !== snapshotFields.length)
      throw Error();
  }
  if (Object.keys(data).length !== snapshotFields.length + (legacy ? 1 : 4) ||
      data.security_health !== true || snapshotFields.some(key =>
        !Array.isArray(data[key]) || (!legacy && data[key].length !== data.counts[key]))) throw Error();
  return {data, legacy};
}

export function compareGenerations(current, previous) {
  if (current.legacy || previous.legacy || previous.data.generation === current.data.generation ||
      Date.parse(previous.data.created) >= Date.parse(current.data.created)) throw Error();
  return snapshotFields.filter(key => current.data.counts[key] < previous.data.counts[key]);
}
