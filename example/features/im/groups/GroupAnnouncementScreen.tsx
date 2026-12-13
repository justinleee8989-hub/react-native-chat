import React, { useCallback, useState } from 'react'
import { Text, View } from 'react-native'
import { type Href, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { directory } from '../application/directory'
import { useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import type { Group, Person } from '../domain/directory'
import { groupManagementPermissions } from '../domain/group-management'
import { useT } from '../i18n'
import { useTask } from '../shared/useTask'
import { ProductCard } from '../ui/primitives'
import { ProductPage } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'
import { HeaderAction } from './group-ui'
import { rememberedGroups } from './remembered-group'

/**
 * A group's announcement, read in full by everyone who opens it. The owner and admins edit it from
 * here (the editor on the management page, which comes back here once saved).
 */
export default function GroupAnnouncementScreen () {
  const { id: groupID = '' } = useLocalSearchParams<{ id?: string }>()
  const { session } = useOpenIM('session')
  return session ? (
    <Announcement
      key={`${session.userID}:${session.imToken}:${groupID}`}
      groupID={groupID}
      selfID={session.userID}
      account={`${session.userID}:${session.imToken}`}
    />
  ) : (
    <LoginScreen />
  )
}

function Announcement ({ groupID, selfID, account }: { groupID: string, selfID: string, account: string }) {
  const tr = useT()
  const t = useProductTheme()
  const router = useRouter()
  const kept = groupID ? rememberedGroups.get(account, groupID) : undefined
  const [group, setGroup] = useState<Group | undefined>(kept?.group)
  const [members, setMembers] = useState<Person[]>(kept?.members ?? [])
  const task = useTask()
  const { run } = task
  // Read again each time it shows: back from the editor, it shows what was saved.
  useFocusEffect(useCallback(() => {
    if (!groupID)
      return
    void run(async current => {
      const [info, people] = await Promise.all([directory.group(groupID), directory.members(groupID)])
      if (!current())
        return
      if (info)
        rememberedGroups.set(account, groupID, { ...rememberedGroups.get(account, groupID), group: info, members: people })
      setGroup(info)
      setMembers(people)
    }, { background: true })
  }, [groupID, run, account]))
  // As the management page decides it, which opens the editor only then.
  const manages = !!group && group.status !== 1 && group.status !== 2 &&
    groupManagementPermissions(members.find(member => member.userID === selfID)).manage
  const notice = group?.notification?.trim()
  return (
    <ProductPage
      title={tr('chatInfo.announcement')}
      {...task}
      spinning={task.busy && !group}
      backHref={`/chats/groups/${encodeURIComponent(groupID)}` as Href}
      right={manages
        ? (
          <HeaderAction
            title={tr('announcement.edit')}
            onPress={() => router.push(`/chats/groups/manage?id=${encodeURIComponent(groupID)}&edit=notice` as Href)}
          />
        )
        : undefined}
    >
      {group && <View style={{ marginHorizontal: 16, marginTop: 12 }}>
        <ProductCard>
          <Text
            selectable
            style={{ padding: 16, fontSize: 16, lineHeight: 23, color: notice ? t.text : t.text3 }}
          >
            {notice || tr('group.noAnnouncement')}
          </Text>
        </ProductCard>
      </View>}
    </ProductPage>
  )
}
