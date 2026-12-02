import { ProductError } from '../../shared/product-error.ts'

interface Capture {
  mediaStreamTrack: { enabled: boolean, stop: () => void }
  stop: () => void
}

/** SDK cleanup may call application listeners. Stop the browser capture as
 * well, even if one of those listeners throws during logout or a failed rekey.
 */
export function stopCallCapture (track: Capture) {
  track.mediaStreamTrack.enabled = false
  try {
    track.stop()
  } catch {} finally {
    try {
      track.mediaStreamTrack.stop()
    } catch {}
  }
}

interface PublishedCapture extends Capture {
  sender?: { track: Capture['mediaStreamTrack'] | null }
  pauseUpstream: () => Promise<void>
  resumeUpstream: () => Promise<void>
}

/** Detach the source without retiring its encrypted sender or renegotiating. */
export async function pauseCallCapture (track: PublishedCapture) {
  track.mediaStreamTrack.enabled = false
  const sender = track.sender
  if (!sender || (sender.track !== null && sender.track !== track.mediaStreamTrack))
    throw new ProductError('e2ee.callUnavailable')
  await track.pauseUpstream()
  if (track.sender !== sender || sender.track !== null)
    throw new ProductError('e2ee.callUnavailable')
}

/** The caller has acknowledged the new key before reattaching disabled capture. */
export async function resumeCallCapture (track: PublishedCapture, current: () => boolean) {
  if (!current())
    return
  const sender = track.sender
  if (!sender)
    throw new ProductError('e2ee.callUnavailable')
  await track.resumeUpstream()
  if (!current())
    return
  if (track.sender !== sender || sender.track !== track.mediaStreamTrack)
    throw new ProductError('e2ee.callUnavailable')
  track.mediaStreamTrack.enabled = true
}
