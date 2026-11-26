import { useCallback, useEffect, useRef, useState } from 'react'
import { connectionStatus, offlineStatus } from '../application/connection-status'
import { useT } from '../i18n'
import { errorMessage } from './error-message'
import { isProductError, ProductError } from './product-error'

export type TaskOptions = {
  /** No spinner over what the page already shows: a refresh it made by itself. Implies `background`. */
  quiet?: boolean
  /**
   * The page loads by itself, nobody asked for it: while the server cannot be reached its failure
   * is not said (the header says 未连接) and it runs again once the server answers (`ProductPage`).
   * A failure of what the user did is always said.
   */
  background?: boolean
}

export function useTask () {
  const [busy, setBusy] = useState(false)
  const tr = useT()
  // The failure itself, put into words on each render, so it follows a change of language.
  const [failure, setFailure] = useState<unknown>()
  const [hasSucceeded, setHasSucceeded] = useState(false)
  // A quiet run is still `busy` (controls wait, directory events hold their refresh), but the page
  // floats no spinner over what it already shows: a refresh it made by itself, on a visit or a change.
  const [quiet, setQuiet] = useState(false)
  const [background, setBackground] = useState(false)
  const alive = useRef(false)
  const running = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const run = useCallback(async (work: (current: () => boolean) => Promise<void>, options?: TaskOptions) => {
    if (running.current)
      return
    running.current = true
    setQuiet(!!options?.quiet)
    setBackground(!!(options?.quiet || options?.background))
    setBusy(true)
    setFailure(undefined)
    try {
      await work(() => alive.current)
      if (alive.current)
        setHasSucceeded(true)
    } catch (reason) {
      // Offline nearly every request fails, mostly with a generic SDK error (操作失败): it is said
      // as the want of the server, as the app's global errors are (`reportError`). A failure the
      // app words itself is not the connection's, and is said as it is.
      if (alive.current)
        setFailure(connectionStatus() === offlineStatus && !isProductError(reason) ? new ProductError('status.offline') : reason ?? new Error())
    }
    running.current = false
    if (alive.current)
      setBusy(false)
  }, [])
  const error = errorMessage(failure, tr)
  return { busy, spinning: busy && !quiet, error, backgroundError: !!error && background, run, hasSucceeded }
}
