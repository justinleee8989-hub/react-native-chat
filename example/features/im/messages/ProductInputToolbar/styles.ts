import { StyleSheet } from 'react-native'
import { productMetrics } from '../../ui/tokens'

export const styles = StyleSheet.create({
  container: { borderTopWidth: 0.5 },
  pending: { position: 'absolute', width: 1, height: 1 },
  actionButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  emojiContent: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 2,
    width: '100%',
    maxWidth: productMetrics.chatWidth,
    alignSelf: 'center',
  },
  content: { width: '100%', maxWidth: productMetrics.chatWidth, alignSelf: 'center' },
  sendPlaceholder: { width: 40, height: 40 },
  sendButton: { width: 40, height: 40, minWidth: 40, minHeight: 40 },
  // Hangs from the composer's bottom, off screen until the chat lifts the composer by it.
  panelBelow: { position: 'absolute', top: '100%', left: 0, right: 0 },
  emojiPanel: { maxHeight: 216, borderTopWidth: 0.5 },
  emojiButton: {
    borderRadius: 10,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emojiText: { fontSize: 25 },
})
