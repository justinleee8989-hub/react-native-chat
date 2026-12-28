/** OpenIM's refusal of a single-chat message by the peer: blocked (1302) or not a friend (1303). */
export type PeerRefusal = 1302 | 1303

/** What an opened attachment is for: shown in the app, or handed to the system or another app. */
export type AttachmentPurpose = 'show' | 'export'

export interface EncryptedAttachmentDescriptor {
  url: string
  thumb?: string
  thumbSize?: number
  thumbPurpose?: 'thumbnail' | 'cover'
  kind?: 'image' | 'video' | 'voice' | 'file'
  key: string
  noncePrefix: string
  name: string
  mime: string
  size: number
  width: number
  height: number
  duration: number
}

export interface MessageSearchMatch { start: number, end: number }

export interface IMMessage {
  clientMsgID: string
  ex?: string
  cardElem?: ContactCard
  locationElem?: LocationInput
  seq?: number
  sendID?: string
  recvID?: string
  groupID?: string
  sendTime: number
  createTime?: number
  status: number
  contentType: number
  senderNickname?: string
  senderFaceUrl?: string
  textElem?: { content: string }
  customElem?: { data: string, extension: string, description: string }
  /** Decrypted content or a protected composer draft. Never persist it to the home snapshot. */
  encryptedText?: true
  /** Local search preview offsets in UTF-16. Never persist or send to the SDK. */
  searchMatch?: MessageSearchMatch
  /**
   * An encrypted edit or revocation of `target` by `sendID`: an edit opened from chat's sealed
   * record (`applyEncryptedEdit`), or a control message an earlier version sent. It is not a bubble
   * of its own: the runtime applies it to the target once that is loaded (`applyEncryptedControls`).
   */
  encryptedControl?: { target: string, type: 'edit' | 'revoke', text?: string, at: number }
  encryptedPending?: true
  /**
   * The peer did not accept this message (OpenIM 1302: the peer blocked the sender; 1303: not the
   * peer's friend). Kept in memory only, beside status 3, to say why it failed.
   */
  sendRefused?: PeerRefusal
  encryptedForward?: true
  /** Could not be opened: `unverified` when it failed its signature or decryption check, which no retry fixes. */
  encryptedUnavailable?: true | 'unverified'
  encryptedAttachment?: EncryptedAttachmentDescriptor
  /**
   * A quoted message known only from the reply that quotes it (not loaded here): the kind of file
   * it was, so the quote reads 图片 or 视频 rather than its file name. Its `fileElem` is the name.
   */
  quotedAttachmentKind?: NonNullable<EncryptedAttachmentDescriptor['kind']>
  protectedUpload?: MediaInput
  atTextElem?: { text: string, atUserList: string[], atUsersInfo?: { atUserID: string, groupNickname: string }[] }
  quoteElem?: { text: string, quoteMessage: IMMessage }
  notificationElem?: { detail: string }
  isRead?: boolean
  uploadProgress?: number
  pictureElem?: {
    sourcePath?: string
    sourcePicture?: { url?: string, width?: number, height?: number }
    snapshotPicture?: { url?: string }
  }
  soundElem?: { sourceUrl?: string, soundPath?: string, duration?: number }
  videoElem?: { videoUrl?: string, videoPath?: string, duration?: number }
  fileElem?: { sourceUrl?: string, filePath?: string, fileName?: string, fileSize?: number }
  /** Display-only edits/reactions supplied by the message extras service. Never send to the SDK. */
  projection?: { text?: string, editedAt?: number, reactions?: Record<string, Record<string, boolean>>, revision: number }
}
export interface GroupMessageReadInfo { readCount: number, unreadCount: number }
export interface GroupMessageReadGuard { readInfo: GroupMessageReadInfo | undefined, userID: string, imToken: string, chatToken: string }
export interface Conversation {
  conversationID: string
  conversationType: number
  userID?: string
  groupID?: string
  showName: string
  faceURL?: string
  unreadCount: number
  latestMsg?: string
  /**
   * Only on a row from the home cache, which leaves out an encrypted chat's last message: when that
   * message was sent, so the row keeps its place in the list until the real one is read.
   */
  snapshotTime?: number
  draftText?: string
  isPinned?: boolean
  recvMsgOpt?: number
  ex?: string
  /** 自动删除消息: whether it is on and its time in seconds. */
  isMsgDestruct?: boolean
  msgDestructTime?: number
}
export interface Session {
  userID: string
  imToken: string
  chatToken?: string
}
export interface ServerConfig {
  chat: string
  api: string
  ws: string
}
export interface IMClient {
  login: (session: Session, config: ServerConfig) => Promise<void>
  synchronizeProtectedGroups?: () => Promise<void>
  encryptionDeviceRevoked?: () => Promise<boolean>
  prepareLogout?: () => Promise<void>
  logout: (options?: { preserveEncryptionDevice: boolean }) => Promise<void>
  /** Tells the SDK the network may have changed, so it reconnects now rather than at its next retry. */
  networkChanged?: () => Promise<unknown>
  on: (event: string, handler: (data: unknown) => void) => () => void
  /** Native only: an encrypted operation learned this device was revoked. Confirm before signing out. */
  onEncryptionDeviceRevoked?: (handler: () => void) => () => void
  conversations: (offset: number) => Promise<Conversation[]>
  conversation: (sourceID: string, sessionType?: number) => Promise<Conversation>
  history: (
    id: string,
    startClientMsgID: string
  ) => Promise<{ messageList: IMMessage[], isEnd: boolean, cursor?: string }>
  createLocation: (location: LocationInput) => Promise<IMMessage>
  createCard: (card: ContactCard) => Promise<IMMessage>
  createMedia: (media: MediaInput) => Promise<IMMessage>
  createText: (text: string) => Promise<IMMessage>
  createQuote: (text: string, message: IMMessage) => Promise<IMMessage>
  createForward: (message: IMMessage) => Promise<IMMessage>
  revoke: (conversationID: string, clientMsgID: string) => Promise<unknown>
  search: (conversationID: string, keyword: string, page: number) => Promise<{ messages: IMMessage[], total: number }>
  send: (message: IMMessage, conversation: Conversation) => Promise<IMMessage>
  /** Stops a send still uploading its attachment before the message goes out; the send then fails. */
  cancelSend?: (clientMsgID: string) => void
  protectsLocalOutbox?: (conversation: Conversation) => boolean
  createProtectedMediaForward?: (media: EncryptedAttachmentDescriptor) => Promise<IMMessage>
  createProtectedMedia?: (media: MediaInput) => Promise<IMMessage>
  // 'show': only shown in the app (a picture may then be decrypted in memory, its uri a data: URI);
  // 'export' (default): a file the system or another app may open.
  openProtectedFile?: (media: EncryptedAttachmentDescriptor, role?: 'original' | 'thumbnail', purpose?: AttachmentPurpose) => Promise<{ uri: string, dispose: () => void }>
  createProtectedStructuredForward?: (message: IMMessage) => Promise<IMMessage>
  createProtectedMention?: (text: string, members: { userID: string, nickname?: string }[]) => Promise<IMMessage>
  /** The sealed body of an edit to one's own encrypted message, for chat's edit record. */
  sealProtectedEdit?: (conversation: Conversation, target: string, text: string) => Promise<string>
  /** An edit chat keeps sealed for `source`, opened and verified as its author's. */
  openProtectedEdit?: (conversationID: string, source: Pick<IMMessage, 'clientMsgID' | 'sendID'>, sealed: string, at: number) => Promise<string>
  createProtectedText?: (text: string, quote?: IMMessage, forward?: boolean) => Promise<IMMessage>
  /** Opens again messages that could not be opened when they came (`encryptedUnavailable`). */
  reopenProtected?: (messages: IMMessage[], conversationID: string) => Promise<IMMessage[]>
  synchronizeProtectedConversation?: (conversation: Conversation, membershipChanged: boolean) => Promise<void>
  protectedPendingMessages?: (conversation: Conversation) => Promise<IMMessage[]>
  stageProtectedMessage?: (message: IMMessage, conversation: Conversation) => Promise<void>
  read: (id: string) => Promise<unknown>
  /** Ask the SDK to pull what the server holds now; a message sent just after a connect can miss the push. */
  catchUp?: () => Promise<void>
  /** Called as soon as the connection is back, before anything waiting for it is sent. */
  reconnected?: () => void
  /** iOS: the device's APNs token, for the server's offline notifications. */
  registerPushToken?: (token: string) => Promise<unknown>
  /**
   * iOS: in the background the server notifies the device (APNs) instead of sending over the
   * connection, which iOS suspends with the app.
   */
  setBackground?: (background: boolean) => Promise<unknown>
  /** The app icon's count, which the server also counts on from for its next notification. */
  setBadge?: (count: number) => Promise<unknown>
}

export interface MediaInput {
  type: 'image' | 'video' | 'file' | 'audio'
  uri: string
  name?: string
  mimeType?: string
  width?: number
  height?: number
  duration?: number
}

export interface LocationInput {
  latitude: number
  longitude: number
  description: string
}
export interface ContactCard {
  userID: string
  nickname: string
  faceURL: string
  ex: string
}
