import React from 'react'
import { Text, View } from 'react-native'
import { useT } from '../../i18n'
import { useProductTheme } from '../../ui/theme'

/** Under 收藏夹's header: how things get here. */
export function SavedHint () {
  const tr = useT()
  const t = useProductTheme()
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: 16, paddingTop: 8 }}>
      <Text style={{ color: t.text2, backgroundColor: t.surface, fontSize: 12.5, lineHeight: 17, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, overflow: 'hidden', textAlign: 'center' }}>
        {tr('saved.hint')}
      </Text>
    </View>
  )
}
