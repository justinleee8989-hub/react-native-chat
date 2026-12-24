import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import XimCallKit, { type CallKitEvent } from '../../../modules/xim-call-kit'
import { calls, onSigningOut, useOpenIMSelector } from '../application/store'
import { diagnostic } from '../shared/diagnostics'
import { acceptWhenListed } from './accept-when-listed'
import { chatNames } from './caller-names'
import { systemMicrophone } from './system-microphone'
import { registerVoIPToken } from './voip-api'

/** How long a call ringing in the call banner may go unlisted here before it is taken for over. */
const UNLISTED_WAIT = 30000

/** `microphone`: as switched in the call banner, for a call not listed here yet. */
interface Shown { answered: boolean, listed: boolean, since: number, microphone?: boolean }

/**
 * One-to-one calls ringing in the iPhone's call banner (LiveCommunicationKit, iOS 17.4+) while the
 * app is not in front (docs/openim/IOS_CALLKIT_DESIGN_2026-12-23.md). The native side
 * (`modules/xim-call-kit`) reports the server's VoIP pushes to the system; here the app:
 * - registers this iPhone's VoIP token with the server, once connected, where the system has the
 *   banner (otherwise turns it off, and takes the token back), and takes it back on signing out;
 * - answers, declines or ends the call as the user does in the call banner;
 * - ends the call banner's call once the call is over here, and a ringing one when the app comes
 *   to the front, where it rings itself;
 * - keeps the names the call banner shows (its one-to-one chats') on the device;
 * - keeps the call's microphone the same in the call banner and the call page.
 */
export const useSystemCalls = XimCallKit ? useCallBanner : () => {}

function useCallBanner () {
  const native = XimCallKit!
  const session = useOpenIMSelector(state => state.session, [])
  const chatURL = useOpenIMSelector(state => state.config.chat, [])
  const connected = useOpenIMSelector(state => state.status === 'connected', [])
  const names = useOpenIMSelector(state => chatNames(state.conversations, true), [])
  const shown = useRef(new Map<string, Shown>())
  const signedIn = useRef(false)
  signedIn.current = !!session
  const flush = useRef(() => {})
  const watch = useRef(() => {})

  // The user's actions in the call banner, also those from before the app listened (it started
  // for them). Acted on once someone is signed in.
  useEffect(() => {
    const waiting: CallKitEvent[] = []
    const act = (event: CallKitEvent) => {
      const { room } = event
      diagnostic('SystemCall', { event: event.type })
      if (event.type === 'incoming' || event.type === 'answer') {
        const answered = event.type === 'answer'
        shown.current.set(room, { answered, listed: false, since: Date.now() })
        watch.current()
        if (answered)
          acceptWhenListed(room)
        else
          calls.recheck()
      } else if (event.type === 'decline') {
        shown.current.delete(room)
        void calls.decline(room).catch(() => {})
      } else if (event.type === 'mute') {
        // Kept for the call too, as its page may not be open yet (answered from the lock screen):
        // the call then connects as the call banner shows it.
        const shownCall = shown.current.get(room)
        if (shownCall)
          shownCall.microphone = !event.muted
        calls.setMediaPreference(room, 'microphone', !event.muted)
        systemMicrophone.changed(room, !event.muted)
      } else if (event.type === 'hangUp') {
        shown.current.delete(room)
        if (calls.snapshot().active?.room === room)
          void calls.finish().catch(() => {})
      } else {
        shown.current.delete(room)
      }
    }
    flush.current = () => {
      while (waiting.length && signedIn.current)
        act(waiting.shift()!)
    }
    const subscription = native.addListener('onEvent', event => {
      waiting.push(event)
      flush.current()
    })
    systemMicrophone.setReport((room, enabled) => void native.setMuted(room, !enabled).catch(() => {}))
    return () => {
      subscription.remove()
      flush.current = () => {}
      systemMicrophone.setReport(undefined)
    }
  }, [native])
  useEffect(() => {
    if (session)
      flush.current()
  }, [session])

  // The call banner's call ends with the call here: hung up, ended by the other side, answered or
  // declined on another device, or never listed here at all (checked every few seconds while the
  // banner has a call, for that).
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined
    const check = () => {
      const active = calls.snapshot().active
      for (const [room, call] of shown.current) {
        if (active?.room === room) {
          const first = !call.listed
          call.listed = true
          if (first && call.microphone !== undefined && active.media.microphone !== call.microphone)
            calls.setMediaPreference(room, 'microphone', call.microphone)
          continue
        }
        if (call.listed || Date.now() - call.since > UNLISTED_WAIT) {
          shown.current.delete(room)
          void native.reportEnded(room, call.listed ? 'ended' : 'failed')
        }
      }
      if (!shown.current.size && timer) {
        clearInterval(timer)
        timer = undefined
      }
    }
    watch.current = () => {
      timer ??= setInterval(check, 2000)
    }
    const unsubscribe = calls.subscribe(check)
    // In front the app rings itself: a call still ringing in the call banner stops there.
    const appState = AppState.addEventListener('change', state => {
      if (state !== 'active')
        return
      for (const [room, call] of shown.current)
        if (!call.answered) {
          shown.current.delete(room)
          void native.reportEnded(room, 'ended')
        }
    })
    return () => {
      unsubscribe()
      clearInterval(timer)
      watch.current = () => {}
      appState.remove()
    }
  }, [native])

  // This iPhone's VoIP token, where the system has the call banner (iOS 17.4+); below that it is
  // turned off, and a token given before is taken back (calls then ring in their notification).
  useEffect(() => {
    if (!session || !connected)
      return
    let current = true
    const give = (token: string) => {
      if (current && token)
        void registerVoIPToken(session, chatURL, token)
          .then(() => diagnostic('SystemCall', { registered: true }))
          .catch(error => diagnostic('SystemCall', { registered: false, error: String(error?.message || error) }))
    }
    const subscription = native.addListener('onToken', ({ token }) => give(token))
    void (async () => {
      const available = await native.available()
      diagnostic('SystemCall', { available })
      if (available) {
        await native.enable()
        give(await native.token())
        return
      }
      const had = await native.token()
      await native.disable()
      if (had && current)
        await registerVoIPToken(session, chatURL, '')
    })().catch(error => diagnostic('SystemCall', { setup: String(error?.message || error) }))
    return () => {
      current = false
      subscription.remove()
    }
  }, [native, session, chatURL, connected])

  // Signing out: the call banner stops ringing for this account, here and on the server.
  useEffect(() => onSigningOut(async (signedOut, url) => {
    await Promise.all([native.disable(), registerVoIPToken(signedOut, url, '')])
  }), [native])

  useEffect(() => {
    if (session)
      void native.setNames(JSON.parse(names) as Record<string, string>).catch(() => {})
  }, [native, names, session])
}
