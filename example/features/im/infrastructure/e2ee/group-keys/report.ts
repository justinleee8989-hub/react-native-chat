import type { IMMessage } from '../../../domain/types.ts'
import { ProductError } from '../../../shared/product-error.ts'
import { encodeBytes, requestE2EE, type E2EETransport } from '../api-transport.ts'
import type { DeliverySDK } from './chat.ts'
import { readEnvelope } from './envelope.ts'

/** What the reporter saw and the sealed message it came from. The server checks the sending
 * device's signature on the envelope and opens it with the platform audit key, so a report can
 * neither invent content nor attribute it to someone else (design §6.10). */
export interface ReportDraft {
  conversationID: string
  messageID: string
  senderUserID: string
  senderDeviceID: string
  keyVersion: number
  data: string
  preview: string
  attachment: boolean
}

interface Options {
  self: string
  sdk: () => Promise<DeliverySDK>
  receive: (message: IMMessage, conversationID: string) => Promise<IMMessage>
}

export async function prepareReport ({ self, sdk, receive }: Options, conversationID: string, messageID: string, current: () => boolean): Promise<ReportDraft> {
  const check = () => {
    if (!current())
      throw new ProductError('session.signInFirst')
  }
  const client = await sdk()
  check()
  const found = (await client.findMessageList([{ conversationID, clientMsgIDList: [messageID] }])).data
  check()
  const message = [...(found.findResultItems ?? found.searchResultItems ?? [])].filter(item => item?.conversationID === conversationID)
    .flatMap(item => item.messageList ?? []).find(item => item?.clientMsgID === messageID) as IMMessage | undefined
  if (!message || message.contentType !== 110 || typeof message.customElem?.data !== 'string' || !message.sendID || message.sendID === self)
    throw new ProductError('e2ee.reportUnavailable')
  let envelope: ReturnType<typeof readEnvelope>
  try {
    envelope = readEnvelope(message.customElem.data)
  } catch {
    throw new ProductError('e2ee.reportUnavailable')
  }
  if (envelope.conversationID !== conversationID)
    throw new ProductError('e2ee.reportUnavailable')
  // Opening it here checks the signature too: only a message this device can read is reported.
  const opened = await receive(message, conversationID).catch(() => {
    throw new ProductError('e2ee.reportUnavailable')
  })
  check()
  if (opened.encryptedUnavailable || opened.contentType === 110)
    throw new ProductError('e2ee.reportUnavailable')
  const text = opened.textElem?.content ?? opened.quoteElem?.text ?? opened.atTextElem?.text ?? ''
  return {
    conversationID, messageID, senderUserID: message.sendID, senderDeviceID: envelope.deviceID, keyVersion: envelope.version,
    data: message.customElem.data, preview: text.slice(0, 1024), attachment: !!opened.encryptedAttachment,
  }
}

export async function submitReport (auth: E2EETransport, deviceID: string, draft: ReportDraft, reason: string) {
  const text = reason.trim()
  // Up to 500 UTF-16 units, as the reason field allows; that is at most 2000 UTF-8 bytes, the server limit.
  if (!text || text.length > 500)
    throw new ProductError('e2ee.reportReasonRequired')
  if (!auth.current())
    throw new ProductError('session.signInFirst')
  const envelope = new TextEncoder().encode(draft.data)
  const result = await requestE2EE(auth, 'report/submit', {
    deviceID, conversationID: draft.conversationID, keyVersion: draft.keyVersion, messageID: draft.messageID,
    senderUserID: draft.senderUserID, senderDeviceID: draft.senderDeviceID, envelope: encodeBytes(envelope.buffer), reason: text,
  })
  if (!result || typeof result.reportID !== 'string' || !/^[a-f0-9]{64}$/.test(result.reportID))
    throw new Error('Invalid encrypted report receipt')
  return result.reportID as string
}
