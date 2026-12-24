import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { AppState, Platform } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { RoomEvent, type Room } from 'livekit-client'
import { calls } from '../../application/store'
import { directConversationID } from '../../domain/conversation-id'
import type { Session } from '../../domain/types'
import type { MessageKey, Translate } from '../../i18n'
import { diagnostic } from '../../shared/diagnostics'
import { errorMessage } from '../../shared/error-message'
import { isProductError, ProductError } from '../../shared/product-error'
import { showProductToast } from '../../shared/ProductToast'
import type { useTask } from '../../shared/useTask'
import { callConnectionLabel } from '../CallPresentation'
import { DEFAULT_MEDIA } from '../default-media'
import type { CallEncryption } from '../encryption-types'
import { callConnectError, callError, callJoinError } from '../errors'
import { assertActiveInvitation } from '../invitation'
import { applyInitialMedia, cameraForAppState, stopLocalCapture } from '../media-setup'
import { prepareAudio, releaseAudio, setCallSpeaker } from '../platform'
import { requestCallToken } from '../token-api'

interface Props {
  room: Room
  encryption: CallEncryption
  roomID: string
  expires: number
  session: Session
  chatURL: string
  managed: boolean
  leave: () => void
  run: ReturnType<typeof useTask>['run']
  translate: RefObject<Translate>
  mediaActive: RefObject<boolean>
  endedHere: RefObject<boolean>
  joined: RefObject<boolean>
  setMediaSet: Dispatch<SetStateAction<boolean>>
  setRevision: Dispatch<SetStateAction<number>>
  setPeerSeen: Dispatch<SetStateAction<boolean>>
  setStatus: Dispatch<SetStateAction<MessageKey>>
}
export function useCallConnection ({ room, encryption, roomID, expires, session, chatURL, managed, leave, run, translate, mediaActive, endedHere, joined, setMediaSet, setRevision, setPeerSeen, setStatus }: Props) {
  useFocusEffect(
    useCallback(() => {
      if (managed && calls.snapshot().active?.room !== roomID)
        return
      let active = true
      mediaActive.current = true
      // Why this side ended the call (a call ended before it connected left no trace of it).
      const stop = (reason: string) => {
        diagnostic('CallEnd', { reason, state: room.state, joined: joined.current, managed, live: managed && calls.snapshot().active?.room === roomID })
        active = false
        endedHere.current = true
        calls.mediaReady(roomID, false)
        mediaActive.current = false
        setMediaSet(false)
        stopLocalCapture(room)
        void encryption.close().catch(() => {})
        void room
          .disconnect()
          .finally(releaseAudio)
          .catch(() => {})
        if (managed && calls.snapshot().active?.room === roomID)
          void calls.finish().catch(() => {})
      }
      // The call goes on with the app in the background: its audio keeps the app running there.
      const changed = () => {
        if (active)
          setRevision(value => value + 1)
        if (active && room.remoteParticipants.size) {
          setPeerSeen(true)
          calls.peerJoined(roomID)
        }
      }
      // The other side hung up, maybe: they left, or the room closed under this side (the server
      // closes it once the call ends). The server is asked at once (peerLeft).
      const left = () => {
        if (active)
          calls.peerLeft(roomID)
      }
      const stateChanged = () => {
        if (room.state === 'connected')
          joined.current = true
        calls.mediaReady(roomID, active && room.state === 'connected')
        if (room.state === 'disconnected')
          left()
        if (active) {
          setRevision(value => value + 1)
          setStatus(callConnectionLabel(room.state))
        }
      }
      const events = [
        RoomEvent.ParticipantConnected,
        RoomEvent.ParticipantDisconnected,
        RoomEvent.TrackSubscribed,
        RoomEvent.TrackUnsubscribed,
        RoomEvent.LocalTrackPublished,
        RoomEvent.LocalTrackUnpublished,
        RoomEvent.TrackMuted,
        RoomEvent.TrackUnmuted,
      ]
      events.forEach(event => room.on(event, changed))
      room.on(RoomEvent.ConnectionStateChanged, stateChanged)
      room.on(RoomEvent.ParticipantDisconnected, left)
      // The camera the user has on is off while the app is in the background (cameraForAppState).
      const appState = AppState.addEventListener('change', status => {
        const enabled = cameraForAppState(status, calls.snapshot().active?.media.camera === true, Platform.OS === 'web')
        if (enabled === undefined || !active || !mediaActive.current || room.state !== 'connected' || room.localParticipant.isCameraEnabled === enabled)
          return
        void encryption.setCamera(enabled, () => active && mediaActive.current).catch(() => {})
          .finally(() => {
            if (active)
              setRevision(value => value + 1)
          })
      })
      void run(async current => {
        // Never joined, and cannot: end the call at once, so the other side is not left counting a
        // call nobody joined until the server's lease runs out, and go back to the chat. Said once,
        // in the toast: the page is closing, so it is not also left on it.
        const giveUp = (said: string, reason: string) => {
          if (!current() || !active)
            return false
          stop(reason)
          showProductToast(said)
          if (!managed)
            leave()
          return true
        }
        let credentials: Awaited<ReturnType<typeof requestCallToken>>
        try {
          assertActiveInvitation({ room: roomID, expires })
          credentials = await requestCallToken(session, roomID, chatURL)
        } catch (error) {
          // An expired invitation, or one the server will not let this user join.
          if (giveUp(errorMessage(callJoinError(error), translate.current), 'token'))
            return
          throw error
        }
        if (!current() || !active)
          return
        try {
          const call = calls.snapshot().active
          if (!call || call.room !== roomID || (!call.groupID && !call.peer))
            throw new ProductError('e2ee.callUnavailable')
          const conversationID = call.groupID ? `sg_${call.groupID}` : directConversationID(session.userID, call.peer)
          await encryption.start(room, {
            session, baseURL: chatURL, roomID, conversationID, peerID: call.groupID ? undefined : call.peer,
            current: () => active && current() && mediaActive.current && calls.snapshot().active?.room === roomID,
            preferences: () => calls.snapshot().active?.media ?? DEFAULT_MEDIA,
            failed: () => {
              giveUp(translate.current('e2ee.callUnavailable'), 'encryption-failed')
            },
          })
        } catch (error) {
          if (giveUp(errorMessage(error, translate.current), 'encryption-start'))
            return
          throw error
        }
        // The speaker or the receiver, as the call was answered or placed, before any audio plays.
        await prepareAudio(calls.snapshot().active?.media.speaker !== false)
        if (!active) {
          await releaseAudio()
          return
        }
        try {
          await room.connect(credentials.serverUrl, credentials.token)
        } catch (error) {
          const failure = callConnectError(error)
          if (giveUp(translate.current(failure.key), 'connect'))
            return
          throw failure
        }
        if (!current() || !active) {
          await room.disconnect()
          return
        }
        const preferences = calls.snapshot().active?.media || DEFAULT_MEDIA
        let mediaError: unknown
        try {
          await applyInitialMedia(
            { localParticipant: {
              trackPublications: room.localParticipant.trackPublications,
              setMicrophoneEnabled: enabled => encryption.setMicrophone(enabled, () => active && current() && mediaActive.current),
              setCameraEnabled: enabled => encryption.setCamera(enabled, () => active && current() && mediaActive.current),
            } },
            preferences,
            () =>
              active &&
              current() &&
              mediaActive.current &&
              (!managed || calls.snapshot().active?.room === roomID)
          )
        } catch (error) {
          mediaError = error
        }
        if (active && current() && mediaActive.current)
          try {
            let speaker = preferences.speaker
            try {
              await setCallSpeaker(speaker)
            } catch (error) {
              // A call starts at the ear; a device without a receiver (a tablet) takes it on the speaker.
              if (speaker || !isProductError(error) || error.key !== 'call.noEarpiece')
                throw error
              speaker = true
              calls.setMediaPreference(roomID, 'speaker', true)
              await setCallSpeaker(true)
            }
            if (speaker && active && mediaActive.current)
              await room.startAudio()
          } catch (error) {
            mediaError = mediaError || error
          }
        if (active)
          setMediaSet(true)
        changed()
        if (mediaError)
          throw callError(mediaError)
      })
      return () => {
        stop('page-cleanup')
        appState.remove()
        events.forEach(event => room.off(event, changed))
        room.off(RoomEvent.ConnectionStateChanged, stateChanged)
        room.off(RoomEvent.ParticipantDisconnected, left)
      }
    }, [room, encryption, roomID, expires, session, chatURL, run, managed, leave, translate, mediaActive, endedHere, joined, setMediaSet, setRevision, setPeerSeen, setStatus])
  )
}
