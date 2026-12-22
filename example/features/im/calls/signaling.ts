import type { MessageKey, Translate } from '../i18n/translate.ts'
import { formatCallDuration, terminalMetadata, type TerminalMetadata } from './terminal-metadata.ts'

export type SignalKind = 'invite' | 'accept' | 'reject' | 'busy' | 'cancel' | 'end' | 'missed' | 'disconnected'
export interface CallSignal extends Partial<TerminalMetadata> { room: string, expires: number, kind: SignalKind, name?: string }
export interface ActiveCall extends CallSignal { peer: string, phase: 'incoming' | 'outgoing' | 'accepting' | 'connected' }
// Wire format the chat server also matches: never shown, never translated.
const prefix = '[OpenIM 呼叫] ' // i18n-ignore
const labels: Record<SignalKind, MessageKey> = { invite: 'call.incoming', accept: 'call.answered', reject: 'call.rejected', busy: 'call.peerBusy', cancel: 'call.canceled', end: 'call.ended', missed: 'call.missed', disconnected: 'call.interrupted' }
export function encodeSignal (signal: CallSignal) {
  return prefix + JSON.stringify(signal)
}
export function parseSignal (text: string): CallSignal | undefined {
  if (!text.startsWith(prefix))
    return
  try {
    const value = JSON.parse(text.slice(prefix.length))
    const metadata = value.version === 2 ? terminalMetadata(value) : undefined
    if (value.version !== undefined && !metadata)
      return
    if (typeof value.room === 'string' && /^imcall-[a-f0-9-]{36}$/.test(value.room) && Number.isSafeInteger(value.expires) && Object.hasOwn(labels, value.kind))
      return { ...metadata, room: value.room, expires: value.expires, kind: value.kind, name: typeof value.name === 'string' ? value.name.slice(0, 80) : undefined }
  } catch { /* Non-protocol text remains an ordinary message. */ }
}
export function signalSummary (text: string, tr: Translate) {
  const signal = parseSignal(text)
  return signal ? [tr(labels[signal.kind]), signal.connectedAt ? formatCallDuration(signal.durationSeconds) : ''].filter(Boolean).join(' ') : text
}
