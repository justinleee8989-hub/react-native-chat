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
  const { session, config } = useOpenIM('session', 'config')
  return session ? <CreateGroup key={`${session.userID}:${session.imToken}`} session={session} chatURL={config.chat} /> : <LoginScreen />
}
function CreateGroup ({ session, chatURL }: { session: NonNullable<ReturnType<typeof useOpenIM>['session']>, chatURL: string }) {
  const tr = useT()
  const router = useRouter()
  const task = useTask()
  const [name, setName] = useState('')
  const [createdID, setCreatedID] = useState('')
  const [owed, setOwed] = useState<{ direct: string[], invite: string[], invited: number, autoDelete: boolean }>({ direct: [], invite: [], invited: 0, autoDelete: false })
  const [selected, setSelected] = useState<string[]>([])
  return (
    <ProductPage
      title={tr('chats.createGroup')}
      {...task}
      // The header button spins while the group is made, in place of the page's floating spinner.
      spinning={false}
      right={
        <HeaderAction
          // 打开群聊 only for a group made by an attempt that then failed: while it is being made,
          // the group's ID arrives before the end, and the title is not to change under the spinner.
          title={createdID && !task.busy ? tr('createGroup.open') : tr('createGroup.create')}
          busy={task.busy}
          disabled={!name.trim() || !selected.length}
          onPress={() => {
            void task.run(async current => {
              let groupID = createdID
              // What is still owed once the group exists, so a retry after a failure finishes it.
              let { direct, invite, invited, autoDelete } = owed
              if (!groupID) {
                // Whoever does not let this user add them to a group gets an invitation instead.
                const sorted = await sortInvitees(session, chatURL, selected)
                invite = sorted.invite
                // The group exists before its encryption is set up for the members: kept at once, a
                // failure after it retries the setup (resumeCreation) instead of making a second group.
                const made = (members: string[]) => directory.create(name.trim(), members, created => {
                  direct = members
                  if (current()) {
                    setCreatedID(created.groupID)
                    setOwed({ direct, invite, invited: invite.length, autoDelete: true })
                  }
                })
                try {
                  groupID = (await made(sorted.direct)).groupID
                } catch (error) {
                  const refused = refusedInvitees(error, sorted.direct)
                  if (!refused)
                    throw error
                  invite = [...invite, ...refused]
                  groupID = (await made(sorted.direct.filter(id => !refused.includes(id)))).groupID
                }
                invited = invite.length
                autoDelete = true
                if (current()) {
                  setCreatedID(groupID)
                  setOwed({ direct, invite, invited, autoDelete })
                }
              } else {
                // Only the people added to the group: an invitee is not a member to give the key to.
                await directory.resumeCreation(groupID, direct)
              }
              if (invite.length) {
                await sendGroupInvitations(groupID, name.trim(), invite)
                invite = []
                if (current())
                  setOwed({ direct, invite, invited, autoDelete })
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
                  setOwed({ direct, invite, invited, autoDelete: false })
              }
              // The chat opens on its own 群聊已创建 line: a toast saying it again lay over that line.
              // Invitations sent are not on it.
              if (current() && invited)
                showProductToast(tr('groupInvitation.createdWithInvites', { count: invited }))
              if (current())
                router.replace(`/chats/${encodeURIComponent(id)}` as Href)
            })
          }}
        />
      }
    >
      <ProductSection>{tr('createGroup.nameRequired')}</ProductSection>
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
