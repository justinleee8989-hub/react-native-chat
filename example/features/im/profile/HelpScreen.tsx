import React, { useState } from 'react'
import { Text, View } from 'react-native'
import { type Href, useRouter } from 'expo-router'
import { ProductHint } from '../groups/group-ui'
import { type MessageKey, useT } from '../i18n'
import { ProductCard, ProductRow } from '../ui/primitives'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductInset, ProductPage, ProductSection } from '../ui/ProductPage'
import { ProductPressable as Pressable } from '../ui/ProductPressable'
import { useProductTheme } from '../ui/theme'

const questions: [MessageKey, MessageKey][] = [
  ['help.q1', 'help.a1'],
  ['help.q2', 'help.a2'],
  ['help.q3', 'help.a3'],
  ['help.q4', 'help.a4'],
]

/** 我的 → 帮助与反馈: common questions; 联系客服 and 意见反馈 wait for the service behind them. */
export default function HelpScreen () {
  const tr = useT()
  const t = useProductTheme()
  const router = useRouter()
  const [open, setOpen] = useState<number>()
  return (
    <ProductPage title={tr('help.title')} backHref='/(tabs)/me' busy={false} error=''>
      <View style={{ height: 12 }} />
      <ProductInset>
        <ProductCard>
          <ProductRow
            title={tr('help.support')}
            chevron={false}
            trailing={<Text style={{ color: t.text3, fontSize: 15 }}>{tr('help.soon')}</Text>}
          />
          <ProductRow
            title={tr('help.feedback')}
            onPress={() => router.push('/chats/feedback' as Href)}
          />
        </ProductCard>
      </ProductInset>
      <ProductSection>{tr('help.faq')}</ProductSection>
      <ProductInset>
        <ProductCard>
          {questions.map(([question, answer], index) => (
            <View key={question} style={{ borderTopWidth: index ? 0.5 : 0, borderColor: t.line }}>
              <Pressable
                accessibilityRole='button'
                accessibilityState={{ expanded: open === index }}
                onPress={() => setOpen(value => value === index ? undefined : index)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingHorizontal: 16,
                  paddingVertical: 14,
                  backgroundColor: pressed ? t.surface2 : undefined,
                })}
              >
                <Text style={{ flex: 1, color: t.text, fontSize: 16, lineHeight: 22 }}>{tr(question)}</Text>
                <ProductIcon name={open === index ? 'up' : 'down'} size={18} color={t.text3} />
              </Pressable>
              {open === index && (
                <Text style={{ color: t.text2, fontSize: 14, lineHeight: 21, paddingHorizontal: 16, paddingBottom: 14 }}>
                  {tr(answer)}
                </Text>
              )}
            </View>
          ))}
        </ProductCard>
      </ProductInset>
      <ProductHint>{tr('help.soonHint')}</ProductHint>
    </ProductPage>
  )
}
