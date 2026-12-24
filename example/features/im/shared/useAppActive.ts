import { useEffect, useState } from 'react'
import { AppState } from 'react-native'

/** Whether the app is on screen and in use: anything else (background, the system over it) counts as away. */
export const isAppActive = (state: string | null | undefined = AppState.currentState) => state === 'active'

/** `isAppActive`, kept current. Not `useInFront`, which is whether the caller's page is the one in front. */
export function useAppActive () {
  const [active, setActive] = useState(() => isAppActive())
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setActive(isAppActive(state)))
    return () => subscription.remove()
  }, [])
  return active
}
