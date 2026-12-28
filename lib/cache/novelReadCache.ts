// Keep only revision counters. Article bodies and comments stay in the active view.
let authGeneration = 0;
const revisions = new Map<string, number>();
export const novelReadCacheRevision = (id: string): string => `${authGeneration}:${revisions.get(id) ?? 0}`;

export function evictNovelReadCache(id: string): void {
  revisions.set(id, (revisions.get(id) ?? 0) + 1);
}

export function clearNovelReadCache(): void {
  authGeneration += 1;
  revisions.clear();
}
