import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Platform, Text, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { Room, setLogLevel } from 'livekit-client'
import { calls, useOpenIM } from '../../application/store'
import LoginScreen from '../../auth/LoginScreen'
import type { MessageKey } from '../../i18n'
import { useT } from '../../i18n'
import { diagnostic } from '../../shared/diagnostics'
import { ProductToast, showProductToast } from '../../shared/ProductToast'
import { useTask } from '../../shared/useTask'
import { ProductModal } from '../../ui/ProductModal'
import { useLightStatusBar } from '../../ui/useLightStatusBar'
import { callPage } from '../call-page'
import { CallPresentation } from '../CallPresentation'
import { createCallEncryption } from '../encryption'
import { stopLocalCapture } from '../media-setup'
import { MediaTrack } from '../platform'
import { putAwayCall } from '../put-away'
import { CallMediaControls } from './CallMediaControls'
import { readRoomSnapshot } from './room-snapshot'
import { useCallConnection } from './useCallConnection'
import { useParticipantNames } from './useParticipantNames'

// LiveKit logs its own reconnect attempts and network failures as console warnings and errors,
// which development builds put on screen. The call says what happened from the room's events.
setLogLevel('silent')

/** How long a dropped call's page says so before it closes. */
const DROPPED_NOTICE_MS = 2000
/** How long the other side's media may be gone before the page says they dropped (`peerAway`). */
const PEER_AWAY_GRACE_MS = 1500

