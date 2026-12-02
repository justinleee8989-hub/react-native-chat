export type StartupPhase = 'home-data-layout' | 'startup-cover-hidden-commit' | 'native-splash-hide-requested'
  | 'home-data-invalidated' | 'chat-press' | 'chat-route-commit' | 'chat-layout' | 'chat-transition-end' | 'press-before-ready' | 'press-superseded'
export interface StartupObservation { schema: 1, clock: 'js-monotonic', phase: StartupPhase, atMs: number }

/** Application milestones only: this clock is not an OS process-start clock,
 * and neither React layout nor a hide request proves compositor visibility. */
export function createStartupObservation (
  enabled: boolean,
  now: () => number,
  emit: (event: StartupObservation) => void
) {
  let owner: string | undefined
  let target: string | undefined
  let last = -1
  let healthyLayout = false
  let closed = false
  const phases = new Set<StartupPhase>()
  const bind = (account: string) => {
    if (!enabled || closed || !account)
      return false
    if (owner && owner !== account) {
      closed = true
      return false
    }
    owner = account
    return true
  }
  const write = (phase: StartupPhase) => {
    if (!enabled || closed || !owner || phases.has(phase))
      return
    try {
      const atMs = now()
      if (!Number.isFinite(atMs) || atMs < 0 || atMs < last) {
        closed = true
        return
      }
      last = atMs
      phases.add(phase)
      // Account, token, conversation and message identifiers stay in memory.
      emit({ schema: 1, clock: 'js-monotonic', phase, atMs })
    } catch {
      // A missing clock or broken log sink must not break product navigation.
      closed = true
    }
  }
  return {
    homeLayout (account: string, eligible: boolean) {
      if (!bind(account))
        return
      if (!eligible && healthyLayout) {
        write('home-data-invalidated')
        closed = true
        return
      }
      healthyLayout = eligible
      if (eligible)
        write('home-data-layout')
    },
    coverHidden (account: string) {
      if (bind(account))
        write('startup-cover-hidden-commit')
    },
    splashRequested () {
      write('native-splash-hide-requested')
    },
    press (account: string, conversation: string, eligible: boolean) {
      if (!bind(account) || !conversation)
        return
      if (target) {
        write('press-superseded')
        closed = true
        return
      }
      if (!eligible || !healthyLayout || !phases.has('startup-cover-hidden-commit')) {
        write('press-before-ready')
        closed = true
        return
      }
      target = conversation
      write('chat-press')
    },
    chat (account: string, conversation: string, phase: 'chat-route-commit' | 'chat-layout' | 'chat-transition-end') {
      if (!target || target !== conversation || !bind(account))
        return
      write(phase)
    },
  }
}
