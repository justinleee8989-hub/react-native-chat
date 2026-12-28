import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { useRetryWhenReachable } from '../application/connection-status'
import { openProtectedChatFile } from '../application/store'
import type { EncryptedAttachmentDescriptor } from '../domain/types'

export function useProtectedMedia (media: EncryptedAttachmentDescriptor, role: 'original' | 'thumbnail', enabled: boolean) {
  const [active, setActive] = useState(AppState.currentState !== 'background')
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ media: EncryptedAttachmentDescriptor, role: string, attempt: number, uri?: string, error?: boolean }>()
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      setActive(state === 'active')
      // A foreground return must not reuse a URI disposed while the app was hidden.
      setAttempt(value => value + 1)
    })
    return () => subscription.remove()
  }, [])
  useEffect(() => {
    if (!active || !enabled)
      return
    let cancelled = false
    let opened: Awaited<ReturnType<typeof openProtectedChatFile>> | undefined
    // Only shown: a picture is decrypted in memory, never into a file.
    void openProtectedChatFile(media, role, 'show').then(file => {
      if (cancelled) {
        file.dispose()
        return
      }
      opened = file
      setResult({ media, role, attempt, uri: file.uri })
    }).catch(() => {
      if (!cancelled)
        setResult({ media, role, attempt, error: true })
    })
    return () => {
      cancelled = true
      opened?.dispose()
    }
  }, [active, enabled, media, role, attempt])
  const current = active && enabled && result?.media === media && result.role === role && result.attempt === attempt ? result : undefined
  const retry = () => setAttempt(value => value + 1)
  useRetryWhenReachable(!!current?.error, retry)
  return { uri: current?.uri, error: current?.error, retry }
}
