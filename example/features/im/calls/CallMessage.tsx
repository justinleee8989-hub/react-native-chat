import React from 'react'
import { Text, View } from 'react-native'
import { GestureDetector, useTapGesture } from 'react-native-gesture-handler'
import type { IMMessage } from '../domain/types'
import { useT } from '../i18n'
import { ProductIcon } from '../ui/ProductIcon'
import { useProductTheme } from '../ui/theme'
import { callMessageLabel, callUnanswered, messageCallSignal } from './message-projection'
import { formatCallDuration } from './terminal-metadata'

export function CallMessageAction ({
  label,
  disabled,
  onPress,
  children,
}: React.PropsWithChildren<{ label: string, disabled?: boolean, onPress: () => void }>) {
  const activate = () => {
    if (!disabled)
      onPress()
  }
  const gesture = useTapGesture({
    runOnJS: true,
    cancelsTouchesInView: false,
    onDeactivate: event => {
      if (!event.canceled)
        activate()
    },
  })
  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole='button'
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        onAccessibilityTap={activate}
      >
        {children}
      </View>
    </GestureDetector>
  )
}
export function CallMessage ({
  message,
  self,
  onCall,
}: {
  message?: IMMessage
  self: string
  onCall: () => void
}) {
  const tr = useT()
  const t = useProductTheme()
  if (!message || !messageCallSignal(message))
    return null
  const signal = messageCallSignal(message)
  const duration = signal?.connectedAt ? formatCallDuration(signal.durationSeconds) : ''
  const label = [callMessageLabel(message, self, tr), duration].filter(Boolean).join(' ')
  // On the peer's bubble a call that never connected reads in red; on our own accent bubble red wouldn't read.
  const color = message.sendID === self ? t.onAccent : callUnanswered(message) ? t.danger : t.text
  return (
    <CallMessageAction label={tr('call.callAgainLabel', { label })} onPress={onCall}>
      <View
        style={{
          paddingVertical: 12,
          paddingHorizontal: 14,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <ProductIcon name='phone' size={20} color={color} />
        <Text style={{ color, fontSize: 16, lineHeight: 22 }}>{label}</Text>
      </View>
    </CallMessageAction>
  )
}
