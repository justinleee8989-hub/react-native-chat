import { expect, it, jest } from '@jest/globals'

const mockFolders = new Set(['cache/xim-e2ee', 'cache/xim-e2ee/old-plaintext', 'cache/ordinary'])
const mockDeleted: string[] = []
let mockSequence = 0
jest.mock('expo-crypto', () => ({ randomUUID: () => `new-${++mockSequence}` }))
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'cache' },
  Directory: class {
    path: string
    constructor (...parts: string[]) {
      this.path = parts.join('/')
    }
    get exists () {
      return mockFolders.has(this.path)
    }
    create () {
      mockFolders.add(this.path)
    }
    delete () {
      mockDeleted.push(this.path)
      for (const folder of mockFolders)
        if (folder === this.path || folder.startsWith(`${this.path}/`))
          mockFolders.delete(folder)
    }
  },
}))
it('cleans a previous crashed session once without deleting current work or unrelated cache', async () => {
  const { initializeEncryptedMediaCache, newAttachmentDirectory } = await import('./temporary-media.native')
  initializeEncryptedMediaCache()
  newAttachmentDirectory()
  initializeEncryptedMediaCache()
  newAttachmentDirectory()
  expect(mockFolders.has('cache/xim-e2ee/old-plaintext')).toBe(false)
  expect(mockFolders.has('cache/ordinary')).toBe(true)
  expect(mockFolders.has('cache/xim-e2ee/new-1')).toBe(true)
  expect(mockFolders.has('cache/xim-e2ee/new-2')).toBe(true)
  expect(mockDeleted).toEqual(['cache/xim-e2ee'])
})
