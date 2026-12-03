import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'
import type { IMessage } from '@kesha-antonov/react-native-chat'
import { useFocusEffect } from 'expo-router'
import { captureOpenIMSession, useOpenIM } from '../application/store'
import type { EncryptedAttachmentDescriptor } from '../domain/types'
import { useT } from '../i18n'
import { getWebEncryptionSession } from '../infrastructure/openim/client.web'
import { ProductButton } from '../ui/primitives'
import { useSentPartColor } from '../ui/ProductChatTheme'
import { useProductTheme } from '../ui/theme'

/** Only the explicit open action attaches a player capability. Unmount, route
 * blur, tab hiding, account reset and logout revoke it and remove the iframe.
 * Each mount gets a fresh iframe: reusing one turns the next player URL into a
 * same-document hash change, so the player never loads or reports ready.
 */
export function ProtectedMedia ({ media, position }: { media: EncryptedAttachmentDescriptor, message: IMessage, position?: 'left' | 'right' }) {
  const tr = useT()
  const theme = useProductTheme()
  const sent = useSentPartColor()
  const own = position === 'right'
  const { session, config } = useOpenIM()
  const frame = useRef<HTMLIFrameElement>(null)
  const [opened, setOpened] = useState(false)
  const [active, setActive] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useFocusEffect(useCallback(() => {
    const visibility = () => setActive(document.visibilityState === 'visible')
    visibility()
    document.addEventListener('visibilitychange', visibility)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      setActive(false)
    }
  }, []))
  useEffect(() => {
    const element = frame.current
    if ((!opened && (!media.thumb || media.thumbSize === undefined)) || !active || !element || !session)
      return
    let cancelled = false
    let release: (() => void) | undefined
    const auth = { session, baseURL: config.chat, current: captureOpenIMSession(session.userID) }
    setFailed(false)
    void getWebEncryptionSession(auth).then(async owner => {
      if (cancelled || !auth.current())
        return
      const close = await owner.mountMedia(element, media, () => {
        if (!cancelled)
          setFailed(true)
      }, opened ? 'original' : 'thumbnail')
      if (cancelled || !auth.current())
        close()
      else
        release = close
    }).catch(() => {
      if (!cancelled)
        setFailed(true)
    })
    return () => {
      cancelled = true
      release?.()
    }
  }, [opened, active, session, config.chat, media, attempt])
  const open = () => {
    setFailed(false)
    setOpened(true)
    setAttempt(value => value + 1)
  }
  return <View style={{ width: 240, padding: 8, gap: 8 }}>
    <Text numberOfLines={1} style={{ color: own ? sent : theme.text }}>{media.name}</Text>
    {(opened || !!media.thumb) && active && <iframe key={opened ? `original-${attempt}` : 'thumbnail'} ref={frame} title={media.name} style={{ border: 0, width: '100%', height: media.kind === 'voice' ? 64 : 180 }} />}
    {failed && <Text accessibilityRole='alert' style={{ color: own ? sent : theme.text2 }}>{tr('file.openFailed')}</Text>}
    {(!opened || failed) && <ProductButton title={tr('e2ee.openMedia')} onPress={open} variant={own ? 'plain' : 'primary'} />}
  </View>
}
