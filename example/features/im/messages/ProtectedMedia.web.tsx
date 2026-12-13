import React, { useCallback, useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { IMessage } from '@kesha-antonov/react-native-chat'
import { useFocusEffect } from 'expo-router'
import { useRetryWhenReachable } from '../application/connection-status'
import { captureOpenIMSession, useOpenIM } from '../application/store'
import { formatCallDuration } from '../calls/terminal-metadata'
import type { EncryptedAttachmentDescriptor } from '../domain/types'
import { useT } from '../i18n'
import { getWebEncryptionSession } from '../infrastructure/openim/client.web'
import { showProductToast } from '../shared/ProductToast'
import { useProductLayout } from '../ui/preferences'
import { ProductButton } from '../ui/primitives'
import { useSentPartColor } from '../ui/ProductChatTheme'
import { ProductIcon } from '../ui/ProductIcon'
import { useProductTheme } from '../ui/theme'
import { ProductImagePreview } from './ProductImagePreview'
import { hasThumbnail, mediaTileSize } from './ProductMessageParts'

/** Whether the page is in front: a hidden tab or another route revokes every player. */
function useVisible () {
  const [visible, setVisible] = useState(false)
  useFocusEffect(useCallback(() => {
    const visibility = () => setVisible(document.visibilityState === 'visible')
    visibility()
    document.addEventListener('visibilitychange', visibility)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      setVisible(false)
    }
  }, []))
  return visible
}

/**
 * Mounts `media` in the iframe while `enabled`, and revokes it on unmount, blur, hiding, account
 * change and logout. Each mount gets a fresh iframe (`key`): reusing one turns the next player URL
 * into a same-document hash change, so the player never loads or reports ready.
 */
function useMountedMedia (frame: HTMLIFrameElement | null, media: EncryptedAttachmentDescriptor, role: 'original' | 'thumbnail', enabled: boolean, attempt: number) {
  const { session, config } = useOpenIM('session', 'config')
  // The attempt that failed: a new attempt shows its frame again and tries it.
  const [failed, setFailed] = useState<number>()
  useEffect(() => {
    if (!enabled || !frame || !session)
      return
    let cancelled = false
    let release: (() => void) | undefined
    const auth = { session, baseURL: config.chat, current: captureOpenIMSession(session.userID) }
    void getWebEncryptionSession(auth).then(async owner => {
      if (cancelled || !auth.current())
        return
      const close = await owner.mountMedia(frame, media, () => {
        if (!cancelled)
          setFailed(attempt)
      }, role)
      if (cancelled || !auth.current())
        close()
      else
        release = close
    }).catch(() => {
      if (!cancelled)
        setFailed(attempt)
    })
    return () => {
      cancelled = true
      release?.()
    }
  }, [frame, enabled, session, config.chat, media, role, attempt])
  return enabled && failed === attempt
}

/**
 * Where the preview's frame sits in its tile. The player inside fits the picture whole, so a frame
 * in the picture's own shape, just large enough to cover the tile, fills it edge to edge; the tile
 * crops what overflows.
 */
export function coverFrame (width: number | undefined, height: number | undefined, tile: { width: number, height: number }) {
  if (!width || !height)
    return { left: 0, top: 0, width: tile.width, height: tile.height }
  const scale = Math.max(tile.width / width, tile.height / height)
  const [shown, tall] = [Math.round(width * scale), Math.round(height * scale)]
  return { left: Math.round((tile.width - shown) / 2), top: Math.round((tile.height - tall) / 2), width: shown, height: tall }
}

/**
 * A photo or video shows as itself, its preview filling the bubble, with no name: a click opens the
 * photo full size, or plays the video there. A voice note opens its player on request.
 */
