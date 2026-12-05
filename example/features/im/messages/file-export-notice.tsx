import React from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useT } from '../i18n'
import { Confirm } from '../shared/shared'
import { valueStore } from '../shared/value-store'

const storageKey = 'openim.product.file-export-notice'
// The answer the open dialog waits for; undefined while none is open.
const answer = valueStore<((go: boolean) => void) | undefined>(undefined)
let seen: boolean | undefined

/**
 * Before a file is first saved outside XIM, or handed to another app, the user is told once that the
 * copy is no longer protected; after they go on, it is not asked again on this device.
 */
export async function confirmFileExport (): Promise<boolean> {
  seen ??= await AsyncStorage.getItem(storageKey).then(value => value === 'seen', () => false)
  if (seen)
    return true
  answer.get()?.(false)
  return new Promise(resolve => answer.set(go => {
    answer.set(undefined)
    if (go) {
      seen = true
      void AsyncStorage.setItem(storageKey, 'seen').catch(() => {})
    }
    resolve(go)
  }))
}

/** The dialog of `confirmFileExport`, in the chat that offers the file. */
export function FileExportNotice () {
  const tr = useT()
  const respond = answer.useValue()
  if (!respond)
    return null
  return (
    <Confirm
      title={tr('file.exportNoticeTitle')}
      message={tr('e2ee.exportFileHint')}
      confirmLabel={tr('file.exportNoticeContinue')}
      danger={false}
      busy={false}
      onConfirm={() => respond(true)}
      onCancel={() => respond(false)}
    />
  )
}
