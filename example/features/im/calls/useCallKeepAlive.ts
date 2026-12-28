import { useEffect } from 'react'
import CallKeepAlive from '../../../modules/call-keep-alive'
import { useT } from '../i18n'

// Keeps an Android call going while the app is in the background, with a notification that brings
// it back. Its one user is CallOverlay, from when the call is placed or answered: Android lets it
// start only while the app is in front. It starts again when the microphone or camera changes, so
// media allowed only later in the call is covered too (the service covers what is permitted).
export function useCallKeepAlive (call?: { title: string, microphone: boolean, camera: boolean }) {
  const tr = useT()
  const on = !!call && !!CallKeepAlive
  const title = call?.title || ''
  const microphone = !!call?.microphone
  const camera = !!call?.camera
  useEffect(() => {
    if (!on || !CallKeepAlive)
      return
    // Notifications are asked for once signed in (useNotificationPermission), not over the call.
    CallKeepAlive.start(title, tr('call.ongoing'), tr('call.channel'), camera)
  }, [on, title, microphone, camera, tr])
  useEffect(() => {
    if (!on || !CallKeepAlive)
      return
    const service = CallKeepAlive
    return () => service.stop()
  }, [on])
}
