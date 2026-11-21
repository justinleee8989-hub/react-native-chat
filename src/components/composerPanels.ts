import { createContext, useContext, useEffect } from 'react'

/**
 * Lets the message list close the panels shown in the keyboard's place (the emoji keyboard, or
 * an app's own), so a tap on the chat hides them as it hides the keyboard. Each panel adds its
 * closer; the list calls `close` on a tap, which runs them all. A plain mutable store, so neither
 * side re-renders for it.
 */
export interface ComposerPanelsStore {
  close: () => void
  /** Adds a closer; the returned function takes it out again. */
  addCloser: (closer: () => void) => () => void
}

export const createComposerPanelsStore = (): ComposerPanelsStore => {
  const closers = new Set<() => void>()
  return {
    close: () => closers.forEach(closer => closer()),
    addCloser: closer => {
      closers.add(closer)
      return () => {
        closers.delete(closer)
      }
    },
  }
}

export const ComposerPanelsContext = createContext<ComposerPanelsStore | null>(null)

export const useComposerPanels = () => useContext(ComposerPanelsContext)

/**
 * Closes a panel shown in the keyboard's place when the chat is tapped (not scrolled), as the
 * keyboard is. For an app that shows its own panel there - its own emoji or attachment panel -
 * from a custom input toolbar. `close` may be undefined while there is nothing to close.
 */
export function useCloseOnChatTap (close: (() => void) | undefined) {
  const composerPanels = useComposerPanels()
  useEffect(() => (close && composerPanels ? composerPanels.addCloser(close) : undefined), [composerPanels, close])
}
