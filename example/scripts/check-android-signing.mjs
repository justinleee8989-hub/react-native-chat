#!/usr/bin/env node
// Refuses an APK or AAB that is not signed with XIM's own key: run it on every package before it is
// handed out. The template's debug.keystore is public (the same file in every React Native app), so
// an APK signed with it can be replaced by anyone's "update" (plugins/withReleaseSigning.cjs).
//
//   node scripts/check-android-signing.mjs <app.apk|app.aab> [--expect <certificate SHA-256>]
//
// An APK is also checked for what a release must not carry (`releaseProblems`): cleartext traffic,
// backups, a bundle naming a local or plain-http server.
//
// --expect (or XIM_ANDROID_CERT_SHA256) is the release certificate's SHA-256, as printed by
// `keytool -list -v` or apksigner; with it, any other signer is refused too.

import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** SHA-256 of the React Native template's android/app/debug.keystore certificate (CN=Android Debug). */
export const templateDebugCertificate = 'fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c'

export function normalizeFingerprint (value) {
  const hex = String(value ?? '').replace(/[\s:]/g, '').toLowerCase()
  return /^[0-9a-f]{64}$/.test(hex) ? hex : null
}

/** The signers' SHA-256 fingerprints and names, from `apksigner verify --print-certs` or `keytool -printcert -jarfile`. */
export function parseSigners (output) {
  const digests = [...output.matchAll(/(?:certificate SHA-256 digest:|SHA256:)\s*([0-9A-Fa-f:]{64,95})/g)]
    .map(match => normalizeFingerprint(match[1])).filter(Boolean)
  const names = [...output.matchAll(/(?:certificate DN:|Owner:)\s*([^\n]+)/g)].map(match => match[1].trim())
  return { digests: [...new Set(digests)], names }
}

/** Why these signers must not be shipped, or null. */
export function signingProblem ({ digests, names }, expected) {
  if (!digests.length)
    return 'no signer found'
  if (digests.includes(templateDebugCertificate) || names.some(name => /CN=Android Debug\b/.test(name)))
    return 'signed with the public React Native debug.keystore'
  if (expected && digests.some(digest => digest !== expected))
    return `signed by ${digests.join(', ')}, expected ${expected}`
  return null
}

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

function fail (message) {
  console.error(`check-android-signing: ${message}`)
  process.exit(1)
}

function apksigner () {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
  const tools = sdk && existsSync(join(sdk, 'build-tools')) ? readdirSync(join(sdk, 'build-tools')).sort() : []
  const found = tools.map(version => join(sdk, 'build-tools', version, 'apksigner')).filter(existsSync).pop()
  return found ?? fail('apksigner not found: set ANDROID_HOME')
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const [file, flag, value] = process.argv.slice(2)
  if (!file || (flag && flag !== '--expect'))
    fail('usage: check-android-signing.mjs <app.apk|app.aab> [--expect <certificate SHA-256>]')
  const expectedText = flag ? value : process.env.XIM_ANDROID_CERT_SHA256
  const expected = expectedText ? normalizeFingerprint(expectedText) ?? fail('--expect is not a SHA-256 fingerprint') : null
  const output = file.endsWith('.aab')
    ? execFileSync('keytool', ['-printcert', '-jarfile', file], { encoding: 'utf8' })
    : execFileSync(apksigner(), ['verify', '--print-certs', file], { encoding: 'utf8' })
  const signers = parseSigners(output)
  const problem = signingProblem(signers, expected)
  if (problem)
    fail(`${file}: ${problem}`)
  console.log(`${file}: signed by ${signers.digests.join(', ')}${expected ? ' (as expected)' : ''}`)
  if (file.endsWith('.apk')) {
    const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
    const tools = sdk && existsSync(join(sdk, 'build-tools')) ? readdirSync(join(sdk, 'build-tools')).sort() : []
    const aapt2 = tools.map(version => join(sdk, 'build-tools', version, 'aapt2')).filter(existsSync).pop() ?? fail('aapt2 not found: set ANDROID_HOME')
    const manifest = execFileSync(aapt2, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', file], { encoding: 'utf8' })
    const bundle = execFileSync('unzip', ['-p', file, 'assets/index.android.bundle'], { encoding: 'latin1', maxBuffer: 256 * 1024 * 1024 })
    const problems = releaseProblems({ manifest, bundle })
    if (problems.length)
      fail(`${file}: not a release package: ${problems.join('; ')}`)
    console.log(`${file}: no cleartext, no backups, no local servers`)
  }
}
