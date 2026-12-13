import React, { useCallback, useEffect, useRef, useState, type ComponentType } from 'react'
import { ActivityIndicator, AppState, Text, View, type NativeSyntheticEvent, type ViewProps } from 'react-native'
import { requireNativeView, requireOptionalNativeModule } from 'expo'
import { randomUUID } from 'expo-crypto'
import { useFocusEffect } from 'expo-router'
import { captureOpenIMSession, useOpenIM } from '../application/store'
import type { EncryptedAttachmentDescriptor } from '../domain/types'
import { useT } from '../i18n'
import { createEncryptedMediaReader } from '../infrastructure/e2ee/media-range.native'
import { createNativeMediaReadLease, type NativeMediaRequest } from '../infrastructure/e2ee/native-media-lease'
import { ProductButton } from '../ui/primitives'
import { useSentPartColor } from '../ui/ProductChatTheme'
import { useProductTheme } from '../ui/theme'
import { AudioControls } from './ProductAudio'

type Handle = {
  respond: (lease: string, request: string, bytes: string | null) => Promise<void>
  play: () => Promise<void>
  pause: () => Promise<void>
  close: () => Promise<void>
}
type Status = { playing: boolean, position: number, duration: number }
const idle: Status = { playing: false, position: 0, duration: 0 }
/**
 * The player says where it is four times a second; the controls show whole seconds, and the length
 * until it has moved at all (paused in its first half second, it shows 0:00, not the length).
 */
const sameShown = (a: Status, b: Status) => a.playing === b.playing && (a.position > 0) === (b.position > 0)
  && Math.round(a.position) === Math.round(b.position) && Math.round(a.duration) === Math.round(b.duration)
interface Props extends ViewProps {
  ref: React.Ref<Handle>
  source: { lease: string, size: number, mime: string, autoPlay: boolean }
  /** The system player's own controls; a voice note draws its own instead. */
  controls: boolean
  onRead: (event: NativeSyntheticEvent<NativeMediaRequest>) => void
  onCancel: (event: NativeSyntheticEvent<Pick<NativeMediaRequest, 'lease' | 'request'>>) => void
  onFailure: () => void
  onStatus: (event: NativeSyntheticEvent<Status>) => void
  /** The view closed itself (off screen, app inactive): its source is spent. */
  onClose: () => void
}
type Binding = { View: ComponentType<Props>, props: Props }
function loadView () {
  if (!requireOptionalNativeModule('XimProtectedMedia'))
    throw new Error('Authenticated media requires a rebuilt native app')
  return requireNativeView('XimProtectedMedia') as ComponentType<Props>
}
/**
 * Plays an encrypted video or voice note from ranges read and opened in JS, with no plaintext file.
 * A video gets the system player, filling the frame it is given; a voice note gets the chat's own voice controls over a hidden
 * one. When the native view closes itself (off screen, app inactive) onClosed hands the media back
 * to its tap-to-open state rather than leaving a dead player.
 */
