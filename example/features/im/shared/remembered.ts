/**
 * The last data a screen loaded, for the signed-in account only, so that the same screen mounted
 * again starts from it and refreshes quietly instead of starting empty.
 *
 * On PC a master list (通讯录, 我的) is mounted again whenever navigation moves between the section
 * root and a detail; starting empty, it showed its loading state and then jumped to the content.
 * Another account never reads it: a different key clears what was kept.
 *
 * `persist`: also saved on the device, for data with no other copy there (the chat server's, not the
 * SDK's, whose database already keeps it), so that a cold start without the server still shows it.
 * Saved under the account's user ID, the part of `account` before its first `:`, so a new token for
 * the same user still finds it.
 */
export type KeptStorage = {
  getItem: (key: string) => Promise<string | null>
  setItem: (key: string, value: string) => Promise<void>
}
const prefix = 'openim-kept-v1:'
// Every value kept in memory, so that signing out forgets them all (`forgetRemembered`).
const forgetters = new Set<(userID: string) => void>()
// When each user was last signed out, counted in sign-outs: a device read started before it is of
// data no longer there, and is not kept.
let signOuts = 0
const signedOut = new Map<string, number>()
export function rememberedValue<T> (persist?: { name: string, storage: KeptStorage }) {
  let kept: { account: string, value: T } | undefined
  const userOf = (account: string) => account.split(':')[0]
  const key = (account: string) => `${prefix}${persist?.name}:${userOf(account)}`
  // The last JSON saved, so a visit that reads the same data again does not write it again.
  let written: string | undefined
  // The account the device has nothing saved for, so a screen mounted again does not read it again.
  let absent: string | undefined
  forgetters.add(userID => {
    if (kept && userOf(kept.account) === userID) {
      kept = undefined
      written = undefined
    }
  })
  return {
    get: (account: string) => (kept?.account === account ? kept.value : undefined),
    set: (account: string, value: T) => {
      kept = { account, value }
      if (!persist)
        return
      absent = undefined
      const json = JSON.stringify(value)
      if (`${key(account)}\n${json}` === written)
        return
      written = `${key(account)}\n${json}`
      void persist.storage.setItem(key(account), json).catch(() => {
        written = undefined
      })
    },
    /** What was kept, from the device when nothing is in memory: undefined when there is none. */
    load: async (account: string): Promise<T | undefined> => {
      if (kept?.account === account)
        return kept.value
      if (!persist || absent === account)
        return undefined
      const started = signOuts
      try {
        const saved = await persist.storage.getItem(key(account))
        if ((signedOut.get(userOf(account)) ?? 0) > started)
          return undefined
        if (saved === null) {
          absent = account
          return undefined
        }
        const value = JSON.parse(saved) as T
        // Something set while it was read is newer.
        if (kept?.account !== account)
          kept = { account, value }
        return kept.value
      } catch {
        return undefined
      }
    },
  }
}

/**
 * Forgets what was kept for a user who signs out, in memory and on the device, including values of
 * screens not opened since the app started.
 */
export async function forgetRemembered (
  storage: { getAllKeys: () => Promise<readonly string[]>, removeMany: (keys: string[]) => Promise<void> },
  userID: string
) {
  signedOut.set(userID, ++signOuts)
  forgetters.forEach(forget => forget(userID))
  const keys = (await storage.getAllKeys()).filter(key => key.startsWith(prefix) && key.endsWith(`:${userID}`))
  if (keys.length)
    await storage.removeMany(keys)
}

/**
 * As `rememberedValue`, one value per key (a person, a group): a page opened again starts from what
 * it showed last time and refreshes quietly, instead of a placeholder that the content then replaces
 * during the slide-in. The oldest go past `limit`. `persist`: all of them also saved on the device
 * together, read back once (`load`) for the first visit after a cold start.
 */
export function rememberedByKey<T> (limit = 100, persist?: { name: string, storage: KeptStorage }) {
  let owner: string | undefined
  const values = new Map<string, T>()
  const userOf = (account: string) => account.split(':')[0]
  const storageKey = (account: string) => `${prefix}${persist?.name}:${userOf(account)}`
  // The device's copy, read once per account.
  let reading: { account: string, done: Promise<void> } | undefined
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  forgetters.add(userID => {
    if (owner && owner.split(':')[0] === userID) {
      values.clear()
      owner = undefined
      reading = undefined
      clearTimeout(saveTimer)
    }
  })
  const own = (account: string) => {
    if (owner !== account) {
      values.clear()
      owner = account
      // The device's copy read into memory was the last owner's: this account's is read again, and a
      // save still waiting would only write the last owner's values (`save` checks the owner).
      reading = undefined
      clearTimeout(saveTimer)
    }
  }
  const save = (account: string) => {
    if (!persist)
      return
    // Several pages set theirs in one go; written once.
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      if (owner === account)
        void persist.storage.setItem(storageKey(account), JSON.stringify([...values])).catch(() => {})
    }, 300)
  }
  return {
    get: (account: string, key: string) => (owner === account ? values.get(key) : undefined),
    set: (account: string, key: string, value: T) => {
      own(account)
      values.delete(key)
      values.set(key, value)
      if (values.size > limit)
        values.delete(values.keys().next().value!)
      save(account)
    },
    /** The key's value, from the device when memory has none: undefined when there is none. */
    load: async (account: string, key: string): Promise<T | undefined> => {
      if (owner === account && values.has(key))
        return values.get(key)
      if (!persist)
        return undefined
      if (reading?.account !== account) {
        const started = signOuts
        const read: { account: string, done: Promise<void> } = { account, done: Promise.resolve() }
        read.done = (async () => {
          try {
            const saved = await persist.storage.getItem(storageKey(account))
            // Another account took the memory meanwhile (`own`): this read is not that account's.
            if (!saved || reading !== read || (signedOut.get(userOf(account)) ?? 0) > started)
              return
            own(account)
            // Taken by this read: the device's copy is in memory now.
            reading = read
            // What was set while it was read is newer, and stays.
            for (const [id, value] of JSON.parse(saved) as [string, T][])
              if (!values.has(id) && values.size < limit)
                values.set(id, value)
          } catch {}
        })()
        reading = read
      }
      await reading.done
      return owner === account ? values.get(key) : undefined
    },
  }
}
