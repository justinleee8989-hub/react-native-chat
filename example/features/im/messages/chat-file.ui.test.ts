import { beforeEach, expect, it, jest } from '@jest/globals'

const mockWritten: Uint8Array[] = []
const mockState = { canPreview: true, pickCancelled: false, notice: true }
jest.mock('react-native', () => ({ Platform: { OS: 'android' } }))
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => {}) }))
jest.mock('../application/store', () => ({ openProtectedChatFile: jest.fn() }))
jest.mock('./file-export-notice', () => ({ confirmFileExport: jest.fn(async () => mockState.notice) }))
jest.mock('expo-file-system', () => {
  class File {
    static canPreview = jest.fn(async () => mockState.canPreview)
    static preview = jest.fn(async () => {})
    uri: string
    constructor (uri: string) {
      this.uri = uri
    }
    open () {
      let read = false
      return {
        readBytes: async () => {
          if (read)
            return new Uint8Array(0)
          read = true
          return Uint8Array.of(1, 2, 3)
        },
        writeBytes: async (bytes: Uint8Array) => {
          mockWritten.push(bytes)
        },
        close: () => {},
      }
    }
    delete () {}
  }
  return {
    File,
    FileMode: { ReadOnly: 'r', WriteOnly: 'w' },
    Directory: {
      pickDirectoryAsync: jest.fn(async () => {
        if (mockState.pickCancelled)
          throw new Error('The file picker was cancelled by the user')
        return { createFile: jest.fn((name: string) => new File(`content://picked/${name}`)) }
      }),
    },
  }
})

const media = { url: 'https://files.example.test/c', mime: 'application/pdf', name: '季度报告.pdf', size: 3, width: 0, height: 0, duration: 0, key: 'k', noncePrefix: 'n', kind: 'file' as const }
const mocks = () => ({
  store: jest.requireMock<{ openProtectedChatFile: jest.Mock<(...args: unknown[]) => Promise<{ uri: string, dispose: () => void }>> }>('../application/store'),
  sharing: jest.requireMock<{ shareAsync: jest.Mock }>('expo-sharing'),
  fs: jest.requireMock<{ File: { preview: jest.Mock, canPreview: jest.Mock } }>('expo-file-system'),
})
const disposals: string[] = []
beforeEach(() => {
  jest.clearAllMocks()
  const { File, Directory } = jest.requireMock<{ File: { canPreview: jest.Mock<() => Promise<boolean>>, preview: jest.Mock<() => Promise<void>> }, Directory: { pickDirectoryAsync: jest.Mock<() => Promise<unknown>> } }>('expo-file-system')
  File.canPreview.mockImplementation(async () => mockState.canPreview)
  File.preview.mockImplementation(async () => {})
  Directory.pickDirectoryAsync.mockImplementation(async () => {
    if (mockState.pickCancelled)
      throw new Error('The file picker was cancelled by the user')
    const { File: Created } = jest.requireMock<{ File: new (uri: string) => unknown }>('expo-file-system')
    return { createFile: (name: string) => new Created(`content://picked/${name}`) }
  })
  const sharing = jest.requireMock<{ isAvailableAsync: jest.Mock<() => Promise<boolean>>, shareAsync: jest.Mock<() => Promise<void>> }>('expo-sharing')
  sharing.isAvailableAsync.mockImplementation(async () => true)
  sharing.shareAsync.mockImplementation(async () => {})
  jest.requireMock<{ confirmFileExport: jest.Mock<() => Promise<boolean>> }>('./file-export-notice').confirmFileExport.mockImplementation(async () => mockState.notice)
  Object.assign(mockState, { canPreview: true, pickCancelled: false, notice: true })
  mockWritten.length = 0
  disposals.length = 0
  let next = 0
  mocks().store.openProtectedChatFile.mockImplementation(async () => {
    const uri = `file:///cache/xim-e2ee/${++next}/${media.name}`
    return { uri, dispose: () => disposals.push(uri) }
  })
})

it('a tap shows the system viewer without the notice, keeping the file until the next one opens', async () => {
  const { openChatFile } = await import('./chat-file')
  const { confirmFileExport } = jest.requireMock<{ confirmFileExport: jest.Mock }>('./file-export-notice')
  await openChatFile(media)
  expect(mocks().fs.File.preview).toHaveBeenCalledWith(expect.objectContaining({ uri: `file:///cache/xim-e2ee/1/${media.name}` }), { title: media.name, mimeType: media.mime })
  expect(confirmFileExport).not.toHaveBeenCalled()
  expect(disposals).toEqual([])
  await openChatFile(media)
  expect(disposals).toEqual([`file:///cache/xim-e2ee/1/${media.name}`])
})

it('a file no viewer opens goes to the share sheet, after the notice', async () => {
  mockState.canPreview = false
  const { openChatFile } = await import('./chat-file')
  await openChatFile(media)
  expect(mocks().fs.File.preview).not.toHaveBeenCalled()
  // Shared as it was opened: not downloaded again.
  expect(mocks().sharing.shareAsync).toHaveBeenCalledWith(`file:///cache/xim-e2ee/1/${media.name}`, { mimeType: media.mime, dialogTitle: media.name })
  expect(mocks().store.openProtectedChatFile).toHaveBeenCalledTimes(1)
  expect(disposals).toHaveLength(1)
})

it('Android saves into the folder the user picks; a closed picker or a declined notice saves nothing', async () => {
  const { runChatFileAction } = await import('./chat-file')
  await expect(runChatFileAction('saveToPhone', media)).resolves.toBe('saved')
  expect(mockWritten).toEqual([Uint8Array.of(1, 2, 3)])
  expect(disposals).toHaveLength(1)
  mockState.pickCancelled = true
  await expect(runChatFileAction('saveToPhone', media)).resolves.toBe(false)
  mockState.notice = false
  await expect(runChatFileAction('openWith', media)).resolves.toBe(false)
  expect(mocks().store.openProtectedChatFile).toHaveBeenCalledTimes(1)
  expect(mocks().sharing.shareAsync).not.toHaveBeenCalled()
})
