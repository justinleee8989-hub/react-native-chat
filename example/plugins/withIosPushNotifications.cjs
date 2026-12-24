// iOS only: the push notification entitlement (aps-environment) expo-notifications' own plugin adds,
// for the server's offline notifications (APNs, docs/openim/IOS_PUSH_TIER1_DESIGN_2026-12-23.md).
// Android has no push yet: expo-notifications is not linked there (package.json, autolinking) and
// its Android plugin, which would set up Firebase messaging, is not run.
// The iOS half is not exported on its own: this reads it from the package's build, a path an upgrade
// can move. scripts/ios-push-notifications-plugin.test.cjs fails if it did.
const { withEntitlementsPlist } = require('expo/config-plugins')

const IOS_PLUGIN = 'expo-notifications/plugin/build/withNotificationsIOS'

function iosPlugin () {
  try {
    const { withNotificationsIOS } = require(IOS_PLUGIN)
    if (typeof withNotificationsIOS === 'function')
      return withNotificationsIOS
  } catch {}
  throw new Error(`withIosPushNotifications: ${IOS_PLUGIN} no longer exports withNotificationsIOS; check expo-notifications' plugin after the upgrade`)
}

// A call's notification rings with this (28 s: iOS plays a notification sound of at most 30 s, and the
// default one in its place when it is longer) and may break through a Focus (time-sensitive);
// docs/openim/IOS_CALL_NOTIFICATION_DESIGN_2026-12-23.md. Bundled here, it is also the call
// banner's ringtone (CallCenter.swift `ringtoneName`, withIosCallKit.cjs).
const CALL_SOUND = './assets/sounds/xim_ring.caf'
const TIME_SENSITIVE = 'com.apple.developer.usernotifications.time-sensitive'

function withIosPushNotifications (config) {
  const withPush = iosPlugin()(config, { enableRemoteNotifications: true, sounds: [CALL_SOUND] })
  return withEntitlementsPlist(withPush, next => {
    next.modResults[TIME_SENSITIVE] = true
    return next
  })
}

module.exports = withIosPushNotifications
module.exports.CALL_SOUND = CALL_SOUND
