import { useSyncExternalStore } from 'react'

/**
 * Temporary timing for "tap a chat → chat on screen" (see example/perf/OPEN_CHAT_PERF.md).
 *
 * Every line is logged as `[open-chat] <stage> +<ms since tap>`, in release builds too
 * (`adb logcat -s ReactNativeJS:V | grep open-chat`). It also reports frames where the JS thread
 * stalled longer than LONG_FRAME_MS during the first WATCH_MS after the tap.
 *
 * Two things are switchable at runtime from the panel on the chat list, so one release build can
 * compare them: when the `<Chat>` mounts (`mountMode`) and the push animation (`animation`).
 * Set ENABLED to false to silence the logs and hide the panel.
 */
export const ENABLED = true
const WATCH_MS = 2000
const LONG_FRAME_MS = 34

// ---- What is being compared ----

/**
 * When the chat screen mounts `<Chat>`:
 * - `immediate`: in the screen's first render, as before (the baseline).
 * - `nextFrame`: the header and background render first, so the native push can start at once;
 *   `<Chat>` mounts one frame later, while the screen slides in.
 * - `afterTransition`: `<Chat>` mounts once the push animation has ended (or after a fallback).
 */
export type MountMode = 'immediate' | 'nextFrame' | 'afterTransition'
/** The push animation of the chat screen (react-native-screens' `animation`). */
export type OpenAnimation = 'default' | 'slide_from_right' | 'fade' | 'none'

export const MOUNT_MODES: MountMode[] = ['nextFrame', 'immediate', 'afterTransition']
export const ANIMATIONS: OpenAnimation[] = ['default', 'slide_from_right', 'fade', 'none']

interface OpenChatConfig {
  mountMode: MountMode
  animation: OpenAnimation
}

let config: OpenChatConfig = { mountMode: MOUNT_MODES[0], animation: ANIMATIONS[0] }
const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const getOpenChatConfig = () => config

export function setOpenChatConfig (patch: Partial<OpenChatConfig>) {
  config = { ...config, ...patch }
  listeners.forEach(listener => listener())
}

export const useOpenChatConfig = () => useSyncExternalStore(subscribe, getOpenChatConfig)

const next = <T, >(list: T[], value: T) => list[(list.indexOf(value) + 1) % list.length]
export const cycleMountMode = () => setOpenChatConfig({ mountMode: next(MOUNT_MODES, config.mountMode) })
export const cycleAnimation = () => setOpenChatConfig({ animation: next(ANIMATIONS, config.animation) })

// ---- Timing ----

let tapAt = 0
let session = 0
const seen = new Set<string>()

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

function log (stage: string, extra = '') {
  console.log(`[open-chat] ${stage} +${(now() - tapAt).toFixed(1)}ms${extra ? ` ${extra}` : ''}`)
}

/** The tap on a chat row: starts a new measurement and the long-frame watch. */
export function markTap (chatId: string) {
  if (!ENABLED)
    return
  tapAt = now()
  session += 1
  seen.clear()
  log('tap', `chat=${chatId} mount=${config.mountMode} anim=${config.animation}`)

  const current = session
  let last = now()
  const tick = () => {
    if (current !== session)
      return
    const t = now()
    const gap = t - last
    if (gap > LONG_FRAME_MS)
      log('long frame', `${gap.toFixed(0)}ms`)
    last = t
    if (t - tapAt < WATCH_MS)
      requestAnimationFrame(tick)
    else
      log('watch end')
  }
  requestAnimationFrame(tick)
}

/** Logs a stage, only the first time it happens after a tap. */
export function markOnce (stage: string, extra?: string) {
  if (!ENABLED || !tapAt || seen.has(stage))
    return
  seen.add(stage)
  log(stage, extra)
}

/** Logs a stage and, after it, the first frame that follows. */
export function markOnceWithFrame (stage: string, extra?: string) {
  if (!ENABLED || !tapAt || seen.has(stage))
    return
  markOnce(stage, extra)
  requestAnimationFrame(() => markOnce(`${stage} → next frame`))
}

// ---- Push transition events ----

type TransitionEvent = { data?: { closing?: boolean } }
export interface NavigationWithTransitions {
  addListener: (event: 'transitionStart' | 'transitionEnd', listener: (event: TransitionEvent) => void) => () => void
  getParent?: () => NavigationWithTransitions | undefined
}

/**
 * Listens to the opening push's start or end. Pushed from the Chats tab, the chat is the first
 * screen of the nested `chats` stack, so the transition is the parent (root) stack's; pushed from
 * the Archived folder it is the nested stack's own. Both are listened to.
 */
export function onOpeningTransition (
  navigation: NavigationWithTransitions,
  event: 'transitionStart' | 'transitionEnd',
  listener: () => void
) {
  const navigators = [navigation, navigation.getParent?.()].filter(Boolean) as NavigationWithTransitions[]
  const unsubscribes = navigators.map(nav => nav.addListener(event, e => {
    if (!e.data?.closing)
      listener()
  }))
  return () => unsubscribes.forEach(unsubscribe => unsubscribe())
}
