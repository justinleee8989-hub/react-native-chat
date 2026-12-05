import React, { useState } from 'react'
import { Text, View } from 'react-native'
import { type IMessage } from '@kesha-antonov/react-native-chat'
import { Image } from 'expo-image'
import { GestureDetector, useTapGesture } from 'react-native-gesture-handler'
import type { EncryptedAttachmentDescriptor } from '../domain/types'
import { useT } from '../i18n'
import { useSentPartColor } from '../ui/ProductChatTheme'
import { useProductTheme } from '../ui/theme'
import { AudioControls } from './ProductAudio'
import { ProtectedMediaPlayer } from './ProtectedMediaPlayer'
import { useProtectedMedia } from './useProtectedMedia'

export function ProtectedMedia ({ media, position }: {
  media: EncryptedAttachmentDescriptor
  message: IMessage
  position?: 'left' | 'right'
}) {
  const tr = useT()
  const theme = useProductTheme()
  // Inside a sent bubble the theme's secondary gray all but vanishes on the bubble color.
  const sent = useSentPartColor()
  const color = position === 'right' ? sent : theme.text
  const [opened, setOpened] = useState(false)
  const preview = useProtectedMedia(media, 'thumbnail', !!media.thumb && media.thumbSize !== undefined)
  const streaming = media.kind === 'voice' || media.kind === 'video'
  const original = useProtectedMedia(media, 'original', opened && !streaming)
  const open = () => {
    setOpened(true)
    if (original.error)
      original.retry()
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
  // A video plays where its preview was, under the same name, in the same bubble.
  if (streaming && opened)
    return (
      <View style={{ width: 240, padding: 12, gap: 8 }}>
        <View style={{ width: 216, height: 162, borderRadius: 8, overflow: 'hidden' }}>{player}</View>
        <Text numberOfLines={1} style={{ color }}>{media.name}</Text>
      </View>
    )
  if (original.uri)
    return <Image source={{ uri: original.uri }} cachePolicy='none' contentFit='contain' accessibilityLabel={media.name} style={{ width: 240, height: 200 }} />

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole='button'
        accessibilityLabel={media.name}
        accessibilityState={{ busy: opened && !original.error }}
        onAccessibilityTap={open}
        style={{ width: 240, padding: 12, gap: 8 }}
      >
        {preview.uri && <Image source={{ uri: preview.uri }} cachePolicy='none' contentFit='cover' style={{ width: 216, height: 144, borderRadius: 8 }} />}
        <Text numberOfLines={1} style={{ color }}>{media.name}</Text>
        <Text accessibilityRole={original.error ? 'alert' : undefined} style={{ color: position === 'right' ? sent : theme.text2, opacity: position === 'right' ? 0.8 : 1, fontSize: 12 }}>
          {original.error ? tr('file.openFailed') : opened ? tr('e2ee.loadingMedia') : tr('e2ee.openMedia')}
        </Text>
      </View>
    </GestureDetector>
  )
}
