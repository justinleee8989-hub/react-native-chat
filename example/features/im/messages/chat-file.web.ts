import type { EncryptedAttachmentDescriptor } from '../domain/types'
import { desktopOpenSink, hasDesktopFileOpen } from '../infrastructure/e2ee/web/file-open'
import { chooseExportSink } from '../infrastructure/e2ee/web/file-save'
import { protectedSession } from '../infrastructure/openim/client.web'
import { confirmFileExport } from './file-export-notice'
import type { ChatFileResult } from './file-result'

/** What the menu of a received file offers, in order (`file.<action>` is its label). */
export type ChatFileAction = 'open' | 'saveAs'
// The desktop app opens a file in its default app; a browser can only download it.
export const chatFileMenu: ChatFileAction[] = hasDesktopFileOpen() ? ['open', 'saveAs'] : ['saveAs']

const visible = () => document.visibilityState === 'visible'

/**
 * A click: the desktop app opens it in the file's default app; a browser saves it. 'revealed' when
 * the desktop app only showed it in its folder (a program or script is never started), for the
 * screen to say so.
 */
export async function openChatFile (media: EncryptedAttachmentDescriptor): Promise<'revealed' | undefined> {
  const done = await runChatFileAction(hasDesktopFileOpen() ? 'open' : 'saveAs', media)
  return done === 'revealed' ? done : undefined
}

/**
 * Resolves false when the user stops it (the notice, the picker), 'saved' once it is saved; 'done'
 * once opened, 'revealed' when the desktop app showed it in its folder instead.
 */
export async function runChatFileAction (action: ChatFileAction, media: EncryptedAttachmentDescriptor): Promise<ChatFileResult> {
  if (action === 'open' && hasDesktopFileOpen()) {
    const sink = await desktopOpenSink(media.name, media.size)
    await protectedSession().exportFile(media, sink, visible)
    return sink.result() === 'revealed' ? 'revealed' : 'done'
  }
  if (!await confirmFileExport())
    return false
  try {
    // Asked at once: the browser lets the save picker open only shortly after the user's click.
    await protectedSession().exportFile(media, await chooseExportSink(media.name, media.size, visible), visible)
  } catch (error) {
    if (isUserCancel(error))
      return false
    throw error
  }
  return 'saved'
}

/** The user closed a picker: nothing to say. */
export function isUserCancel (error: unknown) {
  return error instanceof DOMException ? error.name === 'AbortError' : error instanceof Error && /cancel/i.test(error.message)
}
