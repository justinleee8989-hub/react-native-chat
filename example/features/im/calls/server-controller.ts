import type { IMMessage } from '../domain/types'
import type { MessageKey } from '../i18n/translate.ts'
import { diagnostic } from '../shared/diagnostics.ts'
import { isProductError, ProductError } from '../shared/product-error.ts'
import type { CallNotice } from './call-notice.ts'
import { isCallServiceUnavailable } from './errors.ts'
import { type CallSignal, parseSignal, type SignalKind } from './signaling.ts'
import { terminalMetadata } from './terminal-metadata.ts'
export interface ServerCall {
  room: string
  caller: string
  callee?: string
  groupID?: string
  status: string
  created: number
  expires: number
  ended?: number
  connectedAt?: number
  durationSeconds?: number
  serverRecordDelivery?: boolean
  members: Record<string, { lease: number }>
}
export interface CallRequest { action: string, room?: string, peer?: string, groupID?: string, requestID?: string }
const results: Record<string, MessageKey> = { ended: 'call.ended', canceled: 'call.canceled', rejected: 'call.rejected', missed: 'call.missed', disconnected: 'call.droppedEnded' }
/** The call on this device, as this device sees it. */
interface ActiveCall extends CallSignal { peer: string, phase: 'incoming' | 'outgoing' | 'accepting' | 'connected' }
export interface MediaPreferences { microphone: boolean, camera: boolean, speaker: boolean }
/**
 * `notice` names what happened to the last call; `error` is a failure, put into words by the screen.
 * `outcomes` are the server's own words on how this user's recent one-to-one calls ended (the
 * record it sends to the chat), by room, as soon as its answer says so: the server sends those
 * records every few seconds, so the chat shows a call's row as ended from here until its record
 * arrives, instead of seconds after hanging up.
 */
interface State { active?: ActiveCall & { groupID?: string, media: MediaPreferences, connectedAt?: number }, error: unknown, notice: MessageKey | '', outcomes: Record<string, CallSignal> }
const outcomeKinds: Record<string, SignalKind> = { canceled: 'cancel', rejected: 'reject', missed: 'missed', ended: 'end', disconnected: 'disconnected' }
const OUTCOMES_KEPT = 20
// How often a call on here is checked with the server when no message has said how it goes: the
// heartbeat that keeps the media's lease while it is connected, otherwise this one call.
const HEARTBEAT_MS = 8000
const CHECK_MS = 10000
// Once the other side is in the media, the server has noted when the call connected (the call
// page's timer counts from it): asked for at once, then after each of these waits while it is not
// there yet. After the last, the heartbeat brings it.
const CONNECT_RETRY_MS = [1000, 2000, 4000]
/** The record the server will send for this ended call, or none while it is not one it sends. */
export function serverOutcome (call: ServerCall): CallSignal | undefined {
  const kind = outcomeKinds[call.status]
  if (!kind || call.groupID || !call.serverRecordDelivery || !call.callee)
    return
  const signal = { version: 2 as const, eventID: `rtc-terminal:${call.room}`, room: call.room, caller: call.caller, callee: call.callee, status: call.status, kind, expires: call.expires, ended: call.ended, connectedAt: call.connectedAt, durationSeconds: call.durationSeconds }
  return terminalMetadata(signal) ? { ...signal, ended: signal.ended! } : undefined
}
/** An error's kind for a log line: never its message, which may hold a server's words. */
const errorName = (error: unknown) => error instanceof Error ? error.name : typeof error

