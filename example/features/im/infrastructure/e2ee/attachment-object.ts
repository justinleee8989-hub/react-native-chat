/** The upload `cause` OpenIM records as the object's group. Encrypted attachments are opaque files,
 * so they use the file group, which the server's cleanup job (openim-crontask deleteObjectType,
 * fileExpireTime) deletes after the attachment retention period. */
export const encryptedAttachmentCause = 'msg-file'
