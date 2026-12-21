/** Short random ids. crypto.randomUUID is used when present. */
export function newId(prefix = ''): string {
  const c: Crypto | undefined = (globalThis as { crypto?: Crypto }).crypto;
  const raw =
    c && 'randomUUID' in c
      ? c.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  return prefix ? `${prefix}_${raw}` : raw;
}
