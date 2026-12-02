import type { Room, RoomOptions } from 'livekit-client'
import type { Session } from '../domain/types'
import type { MediaPreferences } from './server-controller'

export interface CallEncryption {
  options: Partial<RoomOptions>
  start: (room: Room, context: {
    session: Session
    baseURL: string
    roomID: string
    conversationID: string
    peerID?: string
    current: () => boolean
    preferences: () => MediaPreferences
    failed: () => void
  }) => Promise<void>
  setMicrophone: (enabled: boolean, current: () => boolean) => Promise<void>
  setCamera: (enabled: boolean, current: () => boolean) => Promise<void>
  close: () => Promise<void>
}
