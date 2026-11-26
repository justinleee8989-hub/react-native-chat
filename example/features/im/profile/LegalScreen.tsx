import React, { useMemo } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useLanguage, useT } from '../i18n'
import { isLegalDoc, legalTexts } from '../i18n/legal'
import { useProductLayout } from '../ui/preferences'
import { ProductHeader } from '../ui/primitives'
import { useProductTheme } from '../ui/theme'
import { type LegalSpan, parseLegal } from './legal-markdown'

/**
 * 用户协议 or 隐私政策, from 关于 and from the registration page: it opens signed in or not, so it
 * draws its own page rather than ProductPage (which follows the connection).
 */
export default function LegalScreen () {
  const tr = useT()
  const t = useProductTheme()
  const language = useLanguage()
  const { desktop } = useProductLayout()
  const router = useRouter()
  const params = useLocalSearchParams<{ doc?: string }>()
  const doc = isLegalDoc(params.doc) ? params.doc : 'terms'
  const blocks = useMemo(() => parseLegal(legalTexts[doc]), [doc])
  const back = () => router.canGoBack() ? router.back() : router.replace('/auth/login' as Href)
  const spans = (parts: LegalSpan[]) => parts.map((span, index) => (
    <Text key={index} style={span.bold ? { fontWeight: '600', color: t.text } : undefined}>{span.text}</Text>
  ))
  const body = { color: t.text2, fontSize: 15, lineHeight: 23 }
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.page }} edges={['top', 'left', 'right']}>
      <View style={{ width: '100%', maxWidth: desktop ? 720 : undefined, alignSelf: 'center', flex: 1 }}>
        <ProductHeader detail title={tr(doc === 'terms' ? 'about.terms' : 'about.privacy')} onBack={back} backgroundColor={t.page} />
        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 48, gap: 10 }}>
          {language !== 'zh' && (
            <Text style={{ color: t.text3, fontSize: 13, lineHeight: 19 }}>{tr('legal.chineseOnly')}</Text>
          )}
          {blocks.map((block, index) => {
            if (block.kind === 'heading')
              return (
                <Text key={index} accessibilityRole='header' style={{ color: t.text, fontSize: 17, fontWeight: '600', marginTop: 14 }}>
                  {spans(block.spans)}
                </Text>
              )
            if (block.kind === 'item')
              return (
                <View key={index} style={{ flexDirection: 'row', gap: 6, paddingLeft: 4 }}>
                  <Text style={[body, { minWidth: 18 }]}>{block.marker}</Text>
                  <Text style={[body, { flex: 1 }]}>{spans(block.spans)}</Text>
                </View>
              )
            if (block.kind === 'table')
              return (
                <View key={index} style={{ borderWidth: 0.5, borderColor: t.line, borderRadius: 10, overflow: 'hidden', marginVertical: 4 }}>
                  {[block.header, ...block.rows].map((row, rowIndex) => (
                    <View
                      key={rowIndex}
                      style={{ flexDirection: 'row', borderTopWidth: rowIndex ? 0.5 : 0, borderColor: t.line, backgroundColor: rowIndex ? undefined : t.surface2 }}
                    >
                      {row.map((cell, cellIndex) => (
                        <Text
                          key={cellIndex}
                          style={{
                            // In a three-column table the middle one holds the long texts.
                            flex: row.length > 2 && cellIndex === 1 ? 1.6 : 1,
                            padding: 8,
                            fontSize: 13,
                            lineHeight: 19,
                            color: rowIndex ? t.text2 : t.text,
                            fontWeight: rowIndex ? undefined : '600',
                            borderLeftWidth: cellIndex ? 0.5 : 0,
                            borderColor: t.line,
                          }}
                        >
                          {spans(cell)}
                        </Text>
                      ))}
                    </View>
                  ))}
                </View>
              )
            return <Text key={index} style={body}>{spans(block.spans)}</Text>
          })}
        </ScrollView>
      </View>
    </SafeAreaView>
  )
}
