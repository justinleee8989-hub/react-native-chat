import React, { useState } from 'react'
import { ActivityIndicator, Linking, Platform, Text, View } from 'react-native'
import {
  formatFileSize,
  MessageFile,
  type IMessage,
  type MessageFileProps,
} from '@kesha-antonov/react-native-chat'
import * as Sharing from 'expo-sharing'
import { GestureDetector, useTapGesture } from 'react-native-gesture-handler'
import type { EncryptedAttachmentDescriptor, MediaInput } from '../domain/types'
import { useT } from '../i18n'
import { sentFileRoots } from '../infrastructure/sent-file-copies'
import { showProductToast } from '../shared/ProductToast'
import { useSentPartColor } from '../ui/ProductChatTheme'
import { ProductIcon } from '../ui/ProductIcon'
import { useProductTheme } from '../ui/theme'
import { productFileURL } from './assets'
import { isUserCancel, openChatFile } from './chat-file'
import { AudioControls } from './ProductAudio'
import { ProtectedMedia } from './ProtectedMedia'

export function ProductFile (props: Partial<MessageFileProps<IMessage>> & { encryptedAttachment?: EncryptedAttachmentDescriptor, upload?: MediaInput }) {
  const tr = useT()
  const t = useProductTheme()
  const sent = useSentPartColor()
  const [error, setError] = useState(false)
  const [opening, setOpening] = useState(false)
  const file = props.currentMessage?.file
  const own = props.position === 'right'
  const color = own ? sent : t.text
  const open = () => {
    if (!file || opening)
      return
    setError(false)
    if (props.encryptedAttachment) {
      setOpening(true)
      void openChatFile(props.encryptedAttachment).then(done => {
        if (done === 'revealed')
          showProductToast(tr('file.revealed'))
      }, failure => setError(!isUserCancel(failure))).finally(() => setOpening(false))
      return
    }
    if (props.onPress)
      props.onPress(file)
    else
      void openProductFile(file, own).catch(() => setError(true))
  }
  const gesture = useTapGesture({
    runOnJS: true,
    cancelsTouchesInView: false,
    onDeactivate: event => {
      if (!event.canceled)
        open()
    },
  })
  // A voice note for an encrypted chat travels as a file until it is uploaded: it shows as the
  // voice note it is meanwhile, its length known and its play button waiting.
  if (props.upload?.type === 'audio' && !props.encryptedAttachment && !props.currentMessage?.isFailed)
    return <AudioControls isPlaying={false} isDisabled duration={props.upload.duration ?? 0} onToggle={() => {}} color={own ? sent : t.text} loading />
  // Transfer controls stay with the SDK until a file is ready to open.
  if (props.currentMessage?.transfer || props.currentMessage?.isDownloadRequired)
    return <MessageFile {...props} />
  if (!file)
    return null
  if (props.currentMessage && props.encryptedAttachment?.kind && props.encryptedAttachment.kind !== 'file')
    return <ProtectedMedia key={String(props.currentMessage._id)} media={props.encryptedAttachment} message={props.currentMessage} position={props.position} />
  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole='button'
        accessibilityState={{ busy: opening }}
        accessibilityLabel={`${file.name}, ${formatFileSize(file.size)}`}
        onAccessibilityTap={open}
        style={{ minWidth: 200, paddingVertical: 12, paddingHorizontal: 14 }}
      >
        <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <View
            style={{
              width: 42,
              height: 42,
              borderRadius: 12,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: own ? '#ffffff33' : t.accentWeak,
            }}
          >
            {/* Downloading and opening it: saving it elsewhere is in its menu (`chatFileMenu`). */}
            {opening
              ? <ActivityIndicator color={own ? sent : t.accent} />
              : <ProductIcon name='file' size={22} color={own ? sent : t.accent} />}
          </View>
          <View style={{ flexShrink: 1 }}>
            <Text
              numberOfLines={1}
              style={{ color, maxWidth: 170, fontSize: 15, lineHeight: 20, fontWeight: '600' }}
            >
              {file.name}
            </Text>
            <Text style={{ color, opacity: 0.7, fontSize: 12, lineHeight: 16 }}>
              {formatFileSize(file.size)}
            </Text>
          </View>
        </View>
        {error && (
          <Text accessibilityRole='alert' style={{ color, fontSize: 12, marginTop: 8 }}>
            {tr('file.openFailed')}
          </Text>
        )}
      </View>
    </GestureDetector>
  )
}

async function openProductFile (file: NonNullable<IMessage['file']>, own: boolean) {
  // A file message's link comes from the sender: only a web address, or the copy this device made
  // of a file it sent itself, is opened; never tel:, sms:, another app's scheme or another local
  // path (FRONTEND_SECURITY_REVIEW_2026-12-24.md 低-3). Checked before the share sheet too.
  const target = productFileURL(file.uri, own ? sentFileRoots() : [])
  if (!target)
    throw new Error('unsupported file link')
  if (Platform.OS !== 'web' && target.startsWith('file:') && (await Sharing.isAvailableAsync()))
    try {
      await Sharing.shareAsync(target, { mimeType: file.mimeType, dialogTitle: file.name })
      return
    } catch {
      // Some native providers cannot share a URI; keep the SDK's open fallback.
    }
  await Linking.openURL(target)
}
