import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatHandle } from '@kesha-antonov/react-native-chat'
import { ensureMessageLoaded, reportError } from '../application/store'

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
    const timer = setTimeout(() => {
      const scroll = chatRef.current?.scrollToMessage(located.messageID, { animated: true, isHighlighted: true })
      void Promise.resolve(scroll).finally(() => {
        if (active)
          setIsLocatingMessage(false)
      })
    }, 250)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [located])

  return { chatRef, locating, isLocatingMessage, requestLocation }
}
