const { withInfoPlist } = require('expo/config-plugins')

/**
 * Incoming calls in the system's call banner (modules/xim-call-kit, LiveCommunicationKit with PushKit's VoIP
 * pushes): the app is started in the background for a VoIP push, which needs the `voip`
 * background mode. docs/openim/IOS_CALLKIT_DESIGN_2026-12-23.md. The banner's ringtone is the call
 * notification's sound, bundled by withIosPushNotifications.cjs (`CALL_SOUND`).
 */
module.exports = function withIosCallKit (config) {
  return withInfoPlist(config, next => {
    const modes = new Set(next.modResults.UIBackgroundModes || [])
    modes.add('voip')
    next.modResults.UIBackgroundModes = [...modes]
    return next
  })
}
