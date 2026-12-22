import React from 'react'
import type { ChatProps, IMessage } from '@kesha-antonov/react-native-chat'
import { loadHistory, reportEarlierHistoryError } from '../../application/store'
import type { Translate } from '../../i18n'
import { HistoryLoadIndicator } from '../HistoryLoadIndicator'

/** Earlier history: loaded as the list nears its top, with a spinner while a page loads. */
export function chatHistoryProps ({ id, available, loading, paging, tr }: {
  id: string
  tr: Translate
  available: boolean
  loading: boolean
  paging: boolean
}): Pick<ChatProps<IMessage>, 'renderLoadEarlier' | 'loadEarlierMessagesProps'> {
  return {
    renderLoadEarlier: props => <HistoryLoadIndicator {...props} paging={paging} />,
    loadEarlierMessagesProps: {
      isAvailable: available,
      isLoading: loading,
      isInfiniteScrollEnabled: true,
      onPress: () => {
        void loadHistory(id, true).catch(reportEarlierHistoryError)
      },
      label: tr('chat.loadEarlier'),
      // The spinner keeps the list's own service circle: the pill style of a labelled button clipped
      // it to a blank white bubble (2026-12-22).
      containerStyle: { marginTop: 6, marginBottom: 10 },
    },
  }
}
