import React, { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import * as Crypto from 'expo-crypto'
import { calls, sendTextChecked, useOpenIM } from '../application/store'
import { ProductHint } from '../groups/group-ui'
import type { MessageKey } from '../i18n'
import { useT } from '../i18n'
import { storage } from '../infrastructure/storage/storage'
import { errorMessage } from '../shared/error-message'
import { isProductError, ProductError } from '../shared/product-error'
import { rememberedByKey } from '../shared/remembered'
import { Action } from '../shared/shared'
import { useTask } from '../shared/useTask'
import { ProductIcon } from '../ui/ProductIcon'
import { useProductTheme } from '../ui/theme'
import { callAuthority } from './authority-api'
import { CallMessageAction } from './CallMessage'
import { assertJoinableInvitation, formatCallInvitation, parseCallInvitation } from './invitation'
export async function startConversationCall (
  conversation: { groupID?: string, userID?: string, showName: string },
  conversationID: string
) {
  if (!conversation.groupID) {
    await calls.start(
      conversation.userID || '',
      conversation.showName,
      `imcall-${Crypto.randomUUID()}`
    )
    return
  }
  if (calls.snapshot().active)
    throw new ProductError('call.endCurrentFirst')
  const call = await calls.group(conversation.groupID, Crypto.randomUUID())
  void inviteGroupWhenConnected(conversationID, { room: call.room, expires: call.expires })
}
// The group is invited only once the caller is in the call: one who cannot connect (the call page
// says why and ends it) leaves no invitation to a call that is already over in the chat.
async function inviteGroupWhenConnected (conversationID: string, invite: { room: string, expires: number }) {
  if (!await calls.whenMediaReady(invite.room))
    return
  try {
    await sendTextChecked(conversationID, formatCallInvitation(invite))
  } catch {
    const sameCall = calls.snapshot().active?.room === invite.room
    if (sameCall)
      await calls.finish().catch(() => {})
    calls.notifyError(new ProductError(sameCall ? 'call.groupInviteFailedEnded' : 'call.groupInviteFailed'))
  }
}
export function StartCall ({ conversationID }: { conversationID: string }) {
  const tr = useT()
  const task = useTask()
  const { conversations } = useOpenIM('conversations')
  return (
    <>
      <Action
        title={tr('call.start')}
        disabled={task.busy}
        onPress={() => {
          void task.run(async () => {
            const conversation = conversations.find(
              item => item.conversationID === conversationID
            )
            if (!conversation)
              throw new ProductError('call.chatUnavailable')
            await startConversationCall(conversation, conversationID)
          })
        }}
      />
      {!!task.error && <ProductHint error>{task.error}</ProductHint>}
    </>
  )
}
/** What an invitation's join button says - a text's key, or the failure that stopped the check - and whether it joins. */
type InvitationStatus = { label: MessageKey | Error, available: boolean }
const CHECKING: InvitationStatus = { label: 'call.checking', available: false }
/**
 * The last status of each invitation seen in this run, by account and room. A card shown again (the
 * chat reopened, the card scrolled back into view) starts from it, not from 检查通话状态 again.
 */
const invitationStatuses = new Map<string, InvitationStatus>()
type SettledKey = 'call.ended' | 'call.invitationTimedOut'
/**
 * A call that is over or past its time never becomes joinable again: it is not asked about again,
 * in this run or after a restart. Kept on the device by account, the newest 500; signing out
 * forgets them (`forgetRemembered`).
 */
const settledInvitations = rememberedByKey<SettledKey>(500, { name: 'call-invitations-ended', storage })
const settledKey = (status: InvitationStatus): SettledKey | undefined =>
  isProductError(status.label) && (status.label.key === 'call.ended' || status.label.key === 'call.invitationTimedOut')
    ? status.label.key
    : undefined
/** A remembered ending as the card says it: one kept as 不要重发旧邀请 before 2026-12-16 reads 通话已结束. */
const settledLabel = (key: string) => new ProductError(key === 'call.invitationTimedOut' ? key : 'call.ended')
/**
 * What the card says about a check that found the call not joinable. A call over says 通话已结束
 * however the server said so: as a call no longer accepted, or as CallEnded (20204) for one it has
 * forgotten. The latter was asked about again every 10 seconds, and read 连接暂时失败 offline
 * (2026-12-16). 不要重发旧邀请 is said only to a press on 加入通话, not on every card.
 */
function invitationLabel (error: unknown): Error {
  if ((isProductError(error) && error.key === 'call.endedDontResend') || (error as { errCode?: unknown })?.errCode === 20204)
    return new ProductError('call.ended')
  return error instanceof Error ? error : new ProductError('call.failed')
}
// The server says when a group call ends (calls.watchRoom); this is for when that word is lost.
const RECHECK_MS = 10000

function useInvitationStatus (room: string | undefined) {
  const { session, config } = useOpenIM('session', 'config')
  const account = session ? `${session.userID}:${session.imToken}` : ''
  const key = room && session ? `${session.userID}:${room}` : ''
  const known = () => {
    const ended = room && account ? settledInvitations.get(account, room) : undefined
    return invitationStatuses.get(key) || (ended ? { label: settledLabel(ended), available: false } : CHECKING)
  }
  const [status, setStatus] = useState(known)
  // A card whose message now holds another invitation starts from that one's status.
  const [shownKey, setShownKey] = useState(key)
  if (shownKey !== key) {
    setShownKey(key)
    setStatus(known())
  }
  useEffect(() => {
    if (!room || !session || settledKey(invitationStatuses.get(key) || CHECKING))
      return
    let current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // A check under way when the server says the call changed may have been answered before: asked again once it is.
    let checking = false
    let again = false
    const show = (next: InvitationStatus) => {
      // Kept even when the card has gone meanwhile: it is shown again from this.
      invitationStatuses.set(key, next)
      if (current)
        setStatus(next)
    }
    const check = async () => {
      checking = true
      clearTimeout(timer)
      let next: InvitationStatus
      try {
        const result = await callAuthority(session, config.chat, { action: 'inspect', room })
        assertJoinableInvitation(result[0])
        next = { label: 'call.join', available: true }
      } catch (error) {
        next = { label: invitationLabel(error), available: false }
      }
      const ended = settledKey(next)
      if (ended)
        settledInvitations.set(account, room, ended)
      // A check that failed (offline, the server not answering) leaves what an earlier one found.
      const before = invitationStatuses.get(key)
      if (ended || next.available || !before || before === CHECKING)
        show(next)
      checking = false
      if (!current || ended)
        return
      if (again) {
        again = false
        void check()
      } else {
        timer = setTimeout(check, RECHECK_MS)
      }
    }
    const unwatch = calls.watchRoom(room, () => {
      if (!current)
        return
      if (checking)
        again = true
      else
        void check()
    })
    void (async () => {
      // Found over on an earlier run: shown as it was, and not asked about.
      const ended = await settledInvitations.load(account, room)
      if (ended)
        show({ label: settledLabel(ended), available: false })
      else if (current)
        void check()
    })()
    return () => {
      current = false
      clearTimeout(timer)
      unwatch()
    }
  }, [account, key, room, session, config.chat])
  return status
}
export function JoinCall ({ text, own }: { text: string, own?: boolean }) {
  const tr = useT()
  const t = useProductTheme()
  const task = useTask()
  const { session, config } = useOpenIM('session', 'config')
  const invite = parseCallInvitation(text)
  const { label, available } = useInvitationStatus(invite?.room)
  if (!invite)
    return null
  const color = own ? t.onAccent : t.text
  const labelText = typeof label === 'string' ? tr(label) : errorMessage(label, tr)
  return (
    <View style={{ width: 260 }}>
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
          <ProductIcon name='video' size={22} color={own ? t.onAccent : t.accent} />
        </View>
        <View>
          <Text style={{ color, fontSize: 15, fontWeight: '600' }}>{tr('call.invitation')}</Text>
          <Text style={{ color, opacity: 0.7, fontSize: 12, marginTop: 3 }}>{tr('call.validFor')}</Text>
        </View>
      </View>
      <CallMessageAction
        label={labelText}
        disabled={task.busy || !available}
        onPress={() => {
          void task.run(async () => {
            if (!session)
              return
            const result = await callAuthority(session, config.chat, {
              action: 'inspect',
              room: invite.room,
            })
            assertJoinableInvitation(result[0])
            await calls.join(invite.room)
          })
        }}
      >
        <View
          style={{
            paddingVertical: 11,
            paddingHorizontal: 14,
            borderTopWidth: 0.5,
            borderColor: own ? '#ffffff38' : t.line,
            opacity: task.busy || !available ? 0.6 : 1,
          }}
        >
          {/* Always two lines tall, whatever it says and at any text size: the status changes after
              the card is shown (检查通话状态, then the answer), and a card that grew pushed the whole
              history above it up. The card's width is fixed for the same reason. */}
          <Text style={{ fontSize: 14, lineHeight: 20 }}>{' \n '}</Text>
          <View style={{ position: 'absolute', top: 0, bottom: 0, left: 14, right: 14, justifyContent: 'center' }}>
            <Text numberOfLines={2} style={{ color, textAlign: 'center', fontSize: 14, lineHeight: 20 }}>{labelText}</Text>
          </View>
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
