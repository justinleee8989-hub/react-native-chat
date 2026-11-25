import React, { useState } from 'react'
import { Text, View } from 'react-native'
import { groupManagement } from '../application/group-management'
import { CallMessageAction } from '../calls/CallMessage'
import { parseGroupInvitation } from '../domain/group-invitation'
import { useT } from '../i18n'
import { useTask } from '../shared/useTask'
import { ProductIcon } from '../ui/ProductIcon'
import { useProductTheme } from '../ui/theme'

/** An invitation to a group in a chat: the one invited asks to join from it; the sender only sees it. */
export function GroupInvitationCard ({ text, own }: { text: string, own: boolean }) {
  const tr = useT()
  const t = useProductTheme()
  const task = useTask()
  const [asked, setAsked] = useState(false)
  const invitation = parseGroupInvitation(text)
  if (!invitation)
    return null
  const color = own ? t.onAccent : t.text
  const label = own ? tr('groupInvitation.sent') : asked ? tr('groupInvitation.asked') : tr('groupInvitation.join')
  const disabled = own || asked || task.busy
  return (
    <View style={{ minWidth: 230, maxWidth: 280 }}>
      <View style={{ padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View
          style={{
            width: 42,
            height: 42,
            borderRadius: 12,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: own ? '#ffffff33' : t.accentWeak,
          }}
        >
          <ProductIcon name='users' size={22} color={own ? t.onAccent : t.accent} />
        </View>
        <View style={{ flexShrink: 1 }}>
          <Text style={{ color, fontSize: 15, fontWeight: '600' }}>{tr('groupInvitation.title')}</Text>
          <Text numberOfLines={2} style={{ color, opacity: 0.7, fontSize: 12, marginTop: 3 }}>
            {invitation.name || invitation.groupID}
          </Text>
        </View>
      </View>
      <CallMessageAction
        label={label}
        disabled={disabled}
        onPress={() => {
          void task.run(async current => {
            await groupManagement.join(invitation.groupID, '')
            if (current())
              setAsked(true)
          })
        }}
      >
        <View
          style={{
            paddingVertical: 11,
            paddingHorizontal: 14,
            borderTopWidth: 0.5,
            borderColor: own ? '#ffffff38' : t.line,
            opacity: !own && disabled ? 0.6 : 1,
          }}
        >
          <Text style={{ color, textAlign: 'center', fontSize: 14 }}>{label}</Text>
        </View>
      </CallMessageAction>
      {!!task.error && (
        <Text accessibilityRole='alert' style={{ color, fontSize: 13, lineHeight: 18, textAlign: 'center', padding: 12 }}>
          {task.error}
        </Text>
      )}
    </View>
  )
}
