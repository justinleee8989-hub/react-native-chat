// iOS only: the push notification entitlement (aps-environment) expo-notifications' own plugin adds,
// for the server's offline notifications (APNs, docs/openim/IOS_PUSH_TIER1_DESIGN_2026-12-23.md).
// Android has no push yet: expo-notifications is not linked there (package.json, autolinking) and
// its Android plugin, which would set up Firebase messaging, is not run.
// The iOS half is not exported on its own: this reads it from the package's build, a path an upgrade
// can move. scripts/ios-push-notifications-plugin.test.cjs fails if it did.
const IOS_PLUGIN = 'expo-notifications/plugin/build/withNotificationsIOS'

function iosPlugin () {
  try {
    const { withNotificationsIOS } = require(IOS_PLUGIN)
    if (typeof withNotificationsIOS === 'function')
      return withNotificationsIOS
  } catch {}
  throw new Error(`withIosPushNotifications: ${IOS_PLUGIN} no longer exports withNotificationsIOS; check expo-notifications' plugin after the upgrade`)
}

module.exports = function withIosPushNotifications (config) {
  return iosPlugin()(config, { enableRemoteNotifications: true })
}
