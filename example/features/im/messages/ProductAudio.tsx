import React from 'react'
import { ActivityIndicator, Text, View } from 'react-native'
import {
  MessageAudio,
  type AudioPlayerRenderProps,
  type IMessage,
  type RenderMessageAudioProps,
} from '@kesha-antonov/react-native-chat'
import { GestureDetector, useTapGesture } from 'react-native-gesture-handler'
import { formatCallDuration } from '../calls/terminal-metadata'
import { useT } from '../i18n'
import { useSentPartColor } from '../ui/ProductChatTheme'
import { ProductIcon } from '../ui/ProductIcon'
import { useProductTheme } from '../ui/theme'
import { ProductPulse } from './ProductMotion'

/** A voice note's play button, waveform and length; also drawn for encrypted voice notes. */
export function AudioControls ({
  isPlaying,
  isDisabled,
  duration,
  onToggle,
  color,
  loading = false,
}: Pick<AudioPlayerRenderProps, 'isPlaying' | 'isDisabled' | 'duration' | 'onToggle'> & {
  color: string
  /** Asked to play and still loading: a spinner in the play button's place. */
  loading?: boolean
}) {
  const tr = useT()
  const gesture = useTapGesture({
    runOnJS: true,
    cancelsTouchesInView: false,
    onDeactivate: event => {
      if (!event.canceled && !isDisabled)
        onToggle()
    },
  })
  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole='button'
        accessibilityLabel={isPlaying ? tr('audio.pause') : tr('audio.play')}
        accessibilityState={{ disabled: isDisabled }}
        onAccessibilityTap={isDisabled ? undefined : onToggle}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          minWidth: 120,
          paddingVertical: 9,
          paddingHorizontal: 14,
        }}
      >
        {loading
          ? <ActivityIndicator size='small' color={color} style={{ width: 18, height: 18 }} />
          : <ProductIcon name={isPlaying ? 'pause' : 'play'} size={18} color={color} />}
        <View
          style={{ flexDirection: 'row', alignItems: 'center', gap: 2.5, height: 20 }}
          accessibilityElementsHidden
        >
          {Array.from({ length: 16 }, (_, index) => (
            <ProductPulse key={index} index={index} active={isPlaying} wave color={color} />
          ))}
        </View>
        <Text style={{ color, fontSize: 13 }}>{formatCallDuration(Math.round(duration))}</Text>
      </View>
    </GestureDetector>
  )
}

export function ProductAudio (props: RenderMessageAudioProps<IMessage>) {
  const t = useProductTheme()
  const sent = useSentPartColor()
  return (
    <MessageAudio
      {...props}
      containerStyle={{ marginHorizontal: 0, marginVertical: 0 }}
      renderPlayer={player => (
        <AudioControls {...player} color={props.position === 'right' ? sent : t.text} />
      )}
    />
  )
}
