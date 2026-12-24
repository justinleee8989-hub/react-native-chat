import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeFingerprint, parseSigners, signingProblem, templateDebugCertificate } from './check-android-signing.mjs'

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