export function createServerCallController ({ request, record, now = Date.now, media = { microphone: true, camera: false, speaker: true } }: {
  request: (request: CallRequest) => Promise<ServerCall[]>
  record: (peer: string, signal: CallSignal) => Promise<void>
  now?: () => number
  /** The media a new call starts with (`default-media.ts`). */
  media?: MediaPreferences
}) {
  let self = ''; let epoch = 0; let revision = 0; let state: State = { error: '', notice: '', outcomes: {} }
  let pending = false; let polling = false; let lastPoll = 0; let lastOK = 0; let mediaRoom = ''
  // Set when the user's calls are to be listed once (sign-in, back in the app, the IM connection
  // back), for a call that rang while no message could arrive. Cleared once a list is answered.
  let listDue = false
  // Counts the server's notices (notified): a list asked for before the latest one may not show it, and leaves the list due.
  let notices = 0
  // The call whose connect time is being asked for (peerJoined), how many times so far, and when next.
  let connectRoom = ''; let connectChecks = 0; let nextConnectCheck = 0
  // Set when the server has no call service: polling stops instead of asking every two seconds for
  // as long as the app is open. It starts again on the next sign-in, or when the user's own use of
  // calls (the 通话 page, starting or joining a call) gets an answer.
  let unavailable = false
  const ignored = new Set<string>()
  // Calls answered on this device: any other ringing here that the server says is answered was
  // answered on another of this user's devices.
  const answeredHere = new Set<string>()
  // Those showing a call that is not this device's (a group call's invitation card), by room:
  // told when the server says it changed.
  const roomWatchers = new Map<string, Set<() => void>>()
  const listeners = new Set<() => void>()
  // Those waiting for a call's media to connect here (whenMediaReady): told of every change.
  const mediaWaiters = new Set<() => void>()
  const currentCall = () => state.active
  const update = (patch: Partial<State>) => {
    state = { ...state, ...patch }; listeners.forEach(fn => fn()); mediaWaiters.forEach(fn => fn())
  }
  // Outcomes worked out here, at hanging up, until the server's own answer replaces them.
  const provisional = new Set<string>()
  const withOutcome = (call?: ServerCall): Partial<State> => {
    const outcome = call && serverOutcome(call)
    if (!outcome || (state.outcomes[outcome.room] && !provisional.has(outcome.room)))
      return {}
    provisional.delete(outcome.room)
    return { outcomes: Object.fromEntries([...Object.entries(state.outcomes).slice(1 - OUTCOMES_KEPT), [outcome.room, outcome]]) }
  }
  /**
   * `listed` is true for the list of all this user's calls, which has those of their other devices
   * too: only an incoming one-to-one ring or this device's current call is taken up here. Group
   * membership belongs to the account, so it cannot prove this device joined the media. Every
   * other answer is about the one call this device acted on.
   */
  function apply (calls: ServerCall[], listed = false) {
    // Any answer from the authority means the call service is there again.
    unavailable = false
    const previous = state.active
    const existing = calls.find(c => c.room === previous?.room)
    const endedNow = !!existing && !!results[existing.status]
    if (endedNow) {
      ignored.add(existing.room)
      // Still ringing here but ended, not canceled: it was answered and ended within one poll, as
      // when the other side could not connect. Said as such, not as a call that took place.
      const unseen = previous?.phase === 'outgoing' && existing.status === 'ended'
      update({ active: undefined, notice: unseen ? 'call.endedBeforeConnect' : results[existing.status], ...withOutcome(existing) })
    }
    // Ringing here and answered, but not here: answered on another of this user's devices, whose
    // call it is now. This one stops ringing, saying nothing, rather than joining it.
    if (previous?.phase === 'incoming' && existing?.status === 'accepted' && !answeredHere.has(existing.room)) {
      ignored.add(existing.room)
      update({ active: undefined, notice: '' })
      return
    }
    // Dialed or answered on another of this user's devices: that device's call, not this one's.
    const elsewhere = (c: ServerCall) => listed && c.room !== previous?.room && !(!c.groupID && c.status === 'ringing' && c.callee === self)
    const active = calls.find(c => !ignored.has(c.room) && (c.status === 'ringing' || c.status === 'accepted') && (!c.groupID || !!c.members[self]) && !elsewhere(c))
    if (active) {
      const peer = active.caller === self ? active.callee || '' : active.caller
      const same = previous?.room === active.room
      update({ active: { room: active.room, expires: active.expires, kind: 'invite', peer, groupID: active.groupID,
        connectedAt: active.connectedAt, caller: active.caller, callee: active.callee,
        media: same ? previous.media : { ...media },
        name: same ? previous.name : peer,
        phase: active.status === 'accepted' ? 'connected' : active.caller === self ? 'outgoing' : 'incoming' },
      // A new call: what happened to an earlier one is no longer news, and the same ending said again
      // shows again. One that ended in this same answer is still said.
      ...(same || endedNow ? {} : { notice: '' }) })
    } else if (previous && !results[existing?.status || '']) {
      update({ active: undefined, notice: 'call.ended' })
    }
  }
  async function remember (call: ActiveCall, kind: SignalKind, generation: number) {
    if (!call.peer || generation !== epoch)
      return
    try {
      await record(call.peer, { room: call.room, expires: call.expires, kind })
    } catch (cause) {
      // The screen says only that the record failed; why stays on the error, for logs.
      if (generation === epoch)
        update({ error: Object.assign(new ProductError('call.recordFailed'), { cause }) })
    }
  }
  async function poll () {
    if (!self || polling || pending)
      return
    const generation = epoch; const pollRevision = revision; const noticesBefore = notices
    polling = true
    try {
      const calls = await request({ action: 'list' })
      if (generation !== epoch || pollRevision !== revision) {
        if (generation === epoch)
          polling = false
        return
      }
      apply(calls, true)
      listDue = notices !== noticesBefore; lastOK = now()
    } catch (error) {
      failed(error, generation)
    }
    if (generation === epoch)
      polling = false
  }
  /** The fallback for the call on here: its heartbeat, or this one call when there is none to send. */
  async function check () {
    const active = state.active
    if (!self || !active || polling || pending)
      return
    const generation = epoch; const checkRevision = revision
    polling = true
    try {
      const room = active.room
      const started = now()
      const beat = active.phase === 'connected' && mediaRoom === room
      // A heartbeat answers with the call while it is on; refused, this one call says how it stands.
      let renewed = true
      const calls = beat
        ? await request({ action: 'heartbeat', room }).catch((error: unknown) => {
          renewed = false
          diagnostic('CallCheck', { action: 'heartbeat', ok: false, ms: now() - started, error: errorName(error) })
          return request({ action: 'get', room })
        })
        : await request({ action: 'get', room })
      diagnostic('CallCheck', { action: beat ? 'heartbeat' : 'get', ok: renewed, ms: now() - started, status: calls.find(c => c.room === room)?.status ?? 'missing', connected: !!calls.find(c => c.room === room)?.connectedAt })
      if (generation !== epoch || checkRevision !== revision) {
        if (generation === epoch)
          polling = false
        return
      }
      apply(calls)
      // A call still on whose lease was not renewed is not confirmed: past the grace it stops here.
      if (renewed || !state.active)
        lastOK = now()
      else
        failed(undefined, generation)
    } catch (error) {
      diagnostic('CallCheck', { ok: false, error: errorName(error) })
      failed(error, generation)
    }
    if (generation === epoch)
      polling = false
  }
  /**
   * Asks the server now (the call on here, else the user's calls); one already asked for answers
   * first, and the next tick asks again. Returns the asking, if it did.
   */
  function askNow () {
    if (polling || pending) {
      lastPoll = 0
      return
    }
    lastPoll = now()
    return state.active ? check() : poll()
  }
  /** Asks for the call's connect time when one of those checks is due. */
  function checkConnected () {
    const active = state.active
    if (!active || active.room !== connectRoom || active.connectedAt || connectChecks > CONNECT_RETRY_MS.length ||
      now() < nextConnectCheck || polling || pending)
      return
    nextConnectCheck = now() + (CONNECT_RETRY_MS[connectChecks] ?? 0)
    connectChecks++
    lastPoll = now(); void check()
  }
  function failed (error: unknown, generation: number) {
    if (generation === epoch && state.active && now() - lastOK > 15000)
      diagnostic('CallCheck', { dropped: true, since: now() - lastOK })
    if (generation === epoch && isCallServiceUnavailable(error))
      unavailable = true
    if (generation === epoch && state.active && now() - lastOK > 15000) {
      ignored.add(state.active.room)
      // Unreachable for that long, the network is gone: said like a call the server says dropped.
      update({ active: undefined, notice: 'call.droppedEnded' })
    }
  }
  /** Leaves `call` here at once, saying `notice`, then ends it with the server, whose answer names how it ended. */
  /**
   * A connected one-to-one call ended here shows as ended in the chat at once, with how long it
   * lasted counted here: the page closes before the server answers, and its row read 音视频通话,
   * then grew its duration a moment later. The server's answer, then its record, replace it.
   */
  function hungUp (call: NonNullable<State['active']>): Partial<State> {
    if (call.phase !== 'connected' || call.groupID || !call.connectedAt || !call.caller || !call.callee || state.outcomes[call.room])
      return {}
    const ended = Math.max(now(), call.connectedAt)
    const outcome: CallSignal = { version: 2, eventID: `rtc-terminal:${call.room}`, room: call.room, caller: call.caller, callee: call.callee, status: 'ended', kind: 'end', expires: call.expires, ended, connectedAt: call.connectedAt, durationSeconds: Math.floor((ended - call.connectedAt) / 1000) }
    provisional.add(call.room)
    return { outcomes: Object.fromEntries([...Object.entries(state.outcomes).slice(1 - OUTCOMES_KEPT), [call.room, outcome]]) }
  }
  async function leave (call: NonNullable<State['active']>, notice: MessageKey) {
    const generation = epoch; revision++
    ignored.add(call.room)
    update({ active: undefined, notice, ...hungUp(call) })
    const action = call.phase === 'connected' ? call.groupID ? 'leave' : 'end' : call.phase === 'incoming' ? 'reject' : 'cancel'
    // A failure here is not said, only thrown: the user has already left on this side, and the
    // server ends a call nobody keeps alive once its lease runs out, so there is nothing to do.
    const calls = await request({ action, room: call.room })
    if (generation === epoch) {
      const result = calls.find(item => item.room === call.room)
      const status = result?.status || ''
      // An outcome guessed at hanging up that the server does not confirm is dropped.
      const answered = withOutcome(result)
      if (!answered.outcomes && provisional.delete(call.room))
        answered.outcomes = Object.fromEntries(Object.entries(state.outcomes).filter(([room]) => room !== call.room))
      update({ notice: results[status] || 'call.left', ...answered })
      // A drop is the server's to record; any other ending it does not record is recorded from here.
      const kind = status === 'disconnected' ? undefined : outcomeKinds[status]
      if (!call.groupID && !result?.serverRecordDelivery && kind)
        await remember(call, kind, generation)
    }
  }
  return {
    setMediaPreference (room: string, key: keyof MediaPreferences, enabled: boolean) {
      const active = state.active
      if (active?.room === room)
        update({ active: { ...active, media: { ...active.media, [key]: enabled } } })
    },
    mediaReady (room: string, ready: boolean) {
      if (ready)
        mediaRoom = room
      else if (mediaRoom === room)
        mediaRoom = ''
      mediaWaiters.forEach(fn => fn())
    },
    /** The other side is in this call's media here: its connect time is asked for, once per call. */
    peerJoined (room: string) {
      if (connectRoom === room || state.active?.room !== room)
        return
      connectRoom = room; connectChecks = 0; nextConnectCheck = 0
      checkConnected()
    },
    /**
     * Someone left the call's media, or its room closed: they may have hung up. The server's notice
     * does not reach an iPhone app in the background (a call answered from the lock screen), so the
     * call is asked after at once, and again on the next tick: the hang-up may reach the server a
     * moment after the media left.
     */
    peerLeft (room: string) {
      if (state.active?.room !== room)
        return
      void askNow()?.finally(() => {
        if (state.active?.room === room)
          lastPoll = 0
      })
    },
    /** Whether this call's media connects here (true) or the call ends here first (false). */
    whenMediaReady (room: string) {
      return new Promise<boolean>(resolve => {
        const settle = () => {
          const active = state.active?.room === room
          if (active && mediaRoom !== room)
            return
          mediaWaiters.delete(settle)
          resolve(active)
        }
        mediaWaiters.add(settle)
        settle()
      })
    },
    snapshot: () => state,
    notifyError: (error: unknown) => update({ error }),
    subscribe: (fn: () => void) => {
      listeners.add(fn); return () => {
        listeners.delete(fn)
      }
    },
    reset (user: string) {
      self = user; mediaRoom = ''; connectRoom = ''; epoch++; pending = false; polling = false; lastPoll = 0; lastOK = now(); listDue = !!user; unavailable = false; ignored.clear(); answeredHere.clear(); provisional.clear(); update({ active: undefined, error: '', notice: '', outcomes: {} })
    },
    dismiss: () => update({ error: '', notice: '' }),
    /** The call service answered a request made outside the controller (the 通话 page's list). */
    serviceAnswered () {
      unavailable = false
    },
    /**
     * The chat server says a call changed (call-notice.ts). The call on here is checked at once; with
     * none on here, the user's calls are listed, so a call to them rings. That is how a call rings
     * and connects now: its invitation and answer are no longer chat messages, each of which counted
     * as unread. A check already under way may have been answered before the change, so the next
     * tick asks again.
     */
    notified (notice: CallNotice) {
      if (!self)
        return
      unavailable = false; notices++
      roomWatchers.get(notice.room)?.forEach(fn => fn())
      const active = state.active
      if (active ? active.room !== notice.room : !!notice.groupID)
        return
      if (!active)
        listDue = true
      void askNow()
    },
    /** Calls `fn` whenever the server says call `room` changed, until the returned function is called. */
    watchRoom (room: string, fn: () => void) {
      const watchers = roomWatchers.get(room) ?? new Set()
      watchers.add(fn)
      roomWatchers.set(room, watchers)
      return () => {
        watchers.delete(fn)
        if (!watchers.size && roomWatchers.get(room) === watchers)
          roomWatchers.delete(room)
      }
    },
    /** Lists the user's calls on the next tick: back in the app, or the IM connection back. */
    recheck () {
      if (self && !state.active) {
        listDue = true; lastPoll = 0
      }
    },
    /**
     * The record of how a one-to-one call ended ends it here at once (the server's notice, `notified`,
     * may come after it). Only the two people in the call can write to their chat, and the record
     * counts only as sent by its caller, which the server sends it as: one that is not true can do no
     * more than either of them hanging up, and is ended with the server too. Invitations and answers
     * are the server's notices; the chat messages for them, sent by versions before those, are not
     * taken up (every app now has the notices, 2026-12-22).
     */
    receive (message: unknown) {
      const item = message as IMMessage
      if (!self || item.groupID || !item.sendID || !item.recvID)
        return
      // One this device cannot open may be a call invitation (a device the account has not let in
      // yet opens none): the server's list says, so the call rings here and can be declined.
      if (item.encryptedUnavailable && item.recvID === self && item.sendID !== self && !state.active) {
        listDue = true; lastPoll = 0
        return
      }
      if (item.contentType !== 101)
        return
      const signal = parseSignal(item.textElem?.content || '')
      // Only the record of how a call ended (version 2) is taken up.
      if (signal?.version !== 2)
        return
      const call = state.active
      if (!call || call.groupID || call.room !== signal.room || call.expires !== signal.expires)
        return
      const fromPeer = item.sendID === call.peer && item.recvID === self
      const fromSelf = item.sendID === self && item.recvID === call.peer
      if ((fromPeer || fromSelf) && item.sendID === signal.caller && item.recvID === signal.callee)
        void leave(call, results[signal.status || ''] || 'call.ended').catch(() => {})
    },
    tick () {
      if (unavailable || !self)
        return
      checkConnected()
      const active = state.active
      const every = !active ? CHECK_MS : active.phase === 'connected' && mediaRoom === active.room ? HEARTBEAT_MS : CHECK_MS
      if ((active || listDue) && now() - lastPoll > every) {
        lastPoll = now(); void (active ? check() : poll())
      }
    },
    poll,
    async start (peer: string, name: string, requestID: string) {
      if (pending || state.active)
        throw new ProductError('call.alreadyActive')
      const generation = epoch; revision++; pending = true
      try {
        // The server tells the callee's devices it rings (notified); no invitation is sent.
        const calls = await request({ action: 'create', peer, requestID: requestID.replace(/^imcall-/, '') })
        if (generation !== epoch)
          return
        lastOK = now(); apply(calls)
        const active = currentCall()
        if (active)
          update({ active: { ...active, name }, error: '', notice: '' })
      } finally {
        if (generation === epoch)
          pending = false
      }
    },
    async group (groupID: string, requestID: string) {
      if (pending || state.active)
        throw new ProductError('call.alreadyActive')
      const generation = epoch; revision++; pending = true
      try {
        const calls = await request({ action: 'create', groupID, requestID })
        if (generation !== epoch)
          throw new ProductError('session.changed')
        lastOK = now(); apply(calls); return calls[0]
      } finally {
        if (generation === epoch)
          pending = false
      }
    },
    async join (room: string) {
      if (state.active || pending)
        return
      const generation = epoch; revision++; pending = true
      try {
        const calls = await request({ action: 'join', room })
        if (generation === epoch) {
          lastOK = now()
          ignored.delete(room)
          apply(calls)
        }
      } finally {
        if (generation === epoch)
          pending = false
      }
    },
    async accept () {
      const call = state.active
      if (!call || call.phase !== 'incoming' || pending)
        return
      const generation = epoch; revision++; pending = true
      answeredHere.add(call.room)
      try {
        // The server tells the caller, and this user's other devices, that it is answered (notified).
        const calls = await request({ action: 'accept', room: call.room })
        if (generation === epoch && !ignored.has(call.room)) {
          lastOK = now(); apply(calls)
        }
      } catch (error) {
        if (generation !== epoch || !isProductError(error) || error.key !== 'call.encryptionRequired')
          throw error
        // This device cannot take any call yet: declined, so the caller stops ringing, with the reason left on screen.
        update({ error })
        await leave(call, 'call.rejected').catch(() => {})
      } finally {
        if (generation === epoch)
          pending = false
      }
    },
    /**
     * Declines the call ringing in `room` from its notification (its 拒接), listed here or not yet:
     * the app may have been started in the background for it, and has only a few seconds. The
     * server records it, and tells the caller.
     */
    async decline (room: string) {
      const call = state.active
      if (call?.room === room && call.phase === 'incoming')
        return leave(call, 'call.rejected')
      if (!room || ignored.has(room))
        return
      const generation = epoch
      ignored.add(room); revision++
      try {
        await request({ action: 'reject', room })
      } catch (error) {
        // Not declined after all, unless another account has come in meanwhile (reset).
        if (generation === epoch)
          ignored.delete(room)
        throw error
      }
    },
    /** Ends the call on here: cancels, rejects, ends or leaves it, as its phase calls for. */
    async finish () {
      const call = state.active
      if (call)
        await leave(call, 'call.ended')
    },
  }
}
