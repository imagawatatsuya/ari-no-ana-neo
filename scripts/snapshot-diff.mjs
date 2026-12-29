// Aggregate only. Never include IDs, plaintext or ciphertext in reports.
const identity = {
  editions:['novel_id','num'],keyring:['owner_id'],legacy_copies:['owner_id','kind','source_id'],
  novels:['id'], comments:['id'], admin_users:['user_id'], drafts:['id'],
  key_checks:['owner_id'], revisions:['draft_id','revision'],
  operations:['owner_id','operation_id'], correction_backups:['owner_id','operation_id'],
  article_events:['owner_id','operation_id','novel_id'],
};
function index(table, rows) {
  const keys = identity[table];
  const result = new Map();
  for (const row of rows) {
    const parts = keys ? keys.map(k => row[k]) : [row];
    if (parts.some(x => x == null)) throw Error();
    const id = JSON.stringify(parts);
    if (result.has(id)) throw Error();
    result.set(id, row);
  }
  return result;
}
function stable(table,row) {
  if (table==='article_events') row={after_revision:null,after_hidden:null,after_archive:null,after_trash:null,batch_size:null,...row};
  if (table==='novels') {
    const {view_count, ...other}=row;
    row={revision:1,trashed_at:null,...other};
  }
  return typeof row==='string' ? row : JSON.stringify(Object.entries(row).sort(([a],[b])=>a.localeCompare(b)));
}

export function snapshotDiff(before, after) {
  const report = {};
  for (const table of [...Object.keys(identity),'auth_ids','history']) {
    const old=index(table,before[table] ?? []), next=index(table,after[table] ?? []);
    const delta = {added:0,missing:0,changed:0,rollback:0,visibility:0};
    for (const [id,row] of old) {
      if (!next.has(id)) { delta.missing++; continue; }
      const now=next.get(id);
      if (stable(table,row)===stable(table,now)) continue;
      delta.changed++;
      if (now.revision < (row.revision ?? 1)) delta.rollback++;
      if (table==='novels' && (row.is_hidden!==now.is_hidden || row.is_ryuseigai!==now.is_ryuseigai ||
          (row.trashed_at ?? null)!==(now.trashed_at ?? null))) delta.visibility++;
    }
    for (const id of next.keys()) if (!old.has(id)) delta.added++;
    if (delta.added || delta.changed || delta.missing) report[table]=delta;
  }
  return report;
}
export function needsReview(report, migration=false) {
  return Object.entries(report).some(([table,d]) => d.missing || d.changed ||
    (d.added && (['admin_users','auth_ids'].includes(table) || (migration && table!=='history'))));
}
