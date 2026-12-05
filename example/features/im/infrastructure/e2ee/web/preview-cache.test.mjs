import assert from 'node:assert/strict'
import test from 'node:test'
import { ciphertextSize } from '../attachment-object.ts'
import { clearPreviewCache, dropPreview, keptPreview, previewFetch } from './preview-cache.ts'

// The origin's private file system, in memory.
function folder () {
  const files = new Map()
  const folders = new Map()
  return {
    files,
    async getDirectoryHandle (name, { create } = {}) {
      if (!folders.has(name) && !create)
        throw new DOMException('missing', 'NotFoundError')
      if (!folders.has(name))
        folders.set(name, folder())
      return folders.get(name)
    },
    async getFileHandle (name, { create } = {}) {
      if (!files.has(name) && !create)
        throw new DOMException('missing', 'NotFoundError')
      if (!files.has(name))
        files.set(name, new File([], name))
      return {
        kind: 'file',
        getFile: async () => files.get(name),
        createWritable: async () => {
          const parts = []
          return { write: async bytes => { parts.push(bytes) }, close: async () => { files.set(name, new File(parts, name)) }, abort: async () => {} }
        },
      }
    },
    async removeEntry (name) {
      if (!files.delete(name) && !folders.delete(name))
        throw new DOMException('missing', 'NotFoundError')
    },
    async * entries () {
      for (const name of files.keys())
        yield [name, await this.getFileHandle(name)]
    },
    folders,
  }
}
const root = folder()
Object.defineProperty(globalThis, 'navigator', { value: { storage: { getDirectory: async () => root } }, configurable: true })

const ciphertext = Uint8Array.from({ length: ciphertextSize(20) }, (_, index) => index)
function network () {
  const calls = []
  const fetch = async (url, init) => {
    calls.push(init.headers.Range ?? 'whole')
    if (url !== 'https://objects.test/signed')
      throw new Error('offline')
    return new Response(ciphertext, { status: 200 })
  }
  return { calls, fetch }
}
const read = async (fetch, start, end) => {
  const response = await fetch('https://objects.test/signed', { headers: { Range: `bytes=${start}-${end}` }, credentials: 'omit', signal: new AbortController().signal })
  return { status: response.status, range: response.headers.get('Content-Range'), bytes: [...new Uint8Array(await response.arrayBuffer())] }
}

test('a preview is downloaded whole once, then its ranges come from the kept ciphertext, offline too', async () => {
  const first = network()
  const size = ciphertext.byteLength
  assert.deepEqual(await read(previewFetch('https://objects.test/thumb', size, first.fetch), 2, 5), { status: 206, range: `bytes 2-5/${size}`, bytes: [2, 3, 4, 5] })
  assert.deepEqual(first.calls, ['whole'])
  assert.equal((await keptPreview('https://objects.test/thumb', size)).size, size)
  const offline = { fetch: async () => { throw new Error('offline') } }
  assert.deepEqual((await read(previewFetch('https://objects.test/thumb', size, offline.fetch), 0, 1)).bytes, [0, 1])
})

test('a download of another size is not kept; a dropped or signed-out preview is gone', async () => {
  const fetch = network().fetch
  await read(previewFetch('https://objects.test/other', ciphertext.byteLength + 1, fetch), 0, 1)
  assert.equal(await keptPreview('https://objects.test/other', ciphertext.byteLength + 1), undefined)
  await read(previewFetch('https://objects.test/thumb', ciphertext.byteLength, fetch), 0, 1)
  await dropPreview('https://objects.test/thumb')
  assert.equal(await keptPreview('https://objects.test/thumb', ciphertext.byteLength), undefined)
  await read(previewFetch('https://objects.test/thumb', ciphertext.byteLength, fetch), 0, 1)
  await clearPreviewCache()
  assert.equal(root.folders.size, 0)
})
