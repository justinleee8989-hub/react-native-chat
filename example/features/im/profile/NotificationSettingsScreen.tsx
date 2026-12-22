import React, { useCallback, useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { setNoticeGlobalMuted, showInAppNotice } from '../application/in-app-notice'
import { profile } from '../application/profile'
import { useOpenIM } from '../application/store'
import type { SelfProfile } from '../domain/profile'
import { ProductHint } from '../groups/group-ui'
import { useT } from '../i18n'
import { useTask } from '../shared/useTask'
import {
  canVibrate,
  setNoticePreview,
  setNoticeSound,
  setNoticeVibrate,
  useNoticePreview,
  useNoticeSound,
  useNoticeVibrate,
} from '../ui/preferences'
import { ProductCard, ProductRow, ProductSwitch } from '../ui/primitives'
import { ProductInset, ProductPage, ProductSection } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'

/** 我的 → 消息通知: the account's 全局免打扰, and how this device announces a message in the app. */
export default function NotificationSettingsScreen () {
  const { session } = useOpenIM('session')
  return session ? <NotificationSettings key={`${session.userID}:${session.imToken}`} /> : null
}

function NotificationSettings () {
  const tr = useT()
  const t = useProductTheme()
  const task = useTask()
  const { run } = task
  const [self, setSelf] = useState<SelfProfile>()
  const sound = useNoticeSound()
  const vibrate = useNoticeVibrate()
  const preview = useNoticePreview()
  const refresh = useCallback((quiet = false) => run(async current => {
    const user = await profile.self()
    if (current()) {
      setSelf(user)
      setNoticeGlobalMuted(user.globalRecvMsgOpt === 2)
    }
  }, { quiet }), [run])
  useEffect(() => {
    void refresh(true)
  }, [refresh])
  const muted = self?.globalRecvMsgOpt === 2
  const switchRow = (title: string, value: boolean, onChange: (value: boolean) => void, disabled = false) => (
    <ProductRow
      title={title}
      trailing={<ProductSwitch accessibilityLabel={title} value={value} disabled={disabled} onValueChange={onChange} />}
    />
  )
  const later = (title: string) => (
    <ProductRow
      title={title}
      trailing={<Text style={{ color: t.text3, fontSize: 15 }}>{tr('notifications.afterPush')}</Text>}
    />
  )
  return (
    <ProductPage
      title={tr('me.notifications')}
      backHref='/(tabs)/me'
      {...task}
      loading={!task.hasSucceeded}
      onRetry={() => {
        void refresh()
      }}
    >
      <View style={{ height: 12 }} />
      <ProductInset>
        <ProductCard>
          {switchRow(tr('me.doNotDisturb'), muted, next => {
            void run(async current => {
              await profile.muteNotifications(next)
              setNoticeGlobalMuted(next)
              if (current())
                setSelf(user => user && { ...user, globalRecvMsgOpt: next ? 2 : 0 })
            })
          }, task.busy || !self)}
        </ProductCard>
      </ProductInset>
      <ProductHint>
        {muted
          ? tr('settings.dndOnHint')
          : self?.globalRecvMsgOpt === 1 ? tr('settings.notReceivingHint') : tr('settings.receivingHint')}
      </ProductHint>
      <ProductSection>{tr('notifications.inApp')}</ProductSection>
      <ProductInset>
        <ProductCard>
          {switchRow(tr('notifications.sound'), sound, setNoticeSound)}
          {canVibrate && switchRow(tr('notifications.vibrate'), vibrate, setNoticeVibrate)}
          {switchRow(tr('notifications.preview'), preview, setNoticePreview)}
        </ProductCard>
      </ProductInset>
      <ProductHint>{tr('notifications.inAppHint')}</ProductHint>
      <View style={{ height: 12 }} />
      <ProductInset>
        <ProductCard>
          <ProductRow
            title={tr('notifications.try')}
            centered
            onPress={() => showInAppNotice({
              conversation: { conversationID: '', conversationType: 1, showName: tr('notifications.sampleName'), unreadCount: 0 },
              message: {
                clientMsgID: 'sample',
                sendTime: Date.now(),
                status: 2,
                contentType: 101,
                senderNickname: tr('notifications.sampleName'),
                textElem: { content: tr('notifications.sampleText') },
              },
            })}
          />
        </ProductCard>
      </ProductInset>
      <ProductSection>{tr('notifications.system')}</ProductSection>
      <ProductInset>
        <ProductCard>
          {later(tr('notifications.private'))}
          {later(tr('notifications.group'))}
          {later(tr('notifications.badge'))}
        </ProductCard>
      </ProductInset>
      <ProductHint>{tr('notifications.systemHint')}</ProductHint>
    </ProductPage>
  )
}
