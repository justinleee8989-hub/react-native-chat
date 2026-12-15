import React, { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { type IMessage } from '@kesha-antonov/react-native-chat'
import { Image } from 'expo-image'
import { GestureDetector, useTapGesture } from 'react-native-gesture-handler'
import { formatCallDuration } from '../calls/terminal-metadata'
import type { EncryptedAttachmentDescriptor } from '../domain/types'
import { useT } from '../i18n'
import { showProductToast } from '../shared/ProductToast'
import { useProductLayout } from '../ui/preferences'
import { useSentPartColor } from '../ui/ProductChatTheme'
import { ProductIcon } from '../ui/ProductIcon'
import { useProductTheme } from '../ui/theme'
import { AudioControls } from './ProductAudio'
import { ProductImagePreview } from './ProductImagePreview'
import { hasThumbnail, mediaTileSize, previewRole } from './ProductMessageParts'
import { ProtectedMediaPlayer } from './ProtectedMediaPlayer'
import { useProtectedMedia } from './useProtectedMedia'

/**
 * A photo or video shows as itself, its preview filling the bubble, with no name: a tap opens the
 * photo full screen, or plays the video there. A voice note is its play control.
 */
export function ProtectedMedia ({ media, position }: {
  media: EncryptedAttachmentDescriptor
  message: IMessage
  position?: 'left' | 'right'
}) {
  const tr = useT()
  const theme = useProductTheme()
  const { desktop } = useProductLayout()
  // Inside a sent bubble the theme's secondary gray all but vanishes on the bubble color.
  const sent = useSentPartColor()
  const color = position === 'right' ? sent : theme.text
  const [opened, setOpened] = useState(false)
  const role = previewRole(media)
  const preview = useProtectedMedia(media, role ?? 'thumbnail', !!role)
  const streaming = media.kind === 'voice' || media.kind === 'video'
  const original = useProtectedMedia(media, 'original', opened && !streaming)
  useEffect(() => {
    if (!original.error)
      return
    setOpened(false)
    showProductToast(tr('file.openFailed'))
  }, [original.error, tr])
  const open = () => {
    if (preview.error)
      preview.retry()
    // Each opening loads the original again: the last one's file went when it closed, and a
    // failure is tried again rather than said again.
    original.retry()
    setOpened(true)
  }
  const gesture = useTapGesture({
    runOnJS: true,
    onDeactivate: event => {
      if (!event.canceled)
        open()
    },
  })
  // The tap that opened it asked to play it. A player that closed itself (off screen, app
  // inactive) is spent: back to tap-to-open.
  const player = <ProtectedMediaPlayer media={media} position={position} autoPlay onClosed={() => setOpened(false)} />
  if (media.kind === 'voice')
    return opened ? player : <AudioControls isPlaying={false} isDisabled={false} duration={media.duration || 0} onToggle={open} color={color} />
  const size = mediaTileSize(media.width, media.height, desktop)
  // A video plays where its cover was, in the same bubble.
  if (streaming && opened)
    return <View style={size}>{player}</View>

  const loading = (!!role && !preview.uri && !preview.error) || (opened && !original.uri)
  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole={media.kind === 'video' ? 'button' : 'image'}
        accessibilityLabel={media.name}
        accessibilityState={{ busy: loading }}
        onAccessibilityTap={open}
        style={[size, { alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surface2 }]}
      >
        {preview.uri && <Image source={{ uri: preview.uri }} cachePolicy='none' contentFit='cover' style={StyleSheet.absoluteFill} />}
        {loading
          ? <ActivityIndicator color={preview.uri ? '#fff' : theme.text2} />
          : preview.error
            // It could not be loaded: a tap tries again.
            ? <ProductIcon name='retry' size={26} color={theme.text2} />
            : media.kind === 'video'
              ? (
                <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: '#00000066', alignItems: 'center', justifyContent: 'center' }}>
                  <ProductIcon name='play' size={22} color='#fff' />
                </View>
              )
              : !preview.uri && <ProductIcon name='image' size={28} color={theme.text2} />}
        {media.kind === 'video' && !!media.duration && (
          <Text style={{ position: 'absolute', right: 8, bottom: 6, color: '#fff', fontSize: 12, textShadowColor: '#0008', textShadowRadius: 3 }}>
            {formatCallDuration(Math.round(media.duration))}
          </Text>
        )}
        {/* Open at once: the thumbnail with a spinner until the full image is decrypted. */}
        {opened && !streaming && (
          <ProductImagePreview uri={original.uri ?? preview.uri} loading={!original.uri} onClose={() => setOpened(false)} />
        )}
      </View>
    </GestureDetector>
  )
}

/** A photo's thumbnail filling its cell (图片、文件与链接), decrypted here; the cell takes the tap. */
export function ProtectedThumbnail ({ media }: { media: EncryptedAttachmentDescriptor }) {
  const theme = useProductTheme()
  const role = previewRole(media)
  const preview = useProtectedMedia(media, role ?? 'thumbnail', !!role)
  return (
    <View pointerEvents='none' style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surface2 }}>
      {preview.uri
        ? <Image source={{ uri: preview.uri }} cachePolicy='none' contentFit='cover' style={StyleSheet.absoluteFill} />
        : role && !preview.error
          ? <ActivityIndicator color={theme.text2} />
          : <ProductIcon name='image' size={28} color={theme.text2} />}
    </View>
  )
}

/** A photo full screen, decrypted here, as a tap on it in the chat opens it. */
export function ProtectedImagePreview ({ media, onClose }: { media: EncryptedAttachmentDescriptor, onClose: () => void }) {
  const tr = useT()
  const original = useProtectedMedia(media, 'original', true)
  // The thumbnail (usually kept already) shows while the original comes, as in the chat.
  const preview = useProtectedMedia(media, 'thumbnail', hasThumbnail(media) && !original.uri)
  useEffect(() => {
    if (!original.error)
      return
    onClose()
    showProductToast(tr('file.openFailed'))
  }, [original.error, onClose, tr])
  return <ProductImagePreview uri={original.uri ?? preview.uri} loading={!original.uri} onClose={onClose} />
}
