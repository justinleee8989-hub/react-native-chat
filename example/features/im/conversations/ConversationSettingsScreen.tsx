import React, { useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Href, useLocalSearchParams, useRouter } from 'expo-router'
import { setAutoDelete } from '../application/auto-delete'
import { directory } from '../application/directory'
import {
  clearConversation,
  removeConversations,
  setMuted,
  setPinned,
  setArchived,
  useOpenIM,
} from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import { autoDeleteTimes } from '../domain/account-profile'
import { conversationAutoDelete } from '../domain/auto-delete'
import { isConversationArchived } from '../domain/conversation-archive'
import type { Group, Person } from '../domain/directory'
import { rememberedGroups } from '../groups/remembered-group'
import { useT } from '../i18n'
import { messageSearchAvailable } from '../messages/search-availability'
import { autoDeleteLabel } from '../profile/profile-format'
import { errorMessage } from '../shared/error-message'
import { Confirm } from '../shared/shared'
import { useTask } from '../shared/useTask'
import { ProductAvatar, ProductCard, ProductRow, ProductSheet, ProductSwitch } from '../ui/primitives'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductPage } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'

export default function ConversationSettingsScreen () {
  const { id } = useLocalSearchParams<{ id: string }>()
  const state = useOpenIM('config', 'conversations', 'session')
  return state.session ? (
    <Settings key={`${state.session.userID}:${state.session.imToken}:${id}`} id={id} />
  ) : (
    <LoginScreen />
  )
}
/** The same page as a panel beside the chat (on a desktop), closed by `onClose`. */
export function ConversationInfoPanel ({ id, onClose }: { id: string, onClose: () => void }) {
  const state = useOpenIM('session')
  return state.session ? (
    <Settings key={`${state.session.userID}:${state.session.imToken}:${id}`} id={id} onClose={onClose} />
  ) : null
}
function Settings ({ id, onClose }: { id: string, onClose?: () => void }) {
  const tr = useT()
  const state = useOpenIM('config', 'conversations', 'session')
  const router = useRouter()
  const task = useTask()
  const [confirmation, setConfirmation] = useState<'clear' | 'delete'>()
  const [pickingAutoDelete, setPickingAutoDelete] = useState(false)
  const [toggleError, setToggleError] = useState<unknown>()
  const conversation = state.conversations.find(item => item.conversationID === id)
  const t = useProductTheme()
  const { run } = task
  const groupID = conversation?.groupID
  const account = `${state.session?.userID}:${state.session?.imToken}`
  const kept = groupID ? rememberedGroups.get(account, groupID) : undefined
  const [group, setGroup] = useState<Group | undefined>(kept?.group)
  const [members, setMembers] = useState<Person[]>(kept?.members ?? [])
  useEffect(() => {
    if (groupID)
      void run(async current => {
        const [info, people] = await Promise.all([
          directory.group(groupID),
          directory.members(groupID),
        ])
        if (current()) {
          if (info)
            rememberedGroups.set(account, groupID, { ...rememberedGroups.get(account, groupID), group: info, members: people })
          setGroup(info)
          setMembers(people)
        }
      }, { background: true })
  }, [groupID, run, account])
  const groupLink = () => router.push(`/chats/groups/${encodeURIComponent(groupID || '')}` as Href)
  const archived = isConversationArchived(conversation?.ex, state.session?.userID || '')
  const selfID = state.session?.userID || ''
  const autoDelete = conversationAutoDelete(conversation)
  // A group's time is its owner's or an admin's to change; a one-to-one chat's is either user's.
  const selfRole = members.find(member => member.userID === selfID)?.roleLevel || 0
  const managesGroup = !!group && (group.ownerUserID === selfID || selfRole >= 60)
  const canSetAutoDelete = !groupID || managesGroup
  return (
    <ProductPage title={tr('chatInfo.title')} {...task} error={task.error || errorMessage(toggleError, tr)} backHref='/chats' onClose={onClose}>
      {!conversation ? (
        <Text style={{ color: t.text2, padding: 20 }}>{tr('chatInfo.notFound')}</Text>
      ) : (
        <View style={{ marginHorizontal: 16, marginTop: 12, gap: 24 }}>
          {groupID ? (
            <>
              <ProductCard>
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    paddingVertical: 16,
                    paddingHorizontal: 10,
                    rowGap: 16,
                  }}
                >
                  {members.slice(0, 9).map(member => (
                    <Pressable
                      key={member.userID}
                      accessibilityRole='button'
                      onPress={() =>
                        router.push(`/chats/people/${encodeURIComponent(member.userID)}` as Href)
                      }
                      style={{ width: '20%', alignItems: 'center', gap: 6 }}
                    >
                      <ProductAvatar
                        id={member.userID}
                        title={member.nickname || member.userID}
                        uri={member.faceURL}
                        size={48}
                      />
                      <Text
                        numberOfLines={1}
                        style={{ color: t.text2, fontSize: 12, maxWidth: '90%' }}
                      >
                        {member.nickname || member.userID}
                      </Text>
                    </Pressable>
                  ))}
                  <Pressable
                    accessibilityRole='button'
                    onPress={() =>
                      router.push(`/chats/groups/invite?id=${encodeURIComponent(groupID)}` as Href)
                    }
                    style={{ width: '20%', alignItems: 'center', gap: 6 }}
                  >
                    <View
                      style={{
                        width: 48,
                        height: 48,
                        borderWidth: 1.5,
                        borderStyle: 'dashed',
                        borderColor: t.text3,
                        borderRadius: 24,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <ProductIcon name='plus' color={t.text3} />
                    </View>
                    <Text style={{ color: t.text2, fontSize: 12 }}>{tr('chatInfo.invite')}</Text>
                  </Pressable>
                </View>
                <ProductRow
                  title={tr('chatInfo.allMembers')}
                  trailing={
                    <Text style={{ color: t.text2, fontSize: 15 }}>
                      {tr('chatInfo.memberCount', { count: group?.memberCount ?? members.length })}
                    </Text>
                  }
                  onPress={() =>
                    router.push(`/chats/groups/members?id=${encodeURIComponent(groupID)}` as Href)
                  }
                />
              </ProductCard>
              <ProductCard>
                <ProductRow
                  title={tr('chatInfo.groupProfile')}
                  trailing={
                    <Text
                      numberOfLines={1}
                      style={{ color: t.text2, fontSize: 15, maxWidth: '55%' }}
                    >
                      {group?.groupName || conversation.showName}
                    </Text>
                  }
                  onPress={groupLink}
                />
                <ProductRow
                  title={tr('chatInfo.announcement')}
                  trailing={
                    <Text
                      numberOfLines={1}
                      style={{ color: t.text2, fontSize: 15, maxWidth: '55%' }}
                    >
                      {group?.notification || tr('person.notSet')}
                    </Text>
                  }
                  // Read first, by everyone; the owner and admins edit it from there.
                  onPress={() => router.push(`/chats/groups/announcement?id=${encodeURIComponent(groupID || '')}` as Href)}
                />
              </ProductCard>
            </>
          ) : (
            <ProductCard>
              <ProductRow
                title={conversation.showName}
                subtitle={tr('common.idLabel', { id: conversation.userID || '' })}
                leading={
                  <ProductAvatar
                    id={conversation.userID || id}
                    title={conversation.showName}
                    uri={conversation.faceURL}
                    size={48}
                  />
                }
                onPress={() => {
                  if (conversation.userID)
                    router.push(`/chats/people/${encodeURIComponent(conversation.userID)}` as Href)
                }}
              />
            </ProductCard>
          )}
          <ProductCard>
            {messageSearchAvailable(id) && (
              <ProductRow
                title={tr('chatInfo.searchHistory')}
                onPress={() => router.push(`/chats/search/${encodeURIComponent(id)}` as Href)}
              />
            )}
            <ProductRow
              title={tr('chatInfo.media')}
              onPress={() => router.push(`/chats/assets/${encodeURIComponent(id)}` as Href)}
            />
          </ProductCard>
          <ProductCard>
            <ProductRow
              title={tr('chatInfo.pin')}
              trailing={
                <SettingSwitch
                  label={tr('chatInfo.pin')}
                  value={!!conversation.isPinned}
                  onChange={value => setPinned([id], value)}
                  onError={setToggleError}
                />
              }
            />
            <ProductRow
              title={tr('chatInfo.mute')}
              trailing={
                <SettingSwitch
                  label={tr('chatInfo.mute')}
                  value={conversation.recvMsgOpt === 2}
                  onChange={value => setMuted([id], value)}
                  onError={setToggleError}
                />
              }
            />
            <ProductRow
              title={tr('autoDelete.title')}
              subtitle={canSetAutoDelete ? undefined : tr('autoDelete.adminsOnly')}
              chevron={canSetAutoDelete}
              trailing={<Text style={{ color: t.text2, fontSize: 15 }}>{tr(autoDeleteLabel(autoDelete))}</Text>}
              onPress={canSetAutoDelete && !task.busy ? () => setPickingAutoDelete(true) : undefined}
            />
            <ProductRow
              title={tr('chatInfo.archive')}
              trailing={
                <SettingSwitch
                  label={tr('chatInfo.archive')}
                  value={archived}
                  onChange={value => setArchived([id], value)}
                  onError={setToggleError}
                />
              }
            />
          </ProductCard>
          <ProductCard>
            <ProductRow
              title={tr('chatInfo.clearHistory')}
              danger
              centered
              onPress={() => {
                if (!task.busy)
                  setConfirmation('clear')
              }}
            />
            <ProductRow
              title={tr('chatInfo.deleteChat')}
              danger
              centered
              onPress={() => {
                if (!task.busy)
                  setConfirmation('delete')
              }}
            />
          </ProductCard>
        </View>
      )}
      {pickingAutoDelete && (
        <ProductSheet
          title={tr('autoDelete.title')}
          subtitle={tr('autoDelete.chatHint')}
          busy={task.busy}
          error={task.error}
          onClose={() => setPickingAutoDelete(false)}
          items={autoDeleteTimes.map(time => ({
            key: String(time),
            title: tr(autoDeleteLabel(time)),
            // Every row keeps the check's place, so the times line up whichever is chosen.
            trailing: time === autoDelete ? <ProductIcon name='check' size={20} color={t.accent} /> : <View style={{ width: 20, height: 20 }} />,
            onPress: () => {
              const session = state.session
              if (time === autoDelete || !session) {
                setPickingAutoDelete(false)
                return
              }
              void run(async current => {
                await setAutoDelete(session, state.config.chat, id, time)
                if (current())
                  setPickingAutoDelete(false)
              })
            },
          }))}
        />
      )}
      {confirmation && (
        <Confirm
          error={task.error}
          title={confirmation === 'delete' ? tr('chatInfo.deleteChatTitle') : tr('chatInfo.clearHistoryTitle')}
          confirmLabel={confirmation === 'delete' ? tr('common.delete') : tr('chatInfo.clear')}
          message={
            confirmation === 'delete'
              ? tr('chatInfo.deleteChatMessage')
              : tr('chatInfo.clearHistoryMessage')
          }
          busy={task.busy}
          onCancel={() => setConfirmation(undefined)}
          onConfirm={() => {
            void task.run(async current => {
              if (confirmation === 'clear')
                await clearConversation(id)
              else
                await removeConversations([id])
              if (!current())
                return
              setConfirmation(undefined)
              if (confirmation === 'delete')
                router.dismissTo('/(tabs)/chats')
            })
          }}
        />
      )}
    </ProductPage>
  )
}

/**
 * One of 置顶 / 免打扰 / 归档: flips at once and waits alone while the change is saved. Run through the
 * page's task, every switch dimmed and the page's spinner floated over the card each time.
 */
function SettingSwitch ({ label, value, onChange, onError }: {
  label: string
  value: boolean
  onChange: (value: boolean) => Promise<unknown>
  onError: (error: unknown) => void
}) {
  const [pending, setPending] = useState<boolean>()
  return (
    // Not disabled while it saves: dimmed, it looked refused. A second touch meanwhile is ignored.
    <ProductSwitch
      accessibilityLabel={label}
      value={pending ?? value}
      onValueChange={next => {
        if (pending !== undefined)
          return
        setPending(next)
        onError(undefined)
        onChange(next).catch(onError).finally(() => setPending(undefined))
      }}
    />
  )
}
