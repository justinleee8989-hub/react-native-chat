import { beforeEach, expect, it, jest } from '@jest/globals'
import { ImageManipulator } from 'expo-image-manipulator'
import { createVideoPlayer } from 'expo-video'
import { createAttachmentPreview } from './attachment-preview.native'
import { newAttachmentDirectory } from './temporary-media.native'

jest.mock('expo-file-system', () => ({
  File: class {
    uri: string
    exists = true
    constructor (uri: string) {
      this.uri = uri
    }
    get parentDirectory () {
      return { uri: this.uri.slice(0, this.uri.lastIndexOf('/')) }
    }
  },
}))
jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { supportsCacheSubdirectory: true, manipulate: jest.fn() },
  SaveFormat: { JPEG: 'jpeg' },
}))
jest.mock('expo-video', () => ({ createVideoPlayer: jest.fn() }))
jest.mock('./temporary-media.native', () => ({ newAttachmentDirectory: jest.fn() }))

const directory = { uri: 'file:///cache/xim-e2ee/unique', name: 'unique', exists: true, delete: jest.fn() }
const saveAsync = jest.fn<(options: { format: string, compress: number, cacheSubdirectory: string }) => Promise<{ uri: string }>>()
const image = { saveAsync, release: jest.fn() }
const renderAsync = jest.fn<() => Promise<typeof image>>()
const context = { renderAsync, release: jest.fn() }
const thumbnail = { release: jest.fn() }
const generateThumbnailsAsync = jest.fn<(time: number, options: { maxWidth: number, maxHeight: number }) => Promise<typeof thumbnail[]>>()
const player = { duration: 12, generateThumbnailsAsync, release: jest.fn() }
const capability = ImageManipulator as unknown as { supportsCacheSubdirectory: boolean }

beforeEach(() => {
  jest.clearAllMocks()
  capability.supportsCacheSubdirectory = true
  directory.exists = true
  directory.delete.mockImplementation(() => {
    directory.exists = false
  })
  jest.mocked(newAttachmentDirectory).mockReturnValue(directory as unknown as ReturnType<typeof newAttachmentDirectory>)
  jest.mocked(ImageManipulator.manipulate).mockReturnValue(context as unknown as ReturnType<typeof ImageManipulator.manipulate>)
  jest.mocked(createVideoPlayer).mockReturnValue(player as unknown as ReturnType<typeof createVideoPlayer>)
  renderAsync.mockResolvedValue(image)
  saveAsync.mockResolvedValue({ uri: `${directory.uri}/preview.jpg` })
  generateThumbnailsAsync.mockResolvedValue([thumbnail])
})

it('chooses an owned directory before saving and keeps it until the encrypted upload disposes it', async () => {
  const preview = await createAttachmentPreview({ type: 'image', uri: 'file:///picker/photo' })
  expect(ImageManipulator.manipulate).toHaveBeenCalledWith('file:///picker/photo', { maxWidth: 720, maxHeight: 720 })
  expect(saveAsync).toHaveBeenCalledWith({ format: 'jpeg', compress: 0.65, cacheSubdirectory: 'xim-e2ee/unique' })
  expect(directory.delete).not.toHaveBeenCalled()
  expect(image.release).toHaveBeenCalledTimes(1)
  expect(context.release).toHaveBeenCalledTimes(1)
  preview!.dispose()
  preview!.dispose()
  expect(directory.delete).toHaveBeenCalledTimes(1)
})

it('rejects an old binary before it writes into the common image cache', async () => {
  capability.supportsCacheSubdirectory = false
  await expect(createAttachmentPreview({ type: 'image', uri: 'file:///picker/photo' })).rejects.toThrow('updated native')
  expect(newAttachmentDirectory).not.toHaveBeenCalled()
  expect(ImageManipulator.manipulate).not.toHaveBeenCalled()
})

it('removes partial saves and releases all video and image references on failure', async () => {
  saveAsync.mockRejectedValueOnce(new Error('disk full'))
  await expect(createAttachmentPreview({ type: 'video', uri: 'file:///picker/movie' })).rejects.toThrow('disk full')
  expect(generateThumbnailsAsync).toHaveBeenCalledWith(0, { maxWidth: 720, maxHeight: 720 })
  expect(directory.delete).toHaveBeenCalledTimes(1)
  for (const resource of [image, context, thumbnail, player])
    expect(resource.release).toHaveBeenCalledTimes(1)
})

it('rejects output outside the owned directory without deleting unrelated files', async () => {
  saveAsync.mockResolvedValueOnce({ uri: 'file:///cache/ImageManipulator/unrelated.jpg' })
  await expect(createAttachmentPreview({ type: 'image', uri: 'file:///picker/photo' })).rejects.toThrow('escaped')
  expect(directory.delete).toHaveBeenCalledTimes(1)
})

it('does not create a preview for other attachments', async () => {
  await expect(createAttachmentPreview({ type: 'file', uri: 'file:///picker/document' })).resolves.toBeUndefined()
  expect(newAttachmentDirectory).not.toHaveBeenCalled()
})

it('cleans the preview if releasing a native reference fails and still releases later references', async () => {
  image.release.mockImplementationOnce(() => {
    throw new Error('release failed')
  })
  await expect(createAttachmentPreview({ type: 'video', uri: 'file:///picker/movie' })).rejects.toThrow('release failed')
  expect(directory.delete).toHaveBeenCalledTimes(1)
  for (const resource of [image, context, thumbnail, player])
    expect(resource.release).toHaveBeenCalledTimes(1)
})
