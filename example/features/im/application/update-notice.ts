import { valueStore } from '../shared/value-store'

/**
 * The person put a ready update off ("Later"), on every platform. 我的 and its About row show a
 * dot until the About page, where it can be applied, has been opened. Not kept across launches:
 * the next launch applies the update anyway.
 */
const deferred = valueStore(false)

export const deferUpdate = () => deferred.set(true)
export const markUpdateSeen = () => deferred.set(false)
export const useUpdateDeferred = deferred.useValue
