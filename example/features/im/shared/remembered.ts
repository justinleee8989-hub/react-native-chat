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
export function rememberedValue<T> (persist?: { name: string, storage: KeptStorage }) {
  let kept: { account: string, value: T } | undefined
  const key = (account: string) => `openim-kept-v1:${persist?.name}:${account.split(':')[0]}`
  return {
    get: (account: string) => (kept?.account === account ? kept.value : undefined),
    set: (account: string, value: T) => {
      kept = { account, value }
      if (persist)
        void persist.storage.setItem(key(account), JSON.stringify(value)).catch(() => {})
    },
    /** What was kept, from the device when nothing is in memory: undefined when there is none. */
    load: async (account: string): Promise<T | undefined> => {
      if (kept?.account === account)
        return kept.value
      if (!persist)
        return undefined
      try {
        const saved = await persist.storage.getItem(key(account))
        if (saved === null)
          return undefined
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
