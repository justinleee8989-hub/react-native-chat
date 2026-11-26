/** A count as an unread or pending badge says it: past 99 it is 99+, so the badge keeps its size. */
export function badgeCount (count: number) {
  return count > 99 ? '99+' : String(count)
}
