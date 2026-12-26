// Accept smaller server-side page limits, but never report a partial scan as complete.
export async function collectArticles<T extends { id: string; body: string }>(
  page: (offset: number) => Promise<{data: T[] | null; count: number | null}>,
  identities: (offset: number) => Promise<{data: {id: string}[] | null; count: number | null}>
) {
  const rows: T[] = [];
  const seen = new Set<string>();
  let pages = 0;
  let total: number | undefined;
  do {
    pages++;
    const { data, count } = await page(rows.length);
    if (!data || count === null || !Number.isSafeInteger(count) || count < 0 ||
        (total !== undefined && total !== count) || (!data.length && rows.length < count) ||
        rows.length + data.length > count) throw new Error('incomplete');
    total = count;
    for (const row of data) {
      if (!row.id || typeof row.body !== 'string' || seen.has(row.id)) throw new Error('inconsistent');
      seen.add(row.id);
      rows.push(row);
    }
  } while (rows.length < total);
  // Offset pagination can miss an item when deletion and insertion balance.
  // Recheck the ordered IDs without fetching the manuscript bodies again.
  if (pages > 1) {
    let offset = 0;
    while (offset < total) {
      const { data, count } = await identities(offset);
      if (count !== total || !data?.length || data.some((r,i) => r.id !== rows[offset+i]?.id))
        throw new Error('changed');
      offset += data.length;
    }
  }
  return rows;
}
