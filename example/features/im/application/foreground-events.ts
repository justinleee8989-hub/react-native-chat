type StateSubscription = { remove: () => void }
type NativeAppState = {
  currentState?: string | null
  addEventListener: (event: 'change', listener: (state: string) => void) => StateSubscription
}
type EventTargetLike = {
  addEventListener: (event: string, listener: () => void) => void
  removeEventListener: (event: string, listener: () => void) => void
}
type VisibilityDocument = EventTargetLike & {
  visibilityState: string
  hasFocus?: () => boolean
}

/** `onResume` is told how long the app was away, in ms. */
function activeStateObserver (initiallyActive: boolean, onResume: (away: number) => void) {
  let active = initiallyActive
  let left = 0
  return (nextActive: boolean) => {
    const resumed = !active && nextActive
    if (active && !nextActive)
      left = Date.now()
    active = nextActive
    if (resumed)
      onResume(left ? Date.now() - left : 0)
  }
}

export function watchNativeForeground (appState: NativeAppState, onResume: (away: number) => void) {
  const update = activeStateObserver(appState.currentState === 'active', onResume)
  const subscription = appState.addEventListener('change', state => update(state === 'active'))
  return () => subscription.remove()
}

export function watchWebForeground (
  document: VisibilityDocument,
  window: EventTargetLike,
  onResume: (away: number) => void
) {
  const visible = () => document.visibilityState === 'visible'
  const hasFocus = () => document.hasFocus?.() ?? true
  const update = activeStateObserver(visible() && hasFocus(), onResume)
  const onVisibilityChange = () => update(visible() && hasFocus())
  const onFocus = () => update(visible())
  const onBlur = () => update(false)

  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('focus', onFocus)
  window.addEventListener('blur', onBlur)
  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('focus', onFocus)
    window.removeEventListener('blur', onBlur)
  }
}
