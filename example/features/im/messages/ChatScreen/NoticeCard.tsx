import React from 'react'
import { View } from 'react-native'
import { useProductTheme } from '../../ui/theme'
import { styles } from './styles'

/**
 * A notice on a card of its own, floating over the top of the messages: a pale red one for a
 * failure, the page's surface for a status. The pale red is a tint, so it is laid on the surface.
 */
export function NoticeCard ({ failure = false, children }: React.PropsWithChildren<{ failure?: boolean }>) {
  const t = useProductTheme()
  return (
    <View style={[styles.notice, { backgroundColor: t.surface, boxShadow: '0 2px 8px rgba(0,0,0,.08)' }]}>
      <View style={[styles.noticeBody, failure && { backgroundColor: t.dangerWeak }]}>{children}</View>
    </View>
  )
}