export function ProtectedMedia ({ media, position }: { media: EncryptedAttachmentDescriptor, message: IMessage, position?: 'left' | 'right' }) {
  const tr = useT()
  const theme = useProductTheme()
  const sent = useSentPartColor()
  const { desktop } = useProductLayout()
  const own = position === 'right'
  const visible = useVisible()
  const [opened, setOpened] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [thumbAttempt, setThumbAttempt] = useState(0)
  const [thumbFrame, setThumbFrame] = useState<HTMLIFrameElement | null>(null)
  const [originalFrame, setOriginalFrame] = useState<HTMLIFrameElement | null>(null)
  const hasThumb = hasThumbnail(media)
  const thumbFailed = useMountedMedia(thumbFrame, media, 'thumbnail', visible && hasThumb && !(opened && media.kind === 'video'), thumbAttempt)
  const originalFailed = useMountedMedia(originalFrame, media, 'original', visible && opened, attempt)
  useRetryWhenReachable(thumbFailed, () => setThumbAttempt(value => value + 1))
  const open = () => {
    if (thumbFailed)
      setThumbAttempt(value => value + 1)
    setOpened(true)
    setAttempt(value => value + 1)
  }
  // A fresh frame for each attempt (`useMountedMedia`), sized where it shows.
  const originalPlayer = (style: React.CSSProperties) => visible && <iframe key={`original-${attempt}`} ref={setOriginalFrame} title={media.name} style={{ border: 0, ...style }} />
  if (media.kind === 'voice')
    return <View style={{ width: 240, padding: 8, gap: 8 }}>
      {opened && originalPlayer({ width: '100%', height: 64 })}
      {originalFailed && <Text accessibilityRole='alert' style={{ color: own ? sent : theme.text2 }}>{tr('file.openFailed')}</Text>}
      {(!opened || originalFailed) && <ProductButton title={tr('e2ee.openMedia')} onPress={open} variant={own ? 'plain' : 'primary'} />}
    </View>
  const size = mediaTileSize(media.width, media.height, desktop)
  // A video plays where its cover was; a photo opens full size over the chat.
  if (media.kind === 'video' && opened && !originalFailed)
    return <View style={size}>{originalPlayer({ width: '100%', height: '100%' })}</View>
  return <View style={[size, { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: theme.surface2 }]}>
    {hasThumb && visible && !thumbFailed && <iframe key={`thumbnail-${thumbAttempt}`} ref={setThumbFrame} title={media.name} style={{ border: 0, position: 'absolute', ...coverFrame(media.width, media.height, size), pointerEvents: 'none' }} />}
    {(thumbFailed || originalFailed) && <ProductIcon name='retry' size={26} color={theme.text2} />}
    {!hasThumb && !originalFailed && <ProductIcon name={media.kind === 'video' ? 'play' : 'image'} size={28} color={theme.text2} />}
    {media.kind === 'video' && !!media.duration && <Text style={{ position: 'absolute', right: 8, bottom: 6, color: '#fff', fontSize: 12 }}>{formatCallDuration(Math.round(media.duration))}</Text>}
    {/* Above the preview's frame, which would take the click. */}
    <Pressable accessibilityRole={media.kind === 'video' ? 'button' : 'image'} accessibilityLabel={media.name} onPress={open} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} />
    {media.kind === 'image' && opened && !originalFailed && (
      <ProductImagePreview onClose={() => setOpened(false)}>
        {originalPlayer({ width: desktop ? '80%' : '100%', height: desktop ? '72%' : '62%' })}
      </ProductImagePreview>
    )}
  </View>
}

/** A photo's thumbnail filling its cell (图片、文件与链接), decrypted here; the cell takes the click. */
export function ProtectedThumbnail ({ media }: { media: EncryptedAttachmentDescriptor }) {
  const theme = useProductTheme()
  const visible = useVisible()
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [tile, setTile] = useState<{ width: number, height: number }>()
  const hasThumb = hasThumbnail(media)
  const failed = useMountedMedia(frame, media, 'thumbnail', visible && hasThumb && !!tile, attempt)
  useRetryWhenReachable(failed, () => setAttempt(value => value + 1))
  return (
    <View
      pointerEvents='none'
      onLayout={event => setTile({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}
      style={{ flex: 1, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surface2 }}
    >
      {hasThumb && visible && tile && !failed && <iframe key={`thumbnail-${attempt}`} ref={setFrame} title={media.name} style={{ border: 0, position: 'absolute', ...coverFrame(media.width, media.height, tile), pointerEvents: 'none' }} />}
      {(!hasThumb || failed) && <ProductIcon name='image' size={28} color={theme.text2} />}
    </View>
  )
}

/** A photo full size, decrypted here, as a click on it in the chat opens it. */
export function ProtectedImagePreview ({ media, onClose }: { media: EncryptedAttachmentDescriptor, onClose: () => void }) {
  const tr = useT()
  const { desktop } = useProductLayout()
  const visible = useVisible()
  const [frame, setFrame] = useState<HTMLIFrameElement | null>(null)
  const failed = useMountedMedia(frame, media, 'original', visible, 0)
  useEffect(() => {
    if (!failed)
      return
    onClose()
    showProductToast(tr('file.openFailed'))
  }, [failed, onClose, tr])
  return (
    <ProductImagePreview onClose={onClose}>
      {visible && <iframe ref={setFrame} title={media.name} style={{ border: 0, width: desktop ? '80%' : '100%', height: desktop ? '72%' : '62%' }} />}
    </ProductImagePreview>
  )
}
