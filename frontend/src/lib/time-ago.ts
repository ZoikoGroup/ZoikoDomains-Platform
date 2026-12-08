/** "Just now", "5 minutes ago", "3 hours ago", "2 days ago"; older than 30 days → date. */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const sec = Math.max(0, Math.floor((now - ts) / 1000));
  if (sec < 60) return 'Just now';
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return plural(min, 'minute');
  const hr = Math.floor(min / 60);
  if (hr < 24) return plural(hr, 'hour');
  const day = Math.floor(hr / 24);
  if (day < 30) return plural(day, 'day');
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
