import { useCallback, useEffect } from 'react'
import { useFocusEffect } from 'expo-router'
import { subscribeForeground } from '../../application/foreground'
import { focusConversation, recoverMissingConversation, reportError, resumeConversation } from '../../application/store'
import type { Session } from '../../domain/types'

/**
 * While this chat is focused it is the store's active conversation, and returning to the
 * foreground resumes it; `onForeground` lets the page ask its own data again too. A chat the list
 * does not have yet is looked up on its own when the page opens and after each change of the
 * connection (`status`, e.g. a sync that finished), so the page does not wait on the list.
 */
export function useFocusedConversation ({ id, session, available, status, onForeground }: {
  id: string
  session?: Session
  available: boolean
  status: string
  onForeground: () => void
}) {
  const missing = !!session && !available
  useEffect(() => {
    // Not said: the page already says the chat is still syncing.
    if (missing)
      void recoverMissingConversation(id).catch(() => {})
  }, [id, missing, status])
  useFocusEffect(
    useCallback(() => {
      if (!session || !available)
        return
      const stopConversation = focusConversation(id)
      const unsubscribeForeground = subscribeForeground(() => {
        onForeground()
        void resumeConversation(id, session).catch(reportError)
      })
      return () => {
        unsubscribeForeground()
        stopConversation()
      }
    }, [id, session, available, onForeground])
  )
}
