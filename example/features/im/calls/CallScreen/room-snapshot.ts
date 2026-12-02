import type { Participant, Room } from 'livekit-client'

function participantSnapshot (participant: Participant) {
  // Muted cameras retain their last frame; unsubscribed cameras have no usable stream.
  const publications = [...participant.trackPublications.values()]
    .filter(publication => publication.kind !== 'video' || (!publication.isMuted && !!publication.track))
    .map(publication => ({ participant, publication, track: publication.track, kind: publication.kind }))
  return { participant, publications, camera: publications.find(item => item.kind === 'video') }
}

// LiveKit mutates Room and publication maps in place. Each event revision must produce
// new render values so React Compiler cannot reuse the previous camera layout or controls.
export function readRoomSnapshot (room: Room, revision: number) {
  const local = participantSnapshot(room.localParticipant)
  const remote = [...room.remoteParticipants.values()].map(participantSnapshot)
  return {
    revision,
    state: room.state,
    microphone: room.localParticipant.isMicrophoneEnabled,
    camera: room.localParticipant.isCameraEnabled,
    participants: [local, ...remote],
    ownCamera: local.camera,
    remoteCamera: remote.find(item => item.camera)?.camera,
    remoteCount: remote.length,
  }
}

export type CallRoomSnapshot = ReturnType<typeof readRoomSnapshot>
