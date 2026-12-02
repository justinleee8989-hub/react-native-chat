import React from 'react'
import { useT } from '../i18n'
import { ProductSheet } from '../ui/primitives'

/**
 * Asks before a call from a control that is easy to touch by mistake: the phone in a chat's header,
 * a row of 通话记录, a call's line in a chat. Each rang the other side at once. A profile's
 * 音视频通话 button says what it does and calls directly.
 */
export function CallConfirm ({ name, onCall, onClose }: { name: string, onCall: () => void, onClose: () => void }) {
  const tr = useT()
  return (
    <ProductSheet
      title={name}
      onClose={onClose}
      items={[{
        key: 'call',
        title: tr('call.start'),
        onPress: () => {
          onClose()
          onCall()
        },
      }]}
    />
  )
}
