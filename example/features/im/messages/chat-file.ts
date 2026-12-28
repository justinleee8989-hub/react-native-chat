import { Platform } from 'react-native'
import { Directory, File, FileMode } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { openProtectedChatFile } from '../application/store'
import type { EncryptedAttachmentDescriptor } from '../domain/types'
import { exportedFileName } from '../infrastructure/e2ee/attachment-name'
import { confirmFileExport } from './file-export-notice'
import type { ChatFileResult } from './file-result'

/** What the menu of a received file offers, in order (`file.<action>` is its label). */
export type ChatFileAction = 'openWith' | 'saveToPhone'
// iOS has no save of its own: its share sheet both saves (存储到"文件") and opens in another app.
export const chatFileMenu: ChatFileAction[] = Platform.OS === 'android' ? ['saveToPhone', 'openWith'] : ['saveToPhone']

// The file the system viewer shows. It is read while shown, after `File.preview` resolves, so it is
// removed when the next one opens (and the cache with the app's next start or sign-out).
let previewed: { dispose: () => void } | undefined

/**
 * A tap: the system viewer (Quick Look, or the app Android picks), else the share sheet. Never
 * 'revealed' on a phone: only the desktop app shows a file in its folder (`chat-file.web.ts`).
 */
export async function openChatFile (media: EncryptedAttachmentDescriptor): Promise<'revealed' | undefined> {
  const opened = await openProtectedChatFile(media)
  const file = new File(opened.uri)
  if (!await File.canPreview(file, { mimeType: media.mime }).catch(() => false)) {
    try {
      if (await confirmFileExport())
        await share(opened.uri, media)
    } finally {
      opened.dispose()
    }
    return undefined
  }
  previewed?.dispose()
  previewed = opened
  try {
    await File.preview(file, { title: media.name, mimeType: media.mime })
  } catch (error) {
    opened.dispose()
    previewed = undefined
    throw error
  }
  return undefined
}

/**
 * Resolves false when the user stops it (the notice, the picker), 'saved' once the file is where they
 * chose; 'done' after the share sheet, which does not say whether it saved.
 */
export async function runChatFileAction (action: ChatFileAction, media: EncryptedAttachmentDescriptor): Promise<ChatFileResult> {
  if (!await confirmFileExport())
    return false
  if (action === 'saveToPhone' && Platform.OS === 'android')
    return await saveToFolder(media) && 'saved'
  const opened = await openProtectedChatFile(media)
  try {
    await share(opened.uri, media)
  } finally {
    opened.dispose()
  }
  return 'done'
}

async function share (uri: string, media: EncryptedAttachmentDescriptor) {
  if (!await Sharing.isAvailableAsync())
    throw new Error('File sharing is unavailable')
  await Sharing.shareAsync(uri, { mimeType: media.mime, dialogTitle: media.name })
}

/** Android: a folder the user picks (the system's own picker), the file copied into it by parts. */
async function saveToFolder (media: EncryptedAttachmentDescriptor) {
  let folder: Directory
  try {
    folder = await Directory.pickDirectoryAsync()
  } catch (error) {
    if (isUserCancel(error))
      return false
    throw error
  }
  const opened = await openProtectedChatFile(media)
  try {
    const target = folder.createFile(exportedFileName(media.name), media.mime || 'application/octet-stream')
    const input = new File(opened.uri).open(FileMode.ReadOnly)
    try {
      const output = target.open(FileMode.WriteOnly)
      try {
        for (;;) {
          const bytes = await input.readBytes(1024 * 1024)
          if (!bytes.byteLength)
            break
          await output.writeBytes(bytes)
        }
      } finally {
        output.close()
      }
    } catch (error) {
      try {
        target.delete()
      } catch { /* A partial copy the provider kept is the user's to remove. */ }
      throw error
    } finally {
      input.close()
    }
  } finally {
    opened.dispose()
  }
  return true
}

/** The user closed a picker: nothing to say. */
export function isUserCancel (error: unknown) {
  return error instanceof Error && (error.name === 'AbortError' || /cancel/i.test(error.message))
}
