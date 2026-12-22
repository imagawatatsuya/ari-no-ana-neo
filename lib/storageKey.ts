export function scopedStorageKey(key: string, development = import.meta.env?.DEV && import.meta.env?.MODE === 'ryuseigai-dev'): string {
  return development ? `ryuseigai-dev:${key}` : key;
}
