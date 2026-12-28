import { useEffect } from 'react'
import { PermissionsAndroid, Platform } from 'react-native'
import CallKeepAlive from '../../../modules/call-keep-alive'

let asked = false

/**
 * Android 13 and later show an app's notifications only once allowed. Without them a call that
 * rings with the app in the background shows nothing (IncomingCall.kt), and a call going on in the
 * background has no notification to bring it back. Asked once a run, once signed in: asked at the
 * first call instead, the system's question covered the call just placed (2026-12-29).
 */
export function useNotificationPermission (signedIn: boolean) {
  useEffect(() => {
    if (!signedIn || asked || !CallKeepAlive || Platform.OS !== 'android' || Number(Platform.Version) < 33)
      return
    asked = true
    const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
    void PermissionsAndroid.check(permission)
      .then(async allowed => {
        if (!allowed)
          await PermissionsAndroid.request(permission)
      })
      .catch(() => {})
  }, [signedIn])
}