export default function CallScreen () {
  const {
    room: roomID,
    expires,
    managed,
  } = useLocalSearchParams<{ room: string, expires: string, managed?: string }>()
  const { session, config } = useOpenIM('session', 'config')
  const statusBarReady = useLightStatusBar()
  // The call itself starts at once, only its page waits for the status bar: in the background
  // Android draws no frames, and a call answered while the app was there never connected.
  return session ? (
    <Call
      key={`${session.userID}:${session.imToken}:${roomID}`}
      roomID={roomID}
      managed={managed === '1'}
      expires={Number(expires)}
      session={session}
      chatURL={config.chat}
      visible={statusBarReady}
    />
  ) : statusBarReady ? (
    <LoginScreen />
  ) : null
}
function Call ({
  roomID,
  expires,
  session,
  chatURL,
  managed,
  visible,
}: {
  /** Whether its page shows yet: the call connects meanwhile. */
  visible: boolean
  managed: boolean
  roomID: string
  expires: number
  session: NonNullable<ReturnType<typeof useOpenIM>['session']>
  chatURL: string
}) {
  const tr = useT()
  const router = useRouter()
  const { conversations } = useOpenIM('conversations')
  const callState = useSyncExternalStore(calls.subscribe, calls.snapshot, calls.snapshot)
  const task = useTask()
  const { run } = task
  const [encryption] = useState(createCallEncryption)
  const [room] = useState(
    () =>
      new Room({
        ...encryption.options,
        adaptiveStream: true,
        dynacast: true,
        webAudioMix: Platform.OS === 'web',
        publishDefaults: { stopMicTrackOnMute: true },
      })
  )
  const [revision, setRevision] = useState(0)
  const connectedAt = callState.active?.room === roomID ? callState.active.connectedAt || 0 : 0
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (!connectedAt)
      return
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - connectedAt) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [connectedAt])
  const [status, setStatus] = useState<MessageKey>('call.preparing')
  // Whether the other side of a one-to-one call has been in the room: gone from it since, they
  // have lost their connection, and the server ends the call only once they have had time to come back.
  const [peerSeen, setPeerSeen] = useState(false)
  const mediaActive = useRef(false)
  // Whether the media set out with has been applied here, its permissions asked for and answered.
  const [mediaSet, setMediaSet] = useState(false)
  const translate = useRef(tr)
  // A call page opened on its own (a link, or a reloaded web page) has nothing to go back to.
  const leave = useCallback(() => {
    if (router.canGoBack())
      router.back()
    else
      router.replace('/(tabs)/chats')
  }, [router])
  useLayoutEffect(() => {
    translate.current = tr
  }, [tr])
  // Whether the media ever connected here, and whether this side ended the call. This page opens
  // once the call is answered, so a call the other side ends before the media connected here (its
  // own connection failed) is said as such, rather than the page just closing.
  const joined = useRef(false)
  const endedHere = useRef(false)
  // A dropped call is said here, then the page closes by itself. A notice of its own could not
  // open over this page while it closes: on iOS it would stay, unseen, and take every touch.
  const [dropped, setDropped] = useState(false)
  useEffect(() => callPage.open(), [])
  useEffect(() => {
    if (!managed || callState.active?.room === roomID)
      return
    void room.disconnect().catch(() => {})
    if (!joined.current && !endedHere.current) {
      showProductToast(translate.current('call.endedBeforeConnect'))
    } else if (!endedHere.current && calls.snapshot().notice === 'call.droppedEnded') {
      setDropped(true)
      const timer = setTimeout(() => router.back(), DROPPED_NOTICE_MS)
      return () => clearTimeout(timer)
    }
    router.back()
  }, [managed, callState.active?.room, roomID, room, router])
  useCallConnection({ room, encryption, roomID, expires, session, chatURL, managed, leave, run, translate, mediaActive, endedHere, joined, setMediaSet, setRevision, setPeerSeen, setStatus })
  const snapshot = readRoomSnapshot(room, revision)
  const { participants } = snapshot
  const active = callState.active?.room === roomID ? callState.active : undefined
  // The call this page shows, kept while the page closes (and says the call dropped): the store has
  // let it go by then, and without it the page showed the default title and avatar for a frame.
  const [lastActive, setLastActive] = useState(active)
  if (active && active !== lastActive)
    setLastActive(active)
  const shown = active || lastActive
  // The store let go of the call this page showed: it ended, and the page is closing.
  const ended = managed && !active && !!lastActive
  const conversation =
    shown && (shown.groupID || shown.peer)
      ? conversations.find(item =>
        shown.groupID ? item.groupID === shown.groupID : item.userID === shown.peer
      )
      : undefined
  const name = conversation?.showName || shown?.name || shown?.peer || tr(shown?.groupID ? 'call.group' : 'call.title')
  const nameOf = useParticipantNames(
    participants.map(({ participant }) => participant.name || ''),
    shown?.groupID,
    !shown?.groupID && shown?.peer && conversation?.showName ? { [shown.peer]: conversation.showName } : {}
  )
  // With one other person, their camera fills the page and yours sits in a corner; without
  // theirs, yours fills it. A group shows every camera in a grid.
  const oneOnOne = !shown?.groupID && participants.length <= 2
  const own = snapshot.ownCamera
  const theirs = oneOnOne ? snapshot.remoteCamera : undefined
  const stage = oneOnOne ? theirs || own : undefined
  const inset = theirs && own
  const placed = new Set([stage?.publication, inset?.publication])
  const listed = participants.flatMap(({ publications }) => publications.filter(item => !placed.has(item.publication)))
  const cameras = listed.filter(item => item.publication.kind === 'video')
  const sounds = listed.filter(item => item.publication.kind !== 'video')
  const grid = cameras.length > 1
  // The other side's media gone while the call goes on. Said only once it stays gone a moment: when they
  // hang up, their media leaves just before the call's end reaches this page, and it flashed.
  const peerGone = !!active && !active.groupID && peerSeen && snapshot.state === 'connected' && snapshot.remoteCount === 0
  const [peerAway, setPeerAway] = useState(false)
  useEffect(() => {
    if (!peerGone) {
      setPeerAway(false)
      return
    }
    const timer = setTimeout(() => setPeerAway(true), PEER_AWAY_GRACE_MS)
    return () => clearTimeout(timer)
  }, [peerGone])
  const hangUp = () => {
    diagnostic('CallEnd', { reason: 'hang-up', state: room.state, joined: joined.current, managed })
    endedHere.current = true
    mediaActive.current = false
    calls.mediaReady(roomID, false)
    stopLocalCapture(room)
    void encryption.close().catch(() => {})
    if (managed)
      void calls.finish().catch(() => {})
    else
      leave()
    void room.disconnect().catch(() => {})
  }
  return (
    // Opened from a ringing call, it shows at once: what it looks like is already on screen.
    <ProductModal visible={visible} animationType={managed ? 'none' : 'fade'} onShow={callPage.markShown} onRequestClose={dropped ? () => router.back() : putAwayCall ?? hangUp}>
      <CallPresentation
        group={!!shown?.groupID}
        name={name}
        id={shown?.groupID || shown?.peer || roomID}
        uri={conversation?.faceURL}
        status={
          dropped
            ? tr('call.droppedEnded')
            : ended
              ? tr('call.ended')
              : peerAway
                ? tr('call.peerAway')
                : snapshot.state === 'connected' && connectedAt
                  ? `${Math.floor(elapsed / 60)
                    .toString()
                    .padStart(
                      2,
                      '0'
                    )}:${(elapsed % 60).toString().padStart(2, '0')}${active?.groupID ? ` · ${tr('chatInfo.memberCount', { count: participants.length })}` : ''}`
                  : tr(status)
        }
        error={task.error}
        cameras={cameras.length > 0}
        stage={stage && (
          <MediaTrack
            audible={active?.media.speaker !== false}
            key={stage.publication.trackSid}
            layout='stage'
            participant={stage.participant}
            publication={stage.publication}
            track={stage.track}
          />
        )}
        inset={inset && (
          <MediaTrack
            audible={active?.media.speaker !== false}
            key={inset.publication.trackSid}
            layout='inset'
            participant={inset.participant}
            publication={inset.publication}
            track={inset.track}
          />
        )}
        media={
          <View style={{ width: '100%', marginTop: 12 }}>
            {/* Audio draws nothing on the phone; on the web it plays through here. */}
            {sounds.map(({ participant, publication, track }) => (
              <MediaTrack
                audible={active?.media.speaker !== false}
                key={publication.trackSid}
                participant={participant}
                publication={publication}
                track={track}
              />
            ))}
            {/* One camera spans the page; more sit two to a row, so a group's fit above the controls. */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 }}>
              {cameras.map(({ participant, publication, track }) => (
                <View key={publication.trackSid} style={{ width: grid ? '48.5%' : '100%' }}>
                  <Text numberOfLines={1} style={{ color: '#fff', fontSize: 12, marginBottom: 4 }}>
                    {nameOf(participant.name || '') || participant.identity || session.userID}
                    {participant.isLocal ? tr('call.me') : ''}
                  </Text>
                  <View style={{ width: '100%', aspectRatio: grid ? 3 / 4 : 4 / 3, borderRadius: 12, overflow: 'hidden', backgroundColor: '#000' }}>
                    <MediaTrack
                      audible={active?.media.speaker !== false}
                      layout='stage'
                      participant={participant}
                      publication={publication}
                      track={track}
                    />
                  </View>
                </View>
              ))}
            </View>
          </View>
        }
      >
        <CallMediaControls room={room} encryption={encryption} task={task} mediaActive={mediaActive} active={active} roomID={roomID} managed={managed} snapshot={snapshot} setRevision={setRevision} hangUp={hangUp} dropped={dropped} mediaSet={mediaSet} />
      </CallPresentation>
      {/* A failed call says why at once, here: this modal covers every other page's toast, and it
          can stay up for seconds after the failure, until the server ends the call. The pages
          under it hide theirs meanwhile, and show what is left of it once the modal closes. */}
      <ProductToast modal />
    </ProductModal>
  )
}