export function ProtectedMediaPlayer ({ media, position, autoPlay = false, onClosed }: {
  media: EncryptedAttachmentDescriptor
  position?: 'left' | 'right'
  /** Start once it can, as a tapped voice note does. */
  autoPlay?: boolean
  onClosed?: () => void
}) {
  const tr = useT()
  const theme = useProductTheme()
  const sent = useSentPartColor()
  const own = position === 'right'
  const { session, config } = useOpenIM('session', 'config')
  const [active, setActive] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [binding, setBinding] = useState<Binding>()
  const [failed, setFailed] = useState(false)
  const voice = media.kind === 'voice'
  const [status, setStatus] = useState<Status>(idle)
  // Asked to play (the opening tap, or play pressed) and nothing heard yet: shown as loading.
  const [waiting, setWaiting] = useState(false)
  const player = useRef<Handle>(undefined)
  const closed = useRef(onClosed)
  useEffect(() => {
    closed.current = onClosed
  })
  // Only the tap that opened it plays it: a player made again (back from the background) waits.
  const startOnce = useRef(autoPlay)
  useFocusEffect(useCallback(() => {
    setActive(AppState.currentState === 'active')
    const subscription = AppState.addEventListener('change', state => setActive(state === 'active'))
    return () => {
      subscription.remove()
      setActive(false)
    }
  }, []))
  useEffect(() => {
    if (!active || !session)
      return
    let alive = true
    let handle: Handle | undefined
    let owned: ReturnType<typeof createNativeMediaReadLease> | undefined
    const closeHandle = () => {
      const previous = handle
      handle = undefined
      player.current = undefined
      void previous?.close().catch(() => {})
    }
    const currentSession = captureOpenIMSession(session.userID)
    const current = () => alive && currentSession() && AppState.currentState === 'active'
    const fail = () => {
      if (alive) {
        setWaiting(false)
        setFailed(true)
        setBinding(undefined)
        owned?.close()
        closeHandle()
      }
    }
    setFailed(false)
    setStatus(idle)
    const start = startOnce.current
    startOnce.current = false
    setWaiting(!!start)
    try {
      const View = loadView()
      const lease = randomUUID().replace(/-/g, '')
      owned = createNativeMediaReadLease({ lease, media, current, read: createEncryptedMediaReader(config.api, session.imToken, current), failed: fail,
        respond: async (token, request, bytes) => {
          if (!current() || !handle)
            return
          await handle.respond(token, request, bytes)
        },
      })
      setBinding({ View, props: {
        source: { lease, size: media.size, mime: media.mime, autoPlay: start },
        controls: media.kind !== 'voice',
        ref: value => {
          if (value === handle)
            return
          closeHandle()
          if (current()) {
            handle = value ?? undefined
            player.current = handle
          } else {
            void value?.close().catch(() => {})
          }
        },
        onRead: event => {
          if (current())
            void owned?.receive(event.nativeEvent)
        },
        onCancel: event => {
          if (current())
            owned?.cancel(event.nativeEvent)
        },
        onFailure: fail,
        onStatus: event => {
          if (current()) {
            const next = event.nativeEvent
            // Heard once the position moves. iOS says playing while it still waits for data
            // (`timeControlStatus` waitingToPlay): taken as heard, a slow first play showed
            // pause and 00:00 for seconds with nothing to say it was loading.
            if (next.position > 0)
              setWaiting(false)
            setStatus(previous => sameShown(previous, next) ? previous : next)
          }
        },
        onClose: () => {
          if (!alive)
            return
          owned?.close()
          closeHandle()
          setBinding(undefined)
          closed.current?.()
        },
      } })
    } catch {
      fail()
    }
    return () => {
      alive = false
      owned?.close()
      closeHandle()
      setBinding(undefined)
    }
  }, [active, session, config.api, config.chat, media, attempt])
  const NativeView = binding?.View
  const native = active && binding && NativeView
    ? <NativeView key={binding.props.source.lease} {...binding.props} style={voice ? { position: 'absolute', width: 1, height: 1, opacity: 0 } : { width: '100%', height: '100%' }} />
    : null
  if (voice && !failed) {
    const toggle = () => {
      const handle = player.current
      if (!handle)
        return
      if (!status.playing && status.position === 0)
        setWaiting(true)
      // Paused while still loading: no longer waiting to be heard.
      if (status.playing)
        setWaiting(false)
      void (status.playing ? handle.pause() : handle.play()).catch(() => setWaiting(false))
    }
    return <View>
      {native}
      <AudioControls
        isPlaying={status.playing}
        isDisabled={!binding}
        duration={!waiting && (status.playing || status.position > 0) ? status.position : status.duration || media.duration || 0}
        onToggle={toggle}
        color={own ? sent : theme.text}
        loading={waiting}
      />
    </View>
  }
  // A video fills the frame its bubble gives it; a voice note that failed stands alone.
  // Retry plays at once, as the tap that opened it did.
  const retry = () => {
    startOnce.current = true
    setAttempt(value => value + 1)
  }
  return <View style={voice ? { width: 240, height: 80 } : { width: '100%', height: '100%', backgroundColor: '#000' }}>
    {native}
    {!voice && waiting && !failed && (
      <View pointerEvents='none' style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color='#fff' />
      </View>
    )}
    {failed && (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 12, gap: 8 }}>
        <Text accessibilityRole='alert' style={{ color: voice ? (own ? sent : theme.text2) : '#fff', textAlign: 'center' }}>{tr('file.openFailed')}</Text>
        <View style={{ alignSelf: 'center' }}>
          <ProductButton title={tr('assets.retry')} onPress={retry} compact variant={voice && own ? 'plain' : 'primary'} />
        </View>
      </View>
    )}
  </View>
}
