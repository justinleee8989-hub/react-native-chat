import { File } from 'expo-file-system'
import { ImageManipulator, SaveFormat, type ImageManipulatorContext, type ImageRef } from 'expo-image-manipulator'
import { createVideoPlayer, type VideoThumbnail } from 'expo-video'
import type { MediaInput } from '../../domain/types'
import { newAttachmentDirectory } from './temporary-media.native'

export interface AttachmentPreview {
  file: File
  duration: number
  dispose: () => void
}

// Shown as the photo itself in its message (`ProtectedMedia`): sharp on a phone screen at that size.
const bounds = { maxWidth: 720, maxHeight: 720 }

export async function createAttachmentPreview (media: MediaInput): Promise<AttachmentPreview | undefined> {
  if (media.type !== 'image' && media.type !== 'video')
    return
  const native = ImageManipulator as typeof ImageManipulator & { supportsCacheSubdirectory?: boolean }
  if (native.supportsCacheSubdirectory !== true)
    throw new Error('Encrypted previews require an updated native application')

  // Choose the directory before native code writes, including interrupted saves.
  const directory = newAttachmentDirectory()
  const dispose = () => {
    if (directory.exists)
      directory.delete()
  }
  let player: ReturnType<typeof createVideoPlayer> | undefined
  let thumbnail: VideoThumbnail | undefined
  let context: ImageManipulatorContext | undefined
  let image: ImageRef | undefined
  try {
    try {
      player = media.type === 'video' ? createVideoPlayer(media.uri) : undefined
      thumbnail = player ? (await player.generateThumbnailsAsync(0, bounds))[0] : undefined
      const source = player ? thumbnail : media.uri
      if (!source)
        throw new Error('Attachment preview is unavailable')
      context = ImageManipulator.manipulate(source, bounds)
      image = await context.renderAsync()
      const options = { format: SaveFormat.JPEG, compress: 0.65, cacheSubdirectory: `xim-e2ee/${directory.name}` }
      const preview = await image.saveAsync(options)
      const file = new File(preview.uri)
      if (file.parentDirectory.uri !== directory.uri || !file.exists)
        throw new Error('Attachment preview escaped its temporary directory')
      return { file, duration: player?.duration || 0, dispose }
    } finally {
      releaseReferences([image, context, thumbnail, player])
    }
  } catch (error) {
    dispose()
    throw error
  }
}

function releaseReferences (resources: ({ release: () => void } | undefined)[]) {
  let failed = false
  let failure: unknown
  for (const resource of resources)
    try {
      resource?.release()
    } catch (error) {
      failed = true
      failure = error
    }
  if (failed)
    throw failure
}
