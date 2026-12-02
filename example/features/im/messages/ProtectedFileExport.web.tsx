import React, { useCallback, useRef, useState } from 'react'
import { Text, View } from 'react-native'
import { formatFileSize } from '@kesha-antonov/react-native-chat'
import { useFocusEffect } from 'expo-router'
import type { EncryptedAttachmentDescriptor } from '../domain/types'
import { useT } from '../i18n'
import { chooseExportSink } from '../infrastructure/e2ee/web/file-save'
import { protectedSession } from '../infrastructure/openim/client.web'
import { errorMessage } from '../shared/error-message'
import { ProductButton } from '../ui/primitives'
import { useProductTheme } from '../ui/theme'

export function ProtectedFileExport ({ media }: { media: EncryptedAttachmentDescriptor }) {
  const tr = useT()
  const theme = useProductTheme()
  const lifecycle = useRef({ current: false, revision: 0, busy: false })
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<unknown>()
  useFocusEffect(useCallback(() => {
    const state = lifecycle.current
    const visibility = () => {
      state.revision++; state.current = document.visibilityState === 'visible'
    }
    visibility()
    document.addEventListener('visibilitychange', visibility)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      state.current = false
      state.revision++
    }
  }, []))
  const save = () => {
    const state = lifecycle.current
    if (state.busy || !state.current)
      return
    const revision = state.revision
    const current = () => state.current && state.revision === revision && document.visibilityState === 'visible'
    state.busy = true
    setBusy(true)
    setFailure(undefined)
    void saveFile(media, current).catch(error => {
      if (current() && !(error instanceof DOMException && error.name === 'AbortError'))
        setFailure(error)
    }).finally(() => {
      state.busy = false
      setBusy(false)
    })
  }
  return <View style={{ width: 240, padding: 12, gap: 8 }}>
    <Text numberOfLines={1} style={{ color: theme.text }}>{media.name}</Text>
    <Text style={{ color: theme.text2 }}>{formatFileSize(media.size)}</Text>
    <Text style={{ color: theme.text2, fontSize: 12 }}>{tr('e2ee.exportFileHint')}</Text>
    <ProductButton title={tr('e2ee.exportFile')} disabled={busy} onPress={save} />
    {failure !== undefined && <Text accessibilityRole='alert' style={{ color: theme.text2 }}>{errorMessage(failure, tr)}</Text>}
  </View>
}
async function saveFile (input: EncryptedAttachmentDescriptor, current: () => boolean) {
  const media = structuredClone(input)
  const owner = protectedSession()
  const sink = await chooseExportSink(media.name, media.size, current)
  await owner.exportFile(media, sink, current)
}
