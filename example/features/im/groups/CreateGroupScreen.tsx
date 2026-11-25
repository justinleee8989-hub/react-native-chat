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
              // Whoever does not let this user add them to a group gets an invitation instead.
              let invited: string[] = []
              const created = !groupID
              if (!groupID) {
                const { direct, invite } = await sortInvitees(session, chatURL, selected)
                invited = invite
                try {
                  groupID = (await directory.create(name.trim(), direct)).groupID
                } catch (error) {
                  const refused = refusedInvitees(error, direct)
                  if (!refused)
                    throw error
                  invited = [...invite, ...refused]
                  groupID = (await directory.create(name.trim(), direct.filter(id => !refused.includes(id)))).groupID
                }
                if (current())
                  setCreatedID(groupID)
                if (invited.length)
                  await sendGroupInvitations(groupID, name.trim(), invited)
              }
              if (!current())
                return
              await refresh()
              if (!current())
                return
              const id = await openConversation(groupID, 3)
              // A new group starts with the creator's default auto-delete time.
              if (created)
                void startWithDefaultAutoDelete(session, chatURL, { conversationID: id })
              if (current()) {
                showProductToast(invited.length ? tr('groupInvitation.createdWithInvites', { count: invited.length }) : tr('notice.groupCreated'))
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
