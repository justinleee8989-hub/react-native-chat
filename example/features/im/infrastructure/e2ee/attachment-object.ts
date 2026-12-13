/** The upload `cause` OpenIM records as the object's group. Encrypted attachments are opaque files,
 * so they use the file group, which the server's cleanup job (openim-crontask deleteObjectType,
 * fileExpireTime) deletes after the attachment retention period. */
export const encryptedAttachmentCause = 'msg-file'

/** The stored size of an attachment of `plaintextBytes`: one 16-byte tag per 64 KiB chunk. */
export function ciphertextSize (plaintextBytes: number) {
  return plaintextBytes + Math.max(1, Math.ceil(plaintextBytes / (64 * 1024))) * 16
}

// Thumbnails and video covers, as the server keeps them: ciphertext only, opened again on each
// showing like a download would be. Kept across starts in this folder, emptied at sign-out.
export const previewCacheFolder = 'xim-e2ee-previews'
/** Past this, the previews kept longest are removed first. */
export const previewCacheLimit = 64 * 1024 * 1024
// Photos' full images, kept the same way but apart: in the previews' folder a few large photos
// removed every thumbnail, and offline the chat's photos showed blank.
export const originalCacheFolder = 'xim-e2ee-originals'
export const originalCacheLimit = 64 * 1024 * 1024
