import { useSyncExternalStore } from 'react'

/**
 * One value that screens follow: set it from anywhere, read it with `useValue()` in a component.
 * A server render (web) sees the initial value.
 */
export function valueStore<T> (initial: T) {
  let value = initial
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  const get = () => value
  return {
    get,
    set (next: T) {
      if (Object.is(next, value))
        return
      value = next
      listeners.forEach(listener => listener())
    },
    useValue: (): T => useSyncExternalStore(subscribe, get, () => initial),
  }
}
