import React from 'react'
import { Image, StyleSheet, Text, View } from 'react-native'
import Constants from 'expo-constants'
import { ProductHint } from '../groups/group-ui'
import { useT } from '../i18n'
import { ProductCard, ProductRow } from '../ui/primitives'
import { ProductInset, ProductPage } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'

export const appVersion = Constants.expoConfig?.version ?? '1.0.0'
// The product's name, as the texts write it; the dev client's manifest may name the project instead.
export const appName = 'XIM'

/** 我的 → 关于: the version, and the agreements once their texts exist. */
export default function AboutScreen () {
  const tr = useT()
  const t = useProductTheme()
  const pending = <Text style={{ color: t.text3, fontSize: 15 }}>{tr('about.pending')}</Text>
  return (
    <ProductPage title={tr('about.title', { name: appName })} backHref='/(tabs)/me' busy={false} error=''>
      <View style={styles.head}>
        <Image source={require('../../../assets/images/icon.png')} style={styles.logo} />
        <Text style={{ color: t.text, fontSize: 20, fontWeight: '600', marginTop: 14 }}>{appName}</Text>
        <Text style={{ color: t.text2, fontSize: 14, marginTop: 4 }}>{tr('about.version', { version: appVersion })}</Text>
      </View>
      <ProductInset>
        <ProductCard>
          <ProductRow title={tr('about.terms')} chevron={false} trailing={pending} />
          <ProductRow title={tr('about.privacy')} chevron={false} trailing={pending} />
        </ProductCard>
      </ProductInset>
      <ProductHint>{tr('about.pendingHint')}</ProductHint>
    </ProductPage>
  )
}

const styles = StyleSheet.create({
  head: { alignItems: 'center', paddingTop: 36, paddingBottom: 28 },
  logo: { width: 80, height: 80, borderRadius: 20 },
})
