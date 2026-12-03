import React, { useCallback, useEffect, useState, type ComponentType } from 'react'
import { AppState, Text, View, type NativeSyntheticEvent, type ViewProps } from 'react-native'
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

type Handle = { respond: (lease: string, request: string, bytes: string | null) => Promise<void>, close: () => Promise<void> }
interface Props extends ViewProps {
  ref: React.Ref<Handle>
  source: { lease: string, size: number, mime: string }
  onRead: (event: NativeSyntheticEvent<NativeMediaRequest>) => void
  onCancel: (event: NativeSyntheticEvent<Pick<NativeMediaRequest, 'lease' | 'request'>>) => void
  onFailure: () => void
}
type Binding = { View: ComponentType<Props>, props: Props }
function loadView () {
  if (!requireOptionalNativeModule('XimProtectedMedia'))
    throw new Error('Authenticated media requires a rebuilt native app')
  return requireNativeView('XimProtectedMedia') as ComponentType<Props>
}
export function ProtectedMediaPlayer ({ media, position }: { media: EncryptedAttachmentDescriptor, position?: 'left' | 'right' }) {
  const tr = useT()
  const theme = useProductTheme()
  const sent = useSentPartColor()
  const own = position === 'right'
  const { session, config } = useOpenIM()
  const [active, setActive] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [binding, setBinding] = useState<Binding>()
  const [failed, setFailed] = useState(false)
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
      void previous?.close().catch(() => {})
    }
    const currentSession = captureOpenIMSession(session.userID)
    const current = () => alive && currentSession() && AppState.currentState === 'active'
    const fail = () => {
      if (alive) {
        setFailed(true)
        setBinding(undefined)
        owned?.close()
        closeHandle()
      }
    }
    setFailed(false)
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
        source: { lease, size: media.size, mime: media.mime },
        ref: value => {
          if (value === handle)
            return
          closeHandle()
          if (current())
            handle = value ?? undefined
          else
            void value?.close().catch(() => {})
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
  return <View style={{ width: 240, height: media.kind === 'voice' ? 80 : 180 }}>
    {active && binding && NativeView && <NativeView key={binding.props.source.lease} {...binding.props} style={{ width: '100%', height: '100%' }} />}
    {failed && <>
      <Text accessibilityRole='alert' style={{ color: own ? sent : theme.text2 }}>{tr('file.openFailed')}</Text>
      <ProductButton title={tr('assets.retry')} onPress={() => setAttempt(value => value + 1)} variant={own ? 'plain' : 'primary'} />
    </>}
  </View>
}
