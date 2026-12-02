import React, { useState } from 'react'
import { Href, useRouter } from 'expo-router'
import { directory } from '../application/directory'
import { openConversation, refresh, useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import { useT } from '../i18n'
import { FriendPicker } from '../shared/FriendPicker'
import { useTask } from '../shared/useTask'
import { ProductCard } from '../ui/primitives'
import { ProductPage, ProductSection, ProductInset } from '../ui/ProductPage'
import { HeaderAction, SettingField } from './group-ui'
export default function CreateGroupScreen () {
  const { session } = useOpenIM()
  return session ? <CreateGroup key={`${session.userID}:${session.imToken}`} /> : <LoginScreen />
}
function CreateGroup () {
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
              const groupID = createdID || (await directory.create(name.trim(), selected, created => {
                if (current())
                  setCreatedID(created.groupID)
              })).groupID
              if (createdID)
                await directory.resumeCreation(groupID, selected)
              if (!current())
                return
              setCreatedID(groupID)
              await refresh()
              if (!current())
                return
              const id = await openConversation(groupID, 3)
              // The chat opens on its own 群聊已创建 line: a toast saying it again lay over that line.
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
