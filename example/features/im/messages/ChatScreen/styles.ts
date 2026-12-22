import { StyleSheet } from 'react-native'

export const styles = StyleSheet.create({
  container: { flex: 1, minWidth: 0 },
  // A desktop's chat and the info panel beside it (`ConversationInfoPanel`).
  withInfo: { flex: 1, flexDirection: 'row' },
  info: { width: 360, borderLeftWidth: StyleSheet.hairlineWidth },
  // The chat under the header: the notices float over its top instead of pushing the messages down.
  body: { flex: 1 },
  notices: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1 },
  // A notice over the messages, on a card of its own: a pale red one for a failure, the page's
  // surface for a status. Plain red text over the messages read as part of the chat.
  notice: { marginHorizontal: 12, marginTop: 8, borderRadius: 12, overflow: 'hidden' },
  noticeBody: { paddingVertical: 10, paddingHorizontal: 12 },
  noticeText: { fontSize: 14, lineHeight: 20 },
})
