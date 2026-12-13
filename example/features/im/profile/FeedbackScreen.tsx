import React, { useState } from 'react'
import { Image, Platform, Text, TextInput, View } from 'react-native'
import { useRouter } from 'expo-router'
import { chooseFeedbackImage } from '../application/feedback-image'
import { useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import { platformID } from '../config'
import { HeaderAction, ProductHint } from '../groups/group-ui'
import { useT } from '../i18n'
import { sendFeedback } from '../infrastructure/openim/account-settings-api'
import { appVersion } from '../shared/app-info'
import { showProductToast } from '../shared/ProductToast'
import { useTask } from '../shared/useTask'
import { ProductCard } from '../ui/primitives'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductInset, ProductPage } from '../ui/ProductPage'
import { ProductPressable as Pressable } from '../ui/ProductPressable'
import { useProductTheme } from '../ui/theme'

const minLength = 5
const maxLength = 500
const maxImages = 3

/** 帮助与反馈 → 意见反馈: at least 5 characters, up to 3 screenshots, sent with the app version. */
export default function FeedbackScreen () {
  const { session, config } = useOpenIM('session', 'config')
  return session ? <Feedback key={session.userID} session={session} chatURL={config.chat} /> : <LoginScreen />
}

function Feedback ({ session, chatURL }: { session: NonNullable<ReturnType<typeof useOpenIM>['session']>, chatURL: string }) {
  const tr = useT()
  const t = useProductTheme()
  const router = useRouter()
  const task = useTask()
  const { run } = task
  const [text, setText] = useState('')
  const [images, setImages] = useState<{ uri: string, url: string }[]>([])
  const ready = text.trim().length >= minLength
  return (
    <ProductPage
      title={tr('help.feedback')}
      backHref='/chats/help'
      {...task}
      right={
        <HeaderAction
          title={tr('feedback.send')}
          disabled={task.busy || !ready}
          onPress={() => {
            void run(async current => {
              await sendFeedback(session, chatURL, {
                content: text.trim(),
                images: images.map(image => image.url),
                appVersion,
                system: `${Platform.OS} ${Platform.Version}`,
                platform: platformID,
              })
              if (!current())
                return
              showProductToast(tr('feedback.sent'))
              if (router.canGoBack())
                router.back()
              else
                router.replace('/chats/help')
            })
          }}
        />
      }
    >
      <View style={{ height: 12 }} />
      <ProductInset>
        <ProductCard>
          <View style={{ paddingHorizontal: 16, paddingTop: 12, gap: 6 }}>
            <Text style={{ color: t.text2, fontSize: 13 }}>{tr('feedback.label')}</Text>
            <TextInput
              accessibilityLabel={tr('feedback.label')}
              value={text}
              onChangeText={value => setText(value.slice(0, maxLength))}
              maxLength={maxLength}
              multiline
              editable={!task.busy}
              placeholder={tr('feedback.placeholder')}
              placeholderTextColor={t.text3}
              style={{ minHeight: 120, color: t.text, fontSize: 16, lineHeight: 22, textAlignVertical: 'top', padding: 0 }}
            />
            <Text style={{ alignSelf: 'flex-end', color: t.text3, fontSize: 12 }}>{`${text.length}/${maxLength}`}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 14 }}>
            {images.map(image => (
              <View key={image.url}>
                <Image source={{ uri: image.uri }} style={{ width: 64, height: 64, borderRadius: 10, backgroundColor: t.surface2 }} />
                <Pressable
                  accessibilityRole='button'
                  accessibilityLabel={tr('feedback.removeImage')}
                  disabled={task.busy}
                  hitSlop={8}
                  onPress={() => setImages(list => list.filter(item => item.url !== image.url))}
                  style={{ position: 'absolute', top: -6, right: -6, width: 22, height: 22, borderRadius: 11, backgroundColor: t.text2, alignItems: 'center', justifyContent: 'center' }}
                >
                  <ProductIcon name='close' size={12} color={t.surface} />
                </Pressable>
              </View>
            ))}
            {images.length < maxImages && (
              <Pressable
                accessibilityRole='button'
                accessibilityLabel={tr('feedback.addImage')}
                disabled={task.busy}
                onPress={() => {
                  void run(async current => {
                    const image = await chooseFeedbackImage(current)
                    if (image && current())
                      setImages(list => list.length < maxImages ? [...list, image] : list)
                  })
                }}
                style={{ width: 64, height: 64, borderRadius: 10, backgroundColor: t.surface2, alignItems: 'center', justifyContent: 'center' }}
              >
                <ProductIcon name='image' size={22} color={t.text3} />
              </Pressable>
            )}
          </View>
        </ProductCard>
      </ProductInset>
      <ProductHint>{tr('feedback.hint')}</ProductHint>
    </ProductPage>
  )
}
