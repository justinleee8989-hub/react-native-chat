import React from 'react'
import { Text } from 'react-native'
import { JoinCall } from '../calls/CallControls'
import { CallMessage } from '../calls/CallMessage'
import { parseCallInvitation } from '../calls/invitation'
import { messageCallSignal } from '../calls/message-projection'
import { forwardOrigin } from '../domain/forward-origin'
import { parseGroupInvitation } from '../domain/group-invitation'
import type { IMMessage } from '../domain/types'
import { GroupInvitationCard } from '../groups/GroupInvitationCard'
import { useT } from '../i18n'
import { useProductTheme } from '../ui/theme'
import { RichMessage } from './RichMessages'

export function MessageCustomContent ({ message, self, onCall, onError }: {
  message?: IMMessage
  self: string
  onCall: () => void
  onError: (error: unknown) => void
}) {
  const text = message?.textElem?.content || ''
  // Ordinary rows must not subscribe to call state or create unused rich-message gestures.
  return <>
    {!!forwardOrigin(message) && <ForwardedFrom name={forwardOrigin(message) || ''} own={message?.sendID === self} />}
    {messageCallSignal(message) && <CallMessage message={message} self={self} onCall={onCall} />}
    {parseCallInvitation(text) && <JoinCall text={text} own={message?.sendID === self} />}
    {parseGroupInvitation(text) && <GroupInvitationCard text={text} own={message?.sendID === self} />}
    {(message?.contentType === 108 || message?.contentType === 109) && <RichMessage message={message} own={message?.sendID === self} onError={onError} />}
  </>
}

function ForwardedFrom ({ name, own }: { name: string, own: boolean }) {
  const tr = useT()
  const t = useProductTheme()
  return (
    <Text numberOfLines={1} style={{ color: own ? t.onAccent : t.accent, opacity: own ? 0.8 : 1, fontSize: 13, paddingHorizontal: 12, paddingTop: 8 }}>
      {tr('message.forwardedFrom', { name })}
    </Text>
  )
}
