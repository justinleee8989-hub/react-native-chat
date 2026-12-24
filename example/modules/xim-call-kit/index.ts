import { requireOptionalNativeModule } from 'expo'

/**
 * What happened in the call banner: `incoming` it rings; `answer` or `decline` there; `hangUp`
 * there, of a call answered there (or the system let all go); `endedRemotely` the server said the
 * call ended (a VoIP push) while it rang; `mute` the system's mute button (or the app's own, through
 * `setMuted`).
 */
export type CallKitEvent =
  | { type: 'incoming' | 'answer' | 'decline' | 'hangUp' | 'endedRemotely', room: string }
  | { type: 'mute', room: string, muted: boolean }

type Subscription = { remove (): void }

/**
 * Incoming calls in the iPhone's call banner (LiveCommunicationKit, iOS 17.4+, with PushKit's VoIP
 * pushes): `CallCenter.swift`. Named after CallKit, the system call UI it stands in for, so it reads
 * as the calls' native side. Absent elsewhere (Android, the web).
 */
export type XimCallKit = {
  available (): Promise<boolean>
  enable (): Promise<void>
  disable (): Promise<void>
  token (): Promise<string>
  setNames (names: Record<string, string>): Promise<void>
  /** The app's microphone button, for the system's mute to follow. A call not in the call banner: nothing. */
  setMuted (room: string, muted: boolean): Promise<void>
  /** The call ended as the app saw it: over (`ended`), or never listed here (`failed`). */
  reportEnded (room: string, outcome: 'failed' | 'ended'): Promise<void>
  addListener (event: 'onEvent', listener: (event: CallKitEvent) => void): Subscription
  addListener (event: 'onToken', listener: (event: { token: string }) => void): Subscription
}

export default requireOptionalNativeModule<XimCallKit>('XimCallKit')
