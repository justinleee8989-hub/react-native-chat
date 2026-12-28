import assert from 'node:assert/strict'
import { test } from 'node:test'
import { releaseProblems } from './android-release-content.mjs'
import { compareVersions, normalizeFingerprint, parseSigners, signingProblem, templateDebugCertificate } from './check-android-signing.mjs'

const own = 'ab'.repeat(32)
const apksigner = digest => `Signer #1 certificate DN: CN=XIM Release, O=Forgelab\nSigner #1 certificate SHA-256 digest: ${digest}\nSigner #1 certificate SHA-1 digest: 00\n`

test('the template debug certificate is refused, by fingerprint or by name', () => {
  assert.match(signingProblem(parseSigners(apksigner(templateDebugCertificate))), /debug\.keystore/)
  assert.match(signingProblem({ digests: [own], names: ['CN=Android Debug, OU=Android, O=Unknown'] }), /debug\.keystore/)
})

test('an own key passes, and with --expect only that key does', () => {
  assert.equal(signingProblem(parseSigners(apksigner(own))), null)
  assert.equal(signingProblem(parseSigners(apksigner(own)), own), null)
  assert.match(signingProblem(parseSigners(apksigner('cd'.repeat(32))), own), /expected/)
})

test('keytool output for an AAB is read too', () => {
  const colon = own.match(/../g).join(':').toUpperCase()
  const signers = parseSigners(`Owner: CN=XIM Release\nCertificate fingerprints:\n\t SHA1: 00\n\t SHA256: ${colon}\n`)
  assert.deepEqual(signers.digests, [own])
  assert.equal(signingProblem(signers, own), null)
})

test('no signer, or a malformed fingerprint, is not accepted', () => {
  assert.equal(signingProblem(parseSigners('DOES NOT VERIFY')), 'no signer found')
  assert.equal(normalizeFingerprint('xyz'), null)
  assert.equal(normalizeFingerprint(own.toUpperCase().match(/../g).join(':')), own)
})

test('a release APK has no cleartext, no backups and no local or plain-http servers', () => {
  const manifest = (backup, extra = '') => `E: application (line=40)\n        A: http://schemas.android.com/apk/res/android:allowBackup(0x01010280)=${backup}\n${extra}`
  assert.deepEqual(releaseProblems({ manifest: manifest('false'), bundle: 'fetch("https://im.example.test") http://localhost:8081/assets http://www.w3.org' }), [])
  assert.deepEqual(releaseProblems({ manifest: manifest('true'), bundle: '' }), ['allowBackup is on'])
  assert.match(releaseProblems({ manifest: manifest('false', '        A: http://schemas.android.com/apk/res/android:networkSecurityConfig(0x01010527)=@0x7f150001\n'), bundle: '' })[0], /network security config/)
  assert.match(releaseProblems({ manifest: manifest('false', '        A: http://schemas.android.com/apk/res/android:usesCleartextTraffic(0x010104ec)=true\n'), bundle: '' })[0], /Cleartext/)
  assert.match(releaseProblems({ manifest: manifest('false'), bundle: 'ws://192.168.2.238:10001' })[0], /local server/)
  assert.match(releaseProblems({ manifest: manifest('false'), bundle: 'http://im.example.test/api' })[0], /plain-http/)
})

test('Hermes bytecode: a URL glued to the end of another string is still found', () => {
  const manifest = '        A: http://schemas.android.com/apk/res/android:allowBackup(0x01010280)=false\n'
  assert.match(releaseProblems({ manifest, bundle: 'Nieuw berichttp://im.example.test[1-36]' })[0], /plain-http/)
  assert.match(releaseProblems({ manifest, bundle: 'Spraakberichttp://127.0.0.1:1000800' })[0], /local server/)
})

test('a release APK has no TURN relay, but the SDP parser\'s own strings pass', () => {
  const manifest = 'A: android:allowBackup(0x01010280)=false'
  assert.deepEqual(releaseProblems({ manifest, bundle: 'turn:Tik turns:^ice-ufrag:(\\S*)' }), [])
  assert.match(releaseProblems({ manifest, bundle: '[{"urls":"turn:relay.example.test:3478","username":"u"}]' })[0], /TURN relay \(turn:relay\.example\.test:3478\)/)
  assert.match(releaseProblems({ manifest, bundle: 'xturns:203.0.113.7:5349' })[0], /TURN relay/)
})

test('build-tools versions sort as numbers, not strings', () => {
  assert.deepEqual(['36.0.0', '9.0.0', '36.0.0-rc1', '35.0.1', '100.0.0'].sort(compareVersions), ['9.0.0', '35.0.1', '36.0.0-rc1', '36.0.0', '100.0.0'])
})
