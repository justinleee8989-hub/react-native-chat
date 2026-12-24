import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import CallKeepAlive from '../../../modules/call-keep-alive'
import { calls, useOpenIMSelector } from '../application/store'
import { useT } from '../i18n'
import { isAppActive } from '../shared/useAppActive'
import { acceptWhenListed } from './accept-when-listed'
import { callerName, chatNames } from './caller-names'

/**
 * A call ringing while the app is in the background, on Android
 * (docs/openim/IOS_CALLKIT_DESIGN_2026-12-23.md, 问题 A): the app's own ringing is paused there,
 * and nothing else rang. The system's incoming-call notification rings instead
 * (`modules/call-keep-alive`, IncomingCall.kt), with 接听 and 拒接; in front, the app rings itself
 * and the notification goes. It needs the app still running: a closed app hears of no call (there
 * is no push on Android yet).
 */
export function useSystemCalls () {
  const tr = useT()
  const names = useOpenIMSelector(state => chatNames(state.conversations), [])
  const named = useRef<Record<string, string>>({})
  named.current = JSON.parse(names) as Record<string, string>
  const words = useRef({ text: '', channel: '' })
  words.current = { text: tr('call.inviting'), channel: tr('call.incomingChannel') }

  // The notification rings while a call rings here with the app away.
  useEffect(() => {
    if (!CallKeepAlive)
      return
    const native = CallKeepAlive
    let ringing = ''
    const update = () => {
      const call = calls.snapshot().active
      const room = call?.phase === 'incoming' && !isAppActive() ? call.room : ''
      if (room === ringing)
        return
      if (ringing)
        native.stopRinging()
      ringing = room
      if (call && room)
        native.ring(room, callerName(call, named.current), words.current.text, words.current.channel)
    }
    const unsubscribe = calls.subscribe(update)
    const appState = AppState.addEventListener('change', update)
    update()
    return () => {
      unsubscribe()
      appState.remove()
      if (ringing)
        native.stopRinging()
    }
  }, [])

  // 接听 answers the call once the app has it listed; 拒接 declines it with the app still away.
  useEffect(() => {
    if (!CallKeepAlive)
      return
    const native = CallKeepAlive
    const act = () => {
      for (const action of native.takeCallActions())
        if (action.type === 'answer')
          acceptWhenListed(action.room)
        else
          void calls.decline(action.room).catch(() => {})
    }
    const subscription = native.addListener('onIncomingCallAction', act)
    act()
    return () => subscription.remove()
  }, [])
}
