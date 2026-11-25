import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { ProductIcon } from '../ui/ProductIcon'
import { useProductTheme } from '../ui/theme'

/** The top of a setting's page: its icon in a tinted badge, a heading and what it does. */
export function SettingIntro ({ icon, title, text, children }: React.PropsWithChildren<{
  icon: React.ComponentProps<typeof ProductIcon>['name']
  title?: string
  text: string
}>) {
  const t = useProductTheme()
  return (
    <View style={styles.intro}>
      <View style={[styles.badge, { backgroundColor: t.accentWeak }]}>
        <ProductIcon name={icon} size={34} color={t.accent} />
      </View>
      {!!title && <Text style={[styles.heading, { color: t.text }]}>{title}</Text>}
      <Text style={[styles.body, { color: t.text2 }]}>{text}</Text>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  intro: { alignItems: 'center', paddingHorizontal: 32, paddingTop: 32, paddingBottom: 8 },
  badge: { width: 72, height: 72, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  heading: { fontSize: 20, fontWeight: '600', marginTop: 16 },
  body: { fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 10 },
})
