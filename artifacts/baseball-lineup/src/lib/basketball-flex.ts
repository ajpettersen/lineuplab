/** "1:30" or "1.5" → 1.5 minutes; null if it isn't a time. */
export function parseMinutes(text: string): number | null {
  const t = text.trim();
  const clock = /^(\d{0,2}):([0-5]\d)$/.exec(t);
  if (clock) return Number(clock[1] || 0) + Number(clock[2]) / 60;
  return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
}
