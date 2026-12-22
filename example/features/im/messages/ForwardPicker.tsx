import React, { useState } from 'react'
import { ScrollView, Text } from 'react-native'
import { forwardMessage, useOpenIM } from '@/features/im/application/store'
import LoginScreen from '@/features/im/auth/LoginScreen'
import type { Conversation, IMMessage } from '@/features/im/domain/types'
import { Confirm } from '@/features/im/shared/shared'
import { useTask } from '@/features/im/shared/useTask'
import { savedCopyOrigin } from '../domain/forward-origin'
import { isSavedConversation, savedConversation } from '../domain/saved-messages'
import { useT } from '../i18n'
import { ProductAvatar } from '../ui/primitives'
import { ProductListRow } from '../ui/ProductListRow'
import { useProductTheme } from '../ui/theme'
import { ProductPickerModal } from './ProductPickerModal'

interface Props {
  sourceConversationID: string
  message: IMMessage
  onClose: () => void
}

export default function ForwardPicker (props: Props) {
  const { session } = useOpenIM('session')
  if (!session)
    return <LoginScreen />
  return <SessionForwardPicker key={`${session.userID}:${session.imToken}`} {...props} />
}

function SessionForwardPicker ({ sourceConversationID, message, onClose }: Props) {
  const tr = useT()
  const state = useOpenIM('conversations', 'session')
  const t = useProductTheme()
  const task = useTask()
  const [target, setTarget] = useState<Conversation>()
  const close = () => {
    if (!task.busy)
      onClose()
  }
  // The chat with oneself shows as 收藏夹, as everywhere else.
  const conversations = state.conversations.map(item => savedConversation(item, state.session?.userID, tr))
  return (
    <ProductPickerModal title={tr('forward.to')} onClose={close} busy={task.busy}>
      {!!task.error && (
        <Text accessibilityRole='alert' style={{ color: t.danger, padding: 16 }}>
          {task.error}
        </Text>
      )}
      <ScrollView keyboardShouldPersistTaps='handled'>
        {conversations.map((item, index) => (
          <ProductListRow
            backgroundColor='transparent'
            small
            last={index === conversations.length - 1}
            key={item.conversationID}
            title={item.showName}
            leading={
              <ProductAvatar
                group={!!item.groupID}
                id={item.groupID || item.userID || item.conversationID}
                title={item.showName}
                uri={item.faceURL}
                size={44}
              />
            }
            onPress={() => {
              if (!task.busy)
                setTarget(item)
            }}
          />
        ))}
        {!conversations.length && (
          <Text
            style={{
              color: t.text3,
              textAlign: 'center',
              paddingVertical: 72,
              paddingHorizontal: 40,
            }}
          >
            {tr('forward.noChats')}
          </Text>
        )}
      </ScrollView>
      {target && (
        <Confirm
          error={task.error}
          danger={false}
          confirmLabel={tr('forward.action')}
          title={tr('forward.confirmTitle', { name: target.showName })}
          message=''
          busy={task.busy}
          onCancel={() => setTarget(undefined)}
          onConfirm={() => {
            void task.run(async current => {
              // To 收藏夹 it says whom it came from, as 收藏 does; other chats get the message alone.
              const origin = isSavedConversation(target, state.session?.userID) ? savedCopyOrigin(message) : undefined
              await forwardMessage(target.conversationID, message, sourceConversationID, origin)
              if (current())
                onClose()
            })
          }}
        />
      )}
    </ProductPickerModal>
  )
}
