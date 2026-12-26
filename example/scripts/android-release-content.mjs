// What a release Android package must not carry besides a debug signature: a release-content
// policy, kept apart from the signing check (check-android-signing.mjs runs both on an APK).

/**
 * What a release APK must not carry besides a debug signature (FRONTEND_SECURITY_REVIEW_2026-12-24.md
 * 低-10, 中-5): cleartext traffic or a network security config (the local QA plugin), app backups,
 * or a bundle that talks to a local or plain-http server. `manifest` is `aapt2 dump xmltree` of
 * AndroidManifest.xml, `bundle` the JS bundle's text.
 */
export function releaseProblems ({ manifest, bundle }) {
  const problems = []
  const attribute = name => new RegExp(`A: (?:http://schemas.android.com/apk/res/)?android:${name}\\([^)]*\\)=([^\\s]+)`).exec(manifest)?.[1]
  const on = value => value !== undefined && /^(?:true|0xffffffff|-1)\b/i.test(value.replace(/^\(type 0x12\)/, ''))
  if (on(attribute('usesCleartextTraffic')))
    problems.push('usesCleartextTraffic is on')
  if (attribute('networkSecurityConfig') !== undefined)
    problems.push('it has a network security config (the local QA network plugin)')
  if (attribute('allowBackup') === undefined || on(attribute('allowBackup')))
    problems.push('allowBackup is on')
  // React Native's own code names Metro (localhost:8081) for development assets: that one is not ours.
  const local = /(?:https?|wss?):\/\/(?:127\.0\.0\.1|localhost(?!:8081\b)|10\.0\.2\.2|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(?::\d+)?\/?/.exec(bundle)
  if (local)
    problems.push(`the bundle names a local server (${local[0]})`)
  // No \b: Hermes bytecode shares string prefixes, so a URL can follow another string's last letters.
  const plain = /(?:http|ws):\/\/(?:im|chat|api|openim)[\w.-]*\.[a-z]{2,}/i.exec(bundle)
  if (plain)
    problems.push(`the bundle names a plain-http server (${plain[0]})`)
  // A TURN server in the bundle is a call relay (EXPO_PUBLIC_CALL_RELAY_ICE_SERVERS, QA builds only):
  // its account would ship to everyone. The SDP parser's own "turns:" strings have no host after them.
  const relay = /turns?:(?:\[[0-9a-f:]+\]|\d{1,3}(?:\.\d{1,3}){3}|[a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::\d+)?/i.exec(bundle)
  if (relay)
    problems.push(`the bundle names a TURN relay (${relay[0]}): unset EXPO_PUBLIC_CALL_RELAY_ICE_SERVERS`)
  return problems
}
