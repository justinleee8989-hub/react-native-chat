import React, { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react'
import { AppState, Platform, StyleSheet, View } from 'react-native'
import { calls, useOpenIM } from '../application/store'
import { useT } from '../i18n'
import { useMasterNavigation } from '../navigation/DesktopNavigation'
import { errorMessage } from '../shared/error-message'
import { showProductToast } from '../shared/ProductToast'
import { useTask } from '../shared/useTask'
import { ProductDarkModal, ProductOverlayFrame } from '../ui/ProductModal'
import { callPage } from './call-page'
import { CallControl, CallMediaRow, CallPresentation } from './CallPresentation'
import { useNotificationPermission } from './notification-permission'
import { putAwayCall } from './put-away'
import { useCallKeepAlive } from './useCallKeepAlive'
import { useRingtone } from './useRingtone'

/** How long the hand-over may cover the app if the call page never opens. */
const HANDOVER_MAX_MS = 4000
/** How long it stays under the call page once that is on screen, while it draws its first frames. */
const HANDOVER_AFTER_MS = 150

export default function CallOverlay () {
  const tr = useT()
  const { session, conversations } = useOpenIM('session', 'conversations')
  const state = useSyncExternalStore(calls.subscribe, calls.snapshot, calls.snapshot)
  const covered = useSyncExternalStore(callPage.subscribe, callPage.covered, callPage.covered)
  const task = useTask()
  useNotificationPermission(!!session)
  // The call the last press here was about. This overlay stays mounted from call to call, and a
  // failure is kept until the next press: an answer that failed offline was still said under the
  // next call placed, before anyone had answered it (2026-12-29). It is said only with its own call.
  const [taskRoom, setTaskRoom] = useState('')
  // The chat list keeps the chat it expects to open next laid out off-screen, as a /chats page:
  // pushed plainly, the call page went on top of it, and closing the call opened that chat
  // instead of going back to the list (2026-12-22). This lets it go first, as every page opened
  // from the list does.
  const openPage = useMasterNavigation()
  const navigated = useRef('')
  const call = state.active
  const runForCall = (work: () => Promise<void>) => {
    setTaskRoom(call?.room ?? '')
    void task.run(work)
  }
  const ringing = call?.phase === 'incoming' || call?.phase === 'outgoing'
  useEffect(() => {
    const timer = setInterval(calls.tick, 1000)
    // A call goes on while the app is in the background, ringing or connected.
    const subscription = AppState.addEventListener('change', status => {
      // A call that rang while the app was away may never have reached it as a message.
      if (status === 'active')
        calls.recheck()
    })
    return () => {
      clearInterval(timer)
      subscription.remove()
    }
  }, [])
  // A call answered and ended before it ever connected here passes in a toast, like the one the
  // call page shows when the other side ends it before the media connected. So does a dropped
  // call when no call page is open to say it.
  const sayNotice = useEffectEvent((notice: 'call.endedBeforeConnect' | 'call.droppedEnded') => showProductToast(tr(notice)))
  useEffect(() => {
    if (state.notice === 'call.endedBeforeConnect' || (state.notice === 'call.droppedEnded' && !callPage.covered()))
      sayNotice(state.notice)
  }, [state.notice])
  // A phone rings aloud whether the call is to be at the ear or on the speaker; on the web the
  // same button turns the call's sound, ringing included, off.
  const playRingtone = useRingtone(ringing && (Platform.OS !== 'web' || call?.media.speaker !== false))
  // Between the ringing modal closing and the call page showing, the chat under them would show
  // for a moment. A plain view that looks like the call page covers the app meanwhile, from the
  // very render the call connects in: on iOS no modal may open while another is open or closing,
  // but this is none. It goes once the page's modal is on screen.
  const shown = useSyncExternalStore(callPage.subscribe, callPage.shown, callPage.shown)
  const [handedOver, setHandedOver] = useState('')
  const handingOver = call?.phase === 'connected' && handedOver !== call.room ? call.room : ''
  useEffect(() => {
    if (!handingOver)
      return
    const timer = setTimeout(() => setHandedOver(handingOver), shown ? HANDOVER_AFTER_MS : HANDOVER_MAX_MS)
    return () => clearTimeout(timer)
  }, [handingOver, shown])
  useEffect(() => {
    if (!call) {
      navigated.current = ''
      return
    }
    if (call.phase === 'connected' && navigated.current !== call.room) {
      navigated.current = call.room
      openPage({
        pathname: '/chats/call',
        params: { room: call.room, expires: Date.now() + 15 * 60 * 1000, managed: '1' },
      })
    }
  }, [call, openPage])
  const conversation =
    call && (call.groupID || call.peer)
      ? conversations.find(item =>
        call.groupID ? item.groupID === call.groupID : item.userID === call.peer
      )
      : undefined
  const callName = conversation?.showName || call?.name || call?.peer || tr(call?.groupID ? 'call.group' : 'call.title')
  // Placed or answered with the app in front, the call keeps the app running from then on: Android
  // lets the service start only there, and a call answered while the caller had gone to the
  // background connected only once the app came back, its microphone silenced meanwhile.
  useCallKeepAlive(call && call.phase !== 'incoming' ? { title: callName, microphone: call.media.microphone, camera: call.media.camera } : undefined)
  if (session && call && handingOver)
    return (
      <View style={[StyleSheet.absoluteFill, { zIndex: 1000 }]}>
        <ProductOverlayFrame>
          <CallPresentation
            group={!!call.groupID}
            name={callName}
            id={call.groupID || call.peer || ''}
            uri={conversation?.faceURL}
            status={tr('call.preparing')}
          >
            <CallMediaRow microphone={call.media.microphone} speaker={call.media.speaker} camera={call.media.camera} disabled />
            <CallControl label={tr('call.hangUp')} icon='phone' tone='red' disabled onPress={() => {}} />
          </CallPresentation>
        </ProductOverlayFrame>
      </View>
    )
  // On iOS this modal could not open over the call page, open or closing, and would take every
  // touch unseen: it waits, ringing meanwhile, and shows once the page has closed.
  if (!session || (covered && Platform.OS === 'ios'))
    return null
  const visible = !!call && call.phase !== 'connected'
  // A dropped call is said on its own page, which closes by itself, or in a toast.
  const showNotice = !!state.error
  if (!visible && !showNotice)
    return null
  const finish = () => {
    if (!task.busy)
      runForCall(calls.finish)
  }
  return (
    <ProductDarkModal
      visible
      transparent
      animationType='fade'
      onRequestClose={() => {
        if (call)
          (putAwayCall ?? finish)()
        else
          calls.dismiss()
      }}
    >
      <CallPresentation
        group={!!call?.groupID}
        name={visible ? callName : tr('call.noticeTitle')}
        id={call?.groupID || call?.peer || ''}
        uri={conversation?.faceURL}
        status={
          visible
            ? call?.phase === 'incoming'
              ? tr('call.inviting')
              : call?.phase === 'accepting'
                ? tr('call.answering')
                : tr('call.ringing')
            : state.notice ? tr(state.notice) : ''
        }
        error={errorMessage(state.error, tr) || (!!call && taskRoom === call.room ? task.error : '')}
      >
        {visible ? (
          call?.phase === 'incoming' ? (
            <View style={{ flexDirection: 'row', gap: 72 }}>
              <CallControl
                label={tr('call.decline')}
                icon='phone'
                tone='red'
                disabled={task.busy}
                onPress={finish}
              />
              <CallControl
                label={tr('call.accept')}
                icon='phone'
                tone='green'
                disabled={task.busy}
                onPress={() => {
                  runForCall(calls.accept)
                }}
              />
            </View>
          ) : (
            <>
              <View style={{ flexDirection: 'row', gap: 26, marginBottom: 34 }}>
                <CallControl
                  label={call?.media.microphone ? tr('call.microphone') : tr('call.muted')}
                  icon={call?.media.microphone ? 'mic' : 'micOff'}
                  active={call?.media.microphone}
                  disabled={task.busy}
                  onPress={() => {
                    if (call)
                      calls.setMediaPreference(call.room, 'microphone', !call.media.microphone)
                  }}
                />
                <CallControl
                  label={Platform.OS === 'web' ? tr('call.sound') : tr('call.speaker')}
                  icon='speaker'
                  active={call?.media.speaker}
                  onPress={() => {
                    if (call) {
                      calls.setMediaPreference(call.room, 'speaker', !call.media.speaker)
                      if (!call.media.speaker)
                        playRingtone()
                    }
                  }}
                />
                <CallControl
                  label={tr('call.camera')}
                  icon='video'
                  active={call?.media.camera}
                  disabled={task.busy}
                  onPress={() => {
                    if (call)
                      calls.setMediaPreference(call.room, 'camera', !call.media.camera)
                  }}
                />
              </View>
              <CallControl
                label={tr('common.cancel')}
                icon='phone'
                tone='red'
                disabled={task.busy}
                onPress={finish}
              />
            </>
          )
        ) : (
          <CallControl label={tr('call.gotIt')} icon='check' onPress={calls.dismiss} />
        )}
      </CallPresentation>
    </ProductDarkModal>
  )
}
