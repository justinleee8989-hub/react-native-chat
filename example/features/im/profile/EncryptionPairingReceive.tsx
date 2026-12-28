import React, { useCallback, useState } from 'react'
import { AppState } from 'react-native'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import { useFocusEffect } from 'expo-router'
import { captureDeviceApproval, captureOpenIMSession, onDeviceApprovalCancel } from '../application/store'
import type { Session } from '../domain/types'
import { client, getEncryptionSession } from '../infrastructure/openim/client'
import { PairingCodePanel } from './PairingCodePanel'

export interface PairingProps {
  session: Session
  chatURL: string
  onComplete: () => void
  /**
   * The sign-in waiting for approval, not the account in use and not on OpenIM yet: it stays
   * current while it waits, and replies are collected from the chat server's pairing inbox too.
   */
  signingIn?: boolean
}

const keepAwakeTag = 'xim-pairing-receive'

export default function EncryptionPairingReceive (props: PairingProps) {
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision(value => value + 1), [])
  // The request ends when the app leaves the foreground, and the screen sleeping takes it there:
  // the user is looking at the other device meanwhile, so this one must not go dark on its own.
  useFocusEffect(useCallback(() => {
    void activateKeepAwakeAsync(keepAwakeTag).catch(() => {})
    return () => {
      void deactivateKeepAwake(keepAwakeTag).catch(() => {})
    }
  }, []))
  return <PairingReceiver key={revision} {...props} refresh={refresh} />
}

function PairingReceiver ({ session, chatURL, onComplete, signingIn, refresh }: PairingProps & { refresh: () => void }) {
  const [qr, setQR] = useState('')
  const [checkCode, setCheckCode] = useState<string>()
  const [failure, setFailure] = useState<unknown>()
  useFocusEffect(useCallback(() => {
    let current = true
    const sessionCurrent = signingIn ? captureDeviceApproval(session) : captureOpenIMSession(session.userID)
    let receiver: { dispose: () => void } | undefined
    setQR('')
    setCheckCode(undefined)
    setFailure(undefined)
    // A request lives only while the app is open: the background stops it, and coming back starts
    // a new one. A system sheet over the app (save password, Control Center) leaves it running, or
    // a check code already on screen would be replaced while the user types it on the other device.
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        if (!current)
          refresh()
        return
      }
      if (state !== 'background')
        return
      current = false
      receiver?.dispose()
      setQR('')
    })
    void getEncryptionSession({ session, baseURL: chatURL, current: sessionCurrent }).then(owner => {
      if (!current || !sessionCurrent())
        return
      if (AppState.currentState === 'background') {
        current = false
        return
      }
      receiver = owner.pairingReceiver({
        subscribe: listener => client.on('onRecvCustomBusinessMessage', listener),
        onCode: setQR, onCheckCode: setCheckCode, onError: setFailure, onComplete, inbox: signingIn,
      })
    }).catch(error => {
      if (current)
        setFailure(error)
    })
    // Given up, the request is withdrawn while this sign-in is still current (onDeviceApprovalCancel).
    const leaving = signingIn ? onDeviceApprovalCancel(() => receiver?.dispose()) : undefined
    return () => {
      current = false
      subscription.remove()
      leaving?.()
      receiver?.dispose()
    }
  }, [chatURL, session, onComplete, signingIn, refresh]))
  return <PairingCodePanel qr={qr} checkCode={checkCode} failure={failure} refresh={refresh} />
}
