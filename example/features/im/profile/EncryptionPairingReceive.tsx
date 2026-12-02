import React, { useCallback, useState } from 'react'
import { AppState } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { captureOpenIMSession } from '../application/store'
import type { Session } from '../domain/types'
import { client, getEncryptionSession } from '../infrastructure/openim/client'
import { PairingCodePanel } from './PairingCodePanel'

export interface PairingProps {
  session: Session
  chatURL: string
  onComplete: () => void
}

export default function EncryptionPairingReceive (props: PairingProps) {
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision(value => value + 1), [])
  return <PairingReceiver key={revision} {...props} refresh={refresh} />
}

function PairingReceiver ({ session, chatURL, onComplete, refresh }: PairingProps & { refresh: () => void }) {
  const [qr, setQR] = useState('')
  const [checkCode, setCheckCode] = useState<string>()
  const [failure, setFailure] = useState<unknown>()
  useFocusEffect(useCallback(() => {
    let current = true
    const sessionCurrent = captureOpenIMSession(session.userID)
    let receiver: { dispose: () => void } | undefined
    setQR('')
    setCheckCode(undefined)
    setFailure(undefined)
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        current = false
        receiver?.dispose()
        setQR('')
      }
    })
    void getEncryptionSession({ session, baseURL: chatURL, current: sessionCurrent }).then(owner => {
      if (!current || !sessionCurrent() || AppState.currentState !== 'active')
        return
      receiver = owner.pairingReceiver({
        subscribe: listener => client.on('onRecvCustomBusinessMessage', listener),
        onCode: setQR, onCheckCode: setCheckCode, onError: setFailure, onComplete,
      })
    }).catch(error => {
      if (current)
        setFailure(error)
    })
    return () => {
      current = false
      subscription.remove()
      receiver?.dispose()
    }
  }, [chatURL, session, onComplete]))
  return <PairingCodePanel qr={qr} checkCode={checkCode} failure={failure} refresh={refresh} />
}
