import React, { useState } from 'react'
import { Linking, Platform, Text, View } from 'react-native'
import {
  formatFileSize,
  MessageFile,
  type IMessage,
  type MessageFileProps,
} from '@kesha-antonov/react-native-chat'
import * as Sharing from 'expo-sharing'
import { GestureDetector, useTapGesture } from 'react-native-gesture-handler'
import { openProtectedChatFile } from '../application/store'
import type { EncryptedAttachmentDescriptor } from '../domain/types'
import { useT } from '../i18n'
import { useSentPartColor } from '../ui/ProductChatTheme'
import { ProductIcon } from '../ui/ProductIcon'
import { useProductTheme } from '../ui/theme'
import { ProtectedFileExport } from './ProtectedFileExport'
import { ProtectedMedia } from './ProtectedMedia'

export function ProductFile (props: Partial<MessageFileProps<IMessage>> & { encryptedAttachment?: EncryptedAttachmentDescriptor }) {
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
      void shareProtectedFile(props.encryptedAttachment).catch(() => setError(true)).finally(() => setOpening(false))
      return
    }
    if (props.onPress)
      props.onPress(file)
    else
      void openProductFile(file).catch(() => setError(true))
  }
  const gesture = useTapGesture({
    runOnJS: true,
    cancelsTouchesInView: false,
    onDeactivate: event => {
      if (!event.canceled)
        open()
    },
  })
  if (Platform.OS === 'web' && props.encryptedAttachment?.kind === 'file')
    return <ProtectedFileExport key={String(props.currentMessage?._id)} media={props.encryptedAttachment} />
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
            <ProductIcon name='file' size={22} color={own ? sent : t.accent} />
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

async function shareProtectedFile (media: EncryptedAttachmentDescriptor) {
  if (!await Sharing.isAvailableAsync())
    throw new Error('File sharing is unavailable')
  const file = await openProtectedChatFile(media)
  try {
    await Sharing.shareAsync(file.uri, { mimeType: media.mime, dialogTitle: media.name })
  } finally {
    file.dispose()
  }
}

async function openProductFile (file: NonNullable<IMessage['file']>) {
  if (
    Platform.OS !== 'web' &&
    /^(file|content):/.test(file.uri) &&
    (await Sharing.isAvailableAsync())
  )
    try {
      await Sharing.shareAsync(file.uri, { mimeType: file.mimeType, dialogTitle: file.name })
      return
    } catch {
      // Some native providers cannot share a URI; keep the SDK's open fallback.
    }

  await Linking.openURL(file.uri)
}
