import { connectionStatus, isReachable } from '../application/connection-status'
import { openEncryptedEdit } from '../application/store'
import type { Session } from '../domain/types'
import { client } from '../infrastructure/openim/client'
import { createAssetsPager } from './assets'
import { createMessageProjectionService } from './projection'

/**
 * The chat's photos, files and links, read from its history on this device, decrypted. The server's
 * history holds only ciphertext: read from it, every chat (all end-to-end encrypted) showed none.
 */
export function createConversationAssetsPager (session: Session, url: string, isCurrent: () => boolean) {
  const projection = createMessageProjectionService(session, url)
  return createAssetsPager({
    history: (conversationID, cursor) => client.history(conversationID, cursor),
    project: (conversationID, messageIDs) => projection.load(conversationID, messageIDs),
    openEdit: openEncryptedEdit,
    isCurrent,
    delay: ms => new Promise(resolve => setTimeout(resolve, ms)),
    // Offline the edits never come: the page showed nothing for the wait (2026-12-12).
    offline: () => !isReachable(connectionStatus()),
  })
}
