import { Key, useEffect, useState } from 'react'

/** How long after the draw distance grows the list works its rows out again: the chat has settled. */
const SETTLE_MS = 600

/**
 * The `dataVersion` to hand Legend List so a larger `drawDistance` takes effect without a scroll.
 *
 * Legend List reads `drawDistance` only when it next works out which rows to render - on a scroll
 * or a data change - and prewarms the full distance only once, when it first becomes ready. An
 * app that opens a chat with a small distance (only the screen, so the chat opens sooner) and
 * grows it once the chat is up got none of the extra rows until the user scrolled: the first fast
 * fling then built two screens of rows mid-fling, and the screen went blank for about 0.2s
 * (Android, 2026-12-10). Changing `dataVersion` makes the list work its rows out again, keeping
 * every row it has (the rows' keys and data are unchanged).
 *
 * Done a little after the distance grows: done at once, right as a chat first opened after the app
 * was installed, the rows above the screen were measured while the chat was still settling and the
 * iPhone showed the content a few rows off for a frame.
 */
export function useDrawDistanceVersion (drawDistance: number | undefined, dataVersion: Key | undefined): Key | undefined {
  const [grown, setGrown] = useState({ drawDistance, count: 0 })
  const [applied, setApplied] = useState(0)
  if (grown.drawDistance !== drawDistance) {
    const next = drawDistance ?? 0
    const previous = grown.drawDistance ?? 0
    setGrown({ drawDistance, count: next > previous ? grown.count + 1 : grown.count })
  }
  useEffect(() => {
    if (grown.count === applied)
      return
    const timer = setTimeout(() => setApplied(grown.count), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [grown.count, applied])
  return applied === 0 ? dataVersion : `${String(dataVersion ?? '')}:draw${applied}`
}
