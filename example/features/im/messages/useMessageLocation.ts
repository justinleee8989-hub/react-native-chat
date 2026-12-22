import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import type { ChatHandle } from '@kesha-antonov/react-native-chat'
import { ensureMessageLoaded, reportError } from '../application/store'

/** How long a browser's jump to a message waits for the rows it brought into view to be measured. */
const SETTLE_MS = 200

/**
 * Load a message's history before asking the list to scroll to it and highlight it. `locating` while
 * the history loads (the notice); `isLocatingMessage` until the list's scroll to it is over too: the
 * chat keeps the list off its end meanwhile, or near the end it went there first.
 */
export function useMessageLocation (id: string, messageID?: string) {
  const chatRef = useRef<ChatHandle>(null)
  const [locating, setLocating] = useState(false)
  const [isLocatingMessage, setIsLocatingMessage] = useState(false)
  const [request, setRequest] = useState<{ messageID: string }>()
  const [located, setLocated] = useState<{ messageID: string }>()
  const requestLocation = useCallback((target: string) => setRequest({ messageID: target }), [])
  useEffect(() => {
    const target = request?.messageID || messageID
    if (!target)
      return
    let active = true
    setLocating(true)
    setIsLocatingMessage(true)
    setLocated(undefined)
    void ensureMessageLoaded(id, target, () => active).then(() => {
      if (active)
        setLocated({ messageID: target })
    }).catch(error => {
      if (active) {
        reportError(error)
        setIsLocatingMessage(false)
      }
    }).finally(() => {
      if (active)
        setLocating(false)
    })
    return () => {
      active = false
    }
  }, [id, messageID, request])
  useEffect(() => {
    if (!located)
      return
    let active = true
    let settle: ReturnType<typeof setTimeout> | undefined
    const timer = setTimeout(() => {
      // In a browser (the web and Mac apps) the jump is instant: the list keeps what is on screen
      // in place with `scrollBy` as rows come into view and get measured, and the first of those
      // stops a smooth scroll, which over a long history left the list near where it started.
      const browser = Platform.OS === 'web'
      const scroll = chatRef.current?.scrollToMessage(located.messageID, { animated: !browser, isHighlighted: true })
      void Promise.resolve(scroll).then(() => browser ? new Promise<void>(resolve => {
        // The jump goes where the rows it passes were guessed to end; measured as they come into
        // view, they moved the message out of it (2026-12-21). Once they are, it goes there again.
        settle = setTimeout(() => {
          if (active)
            void Promise.resolve(chatRef.current?.scrollToMessage(located.messageID, { animated: false })).finally(resolve)
          else
            resolve()
        }, SETTLE_MS)
      }) : undefined).finally(() => {
        if (active)
          setIsLocatingMessage(false)
      })
    }, 250)
    return () => {
      active = false
      clearTimeout(timer)
      clearTimeout(settle)
    }
  }, [located])

  return { chatRef, locating, isLocatingMessage, requestLocation }
}
