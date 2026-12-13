import { useEffect, useLayoutEffect, useRef } from 'react'
import type { rememberedValue } from './remembered'

/**
 * Fills a page from what `remembered` saved on the device, when memory had nothing at mount (the
 * first visit after a cold start): `apply` gets it once read. A refresh that finished meanwhile is
 * what `load` returns then, so nothing older replaces it.
 */
export function useRememberedLoad<T> (remembered: ReturnType<typeof rememberedValue<T>>, account: string, apply: (value: T) => void) {
  const latest = useRef(apply)
  useLayoutEffect(() => {
    latest.current = apply
  })
  useEffect(() => {
    if (!account || remembered.get(account) !== undefined)
      return
    let mounted = true
    void remembered.load(account).then(value => {
      if (mounted && value !== undefined)
        latest.current(value)
    })
    return () => {
      mounted = false
    }
  }, [remembered, account])
}
