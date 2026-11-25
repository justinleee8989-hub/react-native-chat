import React, { useState } from 'react'
import { Href, useRouter } from 'expo-router'
import { startWithDefaultAutoDelete } from '../application/auto-delete'
import { directory } from '../application/directory'
import { refusedInvitees, sendGroupInvitations, sortInvitees } from '../application/group-invitations'
import { openConversation, refresh, useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import { useT } from '../i18n'
import { FriendPicker } from '../shared/FriendPicker'
import { showProductToast } from '../shared/ProductToast'
import { useTask } from '../shared/useTask'
import { ProductCard } from '../ui/primitives'
import { ProductPage, ProductSection, ProductInset } from '../ui/ProductPage'
import { HeaderAction, SettingField } from './group-ui'
export default function CreateGroupScreen () {
  const { session, config } = useOpenIM()
  return session ? <CreateGroup key={`${session.userID}:${session.imToken}`} session={session} chatURL={config.chat} /> : <LoginScreen />
}
function CreateGroup ({ session, chatURL }: { session: NonNullable<ReturnType<typeof useOpenIM>['session']>, chatURL: string }) {
  const tr = useT()
  const router = useRouter()
  const task = useTask()
  const [name, setName] = useState('')
  const [createdID, setCreatedID] = useState('')
  const [owed, setOwed] = useState<{ invite: string[], invited: number, autoDelete: boolean }>({ invite: [], invited: 0, autoDelete: false })
  const [selected, setSelected] = useState<string[]>([])
  return (
    <ProductPage
      title={tr('chats.createGroup')}
      {...task}
      right={
        <HeaderAction
          title={createdID ? tr('createGroup.open') : tr('createGroup.create')}
          disabled={task.busy || !name.trim() || !selected.length}
          onPress={() => {
            void task.run(async current => {
              let groupID = createdID
              // What is still owed once the group exists, so a retry after a failure finishes it.
              let { invite, invited, autoDelete } = owed
              if (!groupID) {
                // Whoever does not let this user add them to a group gets an invitation instead.
                const sorted = await sortInvitees(session, chatURL, selected)
                invite = sorted.invite
                try {
                  groupID = (await directory.create(name.trim(), sorted.direct)).groupID
                } catch (error) {
                  const refused = refusedInvitees(error, sorted.direct)
                  if (!refused)
                    throw error
                  invite = [...invite, ...refused]
                  groupID = (await directory.create(name.trim(), sorted.direct.filter(id => !refused.includes(id)))).groupID
                }
                invited = invite.length
                autoDelete = true
                if (current()) {
                  setCreatedID(groupID)
                  setOwed({ invite, invited, autoDelete })
                }
              }
              if (invite.length) {
                await sendGroupInvitations(groupID, name.trim(), invite)
                invite = []
                if (current())
                  setOwed({ invite, invited, autoDelete })
              }
              if (!current())
                return
              await refresh()
              if (!current())
                return
              const id = await openConversation(groupID, 3)
              // A new group starts with the creator's default auto-delete time.
              if (autoDelete) {
                void startWithDefaultAutoDelete(session, chatURL, { conversationID: id })
                if (current())
                  setOwed({ invite, invited, autoDelete: false })
              }
              if (current()) {
                showProductToast(invited ? tr('groupInvitation.createdWithInvites', { count: invited }) : tr('notice.groupCreated'))
                router.replace(`/chats/${encodeURIComponent(id)}` as Href)
              }
            })
          }}
        />
      }
    >
      <ProductSection>{tr('createGroup.name')}</ProductSection>
      <ProductInset>
        <ProductCard>
          <SettingField
            editable={!task.busy && !createdID}
            value={name}
            onChangeText={setName}
            placeholder={tr('createGroup.namePlaceholder')}
          />
        </ProductCard>
      </ProductInset>
      <FriendPicker
        selected={selected}
        onChange={setSelected}
        disabled={task.busy || !!createdID}
      />
    </ProductPage>
  )
}
