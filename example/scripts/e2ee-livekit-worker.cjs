const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')

/** Keep LiveKit's crypto unchanged. Add bounded acknowledgements only after
 * its serialized key installation and sender transform setup have succeeded.
 * A different reviewed SDK artifact must be explicitly repinned, never guessed.
 */
module.exports = async function prepareLiveKitWorker (root, lock) {
  const directory = path.join(root, 'node_modules/livekit-client')
  const info = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'))
  const bytes = await fs.readFile(path.join(directory, 'dist/livekit-client.e2ee.worker.mjs'))
  if (!lock || info.version !== lock.version || crypto.createHash('sha256').update(bytes).digest('hex') !== lock.workerSha256)
    throw new Error('LiveKit media worker differs from the reviewed lock')
  let source = bytes.toString('utf8')
  const replaceOnce = (before, after) => {
    if (source.split(before).length !== 2)
      throw new Error('LiveKit encrypted media acknowledgement boundary changed')
    source = source.replace(before, after)
  }
  const key = 'yield setSharedKey(data.key, data.keyIndex, data.updateCurrentKeyIndex);'
  replaceOnce(key, key + `
          const proof = awaitXimProofPlaceholder;
          postMessage({ kind: 'ximKeyInstalled', data: { index: data.keyIndex ?? 0, proof } }, [proof]);`)
  // The published bundle uses a generator inside its queue, so preserve that
  // generator contract rather than adding an unawaited async callback.
  source = source.replace('awaitXimProofPlaceholder', "yield crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode('xim/livekit/key-ready/v1') }, data.key, 256)")
  const encode = 'pubCryptor.setupTransform(kind, data.readableStream, data.writableStream, data.trackId, data.codec, data.packetTrailer);'
  replaceOnce(encode, encode + "\n        postMessage({ kind: 'ximFrameReady', data: { trackId: data.trackId } });")
  const script = "cryptor.setupTransform(kind, transformer.readable, transformer.writable, trackId, codec, kind === 'encode' ? options.packetTrailer : undefined);"
  replaceOnce(script, script + "\n      if (kind === 'encode') postMessage({ kind: 'ximFrameReady', data: { trackId } });")
  return Buffer.from(source.replace(/\n\/\/# sourceMappingURL=.*$/, '\n'))
}
