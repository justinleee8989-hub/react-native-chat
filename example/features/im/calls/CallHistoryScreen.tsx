import React, { useCallback, useEffect, useState } from 'react'
import { BackHandler, Platform, Pressable, Text, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { calls, openConversation, useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import { HeaderAction, ProductHint } from '../groups/group-ui'
import type { MessageKey } from '../i18n'
import { useT } from '../i18n'
import { storage } from '../infrastructure/storage/storage'
import { shortTime } from '../messages/presentation'
import { ProductError } from '../shared/product-error'
import { rememberedValue } from '../shared/remembered'
import { Confirm } from '../shared/shared'
import { useTask } from '../shared/useTask'
import { ProductAvatar, ProductSegment } from '../ui/primitives'
import { ProductEmpty, ProductIconButton, ProductPage } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'
import { callAuthority } from './authority-api'
import { CallConfirm } from './CallConfirm'
import { startConversationCall } from './CallControls'
import { isCallServiceUnavailable } from './errors'
import type { ServerCall } from './server-controller'
import { formatCallDuration } from './terminal-metadata'
const labels: Record<string, MessageKey> = {
  ringing: 'callHistory.ringing',
  accepted: 'callHistory.inCall',
  ended: 'callHistory.ended',
  canceled: 'call.canceledShort',
  rejected: 'call.youRejected',
  missed: 'call.missed',
  disconnected: 'callHistory.dropped',
}
// Kept so that the list, mounted again on PC as navigation moves in and out of 通话, starts filled.
// Saved on the device too: the calls live on the chat server only, and offline after a cold start
// the list still shows.
const remembered = rememberedValue<ServerCall[]>({ name: 'calls', storage })
// Also kept, so a visit after the server said it has no call service shows that at once instead of
// the skeleton; the visit still asks once, quietly, in case the service has been turned on since.
const serviceOff = rememberedValue<boolean>({ name: 'calls-off', storage })
/** How long a visit waits before trying its failed request again. */
const RETRY_MS = 1500

/** The 通话 section's page: the tab on a phone, the master list on PC. */
export default function CallHistoryScreen () {
  const { session, config } = useOpenIM('session', 'config')
  return session ? (
    <History
      key={`${session.userID}:${session.imToken}`}
      account={`${session.userID}:${session.imToken}`}
      session={session}
      url={config.chat}
    />
  ) : (
    <LoginScreen />
  )
}
function History ({
  account,
  session,
  url,
}: {
  account: string
  session: NonNullable<ReturnType<typeof useOpenIM>['session']>
  url: string
}) {
  const tr = useT()
  const { conversations } = useOpenIM('conversations')
  const t = useProductTheme()
  const [kept, setKept] = useState(() => remembered.get(account))
  const [records, setRecords] = useState<ServerCall[]>(kept ?? [])
  const [unavailable, setUnavailable] = useState(() => !!serviceOff.get(account))
  useEffect(() => {
    if (remembered.get(account) || serviceOff.get(account) !== undefined)
      return
    // What the server answered while the device was read wins (`load`).
    void Promise.all([remembered.load(account), serviceOff.load(account)]).then(([list, off]) => {
      if (list) {
        setKept(list)
        setRecords(list)
      }
      if (off)
        setUnavailable(true)
    })
  }, [account])
  const task = useTask()
  const { run } = task
  const [pulling, setPulling] = useState(false)
  // 未接: calls to this user that nobody answered, the ones worth calling back.
  const [filter, setFilter] = useState<'all' | 'missed'>('all')
  // 编辑: each row gets a delete button and the header 清空. Both only take the calls off this
  // user's own list; the other side keeps theirs.
  const [editing, setEditing] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const keep = (next: ServerCall[]) => {
    setRecords(next)
    remembered.set(account, next)
  }
  const remove = (room: string) => run(async current => {
    await callAuthority(session, url, { action: 'hide', room })
    if (!current())
      return
    const next = records.filter(call => call.room !== room)
    keep(next)
    if (!next.length)
      setEditing(false)
  })
  const clear = () => run(async current => {
    await callAuthority(session, url, { action: 'clear' })
    if (current()) {
      // A call still ringing or in progress stays.
      keep(records.filter(call => call.status === 'ringing' || call.status === 'accepted'))
      setEditing(false)
      setConfirmClear(false)
    }
  })
  const shown = filter === 'all' ? records : records.filter(call => call.status === 'missed' && call.caller !== session.userID)
  // A row calls back only once that is confirmed: a touch that meant to scroll or look rang the person.
  const [asked, setAsked] = useState<{ name: string, call: () => void }>()
  const load = useCallback((quiet = false) => run(async current => {
    try {
      // A visit's own request is tried again once before it says it failed: on a phone the first
      // request after the app comes back often meets a network that is still waking up.
      const result = await callAuthority(session, url, { action: 'list' }).catch(async (error: unknown) => {
        if (!quiet || isCallServiceUnavailable(error) || !current())
          throw error
        await new Promise(resolve => setTimeout(resolve, RETRY_MS))
        return callAuthority(session, url, { action: 'list' })
      })
      // The service is back: incoming calls are watched again without signing in again.
      calls.serviceAnswered()
      // Kept only while the page is there: an answer that comes after signing out is not saved again.
      if (current()) {
        serviceOff.set(account, false)
        setUnavailable(false)
        setRecords(result)
        remembered.set(account, result)
      }
    } catch (error) {
      // Only the server saying it has no call service is an answer: a request that did not get
      // through leaves what the page (and the device) kept.
      if (isCallServiceUnavailable(error) && current()) {
        serviceOff.set(account, true)
        setUnavailable(true)
      }
      throw error
    }
  }, { quiet }), [run, session, url, account])
  // Android's back key leaves the edit mode first, as 完成 does, before it leaves the tab.
  useFocusEffect(useCallback(() => {
    if (!editing)
      return
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setEditing(false)
      return true
    })
    return () => back.remove()
  }, [editing]))
  // One request per visit, also while the service is off: entering the page is the user asking. It is
  // quiet: the page shows what it has meanwhile (the list, its skeleton or the disabled notice).
  useFocusEffect(useCallback(() => {
    void load(true)
  }, [load]))
  return (
    <ProductPage
      title={tr('tab.calls')}
      root
      white
      {...task}
      error={unavailable ? '' : task.error}
      // Until the first answer, rows of the list's shape stand in for it; an empty state shown
      // first read as "no calls" and then jumped to the list.
      initialLoading={!task.hasSucceeded && !kept && !unavailable}
      onRetry={() => {
        void load()
      }}
      // Refreshed by pulling the list, like 消息; the page also reloads on every visit. The browser
      // has no pull-to-refresh, so it keeps a refresh button there.
      right={unavailable ? undefined : editing ? (
        <View style={{ flexDirection: 'row' }}>
          <HeaderAction title={tr('callHistory.clear')} danger disabled={task.busy || !records.length} onPress={() => setConfirmClear(true)} />
          <HeaderAction title={tr('common.done')} onPress={() => setEditing(false)} />
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          {Platform.OS === 'web' && (
            <ProductIconButton
              name='retry'
              label={tr('common.refresh')}
              busy={task.busy}
              onPress={() => {
                void load()
              }}
            />
          )}
          <HeaderAction title={tr('callHistory.edit')} disabled={!records.length} onPress={() => setEditing(true)} />
        </View>
      )}
      // The header button shows the browser's reload, so the page's own floating spinner stays away.
      refreshing={pulling || (Platform.OS === 'web' && task.busy)}
      onRefresh={() => {
        setPulling(true)
        void load().finally(() => setPulling(false))
      }}
      headerContent={unavailable ? undefined : (
        <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
          <ProductSegment
            value={filter}
            onChange={value => setFilter(value as 'all' | 'missed')}
            options={[
              { value: 'all', label: tr('callHistory.all') },
              { value: 'missed', label: tr('callHistory.missed') },
            ]}
          />
        </View>
      )}
    >
      {unavailable && (
        <ProductEmpty title={tr('callHistory.disabledTitle')} subtitle={tr('callHistory.disabledHint')} />
      )}
      {!unavailable && !shown.length && (task.hasSucceeded || !!kept) && (
        <ProductEmpty title={tr(filter === 'missed' ? 'callHistory.noMissed' : 'callHistory.none')} />
      )}
      {!unavailable && shown.map((call, index) => {
        const peer = call.caller === session.userID ? call.callee : call.caller
        const conversation =
          call.groupID || peer
            ? conversations.find(item =>
              call.groupID ? item.groupID === call.groupID : item.userID === peer
            )
            : undefined
        const name =
          conversation?.showName || (call.groupID ? tr('callHistory.groupNamed', { id: call.groupID }) : peer || tr('call.title'))
        return (
          <Pressable
            key={call.room}
            accessibilityRole='button'
            accessibilityLabel={tr('callHistory.callAgain', { name })}
            disabled={task.busy || editing}
            onPress={() => setAsked({
              name,
              call: () => {
                void run(async current => {
                  const targetID = call.groupID || peer
                  if (!targetID)
                    throw new ProductError('callHistory.contactUnavailable')
                  const id =
                    conversation?.conversationID ||
                    (await openConversation(targetID, call.groupID ? 3 : 1))
                  if (current())
                    await startConversationCall(
                      { groupID: call.groupID, userID: peer, showName: name },
                      id
                    )
                })
              },
            })}
            style={{
              flexDirection: 'row',
              paddingHorizontal: 20,
              height: 64,
              gap: 14,
              alignItems: 'center',
            }}
          >
            {editing && (
              <Pressable
                accessibilityRole='button'
                accessibilityLabel={tr('callHistory.deleteOne', { name })}
                disabled={task.busy || call.status === 'ringing' || call.status === 'accepted'}
                hitSlop={8}
                onPress={() => {
                  void remove(call.room)
                }}
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  backgroundColor: t.danger,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: call.status === 'ringing' || call.status === 'accepted' ? 0.35 : 1,
                }}
              >
                <View style={{ width: 10, height: 2, borderRadius: 1, backgroundColor: '#fff' }} />
              </Pressable>
            )}
            <ProductAvatar
              group={!!call.groupID}
              id={call.groupID || peer || call.room}
              title={name}
              uri={conversation?.faceURL}
              size={44}
            />
            <View
              style={{
                flex: 1,
                minWidth: 0,
                gap: 3,
                alignSelf: 'stretch',
                justifyContent: 'center',
                borderBottomWidth: index === shown.length - 1 ? 0 : 0.5,
                borderColor: t.line,
              }}
            >
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                <Text
                  numberOfLines={1}
                  style={{
                    flex: 1,
                    fontSize: 16,
                    lineHeight: 22,
                    fontWeight: '600',
                    color: ['missed', 'rejected'].includes(call.status) ? t.danger : t.text,
                  }}
                >
                  {name}
                </Text>
                <Text style={{ fontSize: 12, color: t.text3 }}>
                  {shortTime(call.ended || call.created, tr)}
                </Text>
              </View>
              <Text style={{ color: t.text2, fontSize: 13, lineHeight: 18 }}>
                {[tr(call.groupID ? 'call.group' : call.caller === session.userID ? 'callHistory.outgoing' : 'callHistory.incoming'), labels[call.status] ? tr(labels[call.status]) : call.status].join(' · ')}
                {call.connectedAt && call.durationSeconds !== undefined
                  ? ` · ${formatCallDuration(call.durationSeconds)}`
                  : ''}
              </Text>
            </View>
          </Pressable>
        )
      })}
      {!unavailable && shown.length > 0 && <ProductHint>{tr(editing ? 'callHistory.deleteHint' : 'callHistory.window')}</ProductHint>}
      {confirmClear && (
        <Confirm
          title={tr('callHistory.clearTitle')}
          message={tr('callHistory.clearMessage')}
          confirmLabel={tr('callHistory.clear')}
          busy={task.busy}
          error={task.error}
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => {
            void clear()
          }}
        />
      )}
      {asked && <CallConfirm name={asked.name} onCall={asked.call} onClose={() => setAsked(undefined)} />}
    </ProductPage>
  )
}
