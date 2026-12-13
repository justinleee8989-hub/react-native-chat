import type { ServerConfig } from '../domain/types'
import type { createHomeSnapshots, SavedReadInfo } from '../infrastructure/storage/home-snapshot'
import type { Runtime } from './runtime'

/**
 * The read counts to keep: those asked for this run over those kept from before (`savedReadInfo`),
 * so a chat not opened this run keeps its count.
 */
export function readInfoToSave (runtime: Runtime): SavedReadInfo {
  const saved = runtime.state.savedReadInfo || {}
  const asked = runtime.state.messageReadInfo || {}
  const result: SavedReadInfo = { ...saved }
  for (const id of Object.keys(asked))
    result[id] = { ...saved[id], ...asked[id] }
  return result
}

/** Coalesce display snapshot writes; message and typing updates do no disk work. A read count does. */
export function watchHomeSnapshot (runtime: Runtime, cache: ReturnType<typeof createHomeSnapshots>, userID: string, config: ServerConfig) {
  let previous = runtime.state.conversations
  let previousRead = runtime.state.messageReadInfo
  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    timer = undefined
    if (runtime.state.session?.userID === userID && runtime.state.config === config && runtime.state.conversationsLoaded)
      void cache.save(userID, config, runtime.state.conversations, { readInfo: readInfoToSave(runtime) })
  }
  const stop = runtime.subscribe(() => {
    if (previous === runtime.state.conversations && previousRead === runtime.state.messageReadInfo)
      return
    previous = runtime.state.conversations
    previousRead = runtime.state.messageReadInfo
    if (timer !== undefined)
      clearTimeout(timer)
    timer = setTimeout(save, 250)
  })
  return {
    stop: () => {
      stop()
      if (timer !== undefined)
        clearTimeout(timer)
    },
    flush: async () => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      if (runtime.state.session?.userID === userID && runtime.state.config === config)
        await cache.save(userID, config, runtime.state.conversations, { required: true, readInfo: readInfoToSave(runtime) })
    },
  }
}
