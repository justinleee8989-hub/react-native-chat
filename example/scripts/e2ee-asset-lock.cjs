const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

/** The Web keys worker loads only the freshly built wasm-bindgen output and the pinned LiveKit
 * E2EE worker. Refuse an incomplete or mixed lock before touching output directories.
 */
function requireE2eeAssetLock (lock) {
  if (lock?.schema !== 2 || lock.protocol !== 9 || lock.wasmBindgen !== '0.2.130')
    throw new Error('Unsupported E2EE asset lock')
  if (typeof lock.livekit?.version !== 'string' || !hash(lock.livekit.workerSha256))
    throw new Error('Review the LiveKit E2EE worker hash before preparing E2EE assets')
  return lock
}

module.exports = { requireE2eeAssetLock }
