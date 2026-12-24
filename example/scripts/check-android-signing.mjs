#!/usr/bin/env node
// Refuses an APK or AAB that is not signed with XIM's own key: run it on every package before it is
// handed out. The template's debug.keystore is public (the same file in every React Native app), so
// an APK signed with it can be replaced by anyone's "update" (plugins/withReleaseSigning.cjs).
//
//   node scripts/check-android-signing.mjs <app.apk|app.aab> [--expect <certificate SHA-256>]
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
}
