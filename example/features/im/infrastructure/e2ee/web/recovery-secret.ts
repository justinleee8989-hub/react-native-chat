/** A short-lived display slot, never a persistent settings store. Revoking its
 * revision rejects and wipes responses that arrive after blur or backgrounding.
 */
export function createRecoverySecretSlot<T extends { code: Uint8Array }> () {
  let generation = 0
  let selected: T | undefined
  return {
    revision: () => generation,
    clear () {
      generation++
      selected?.code.fill(0)
      selected = undefined
    },
    accept (value: T, revision: number, current: () => boolean) {
      if (revision !== generation || !current()) {
        value.code.fill(0)
        return false
      }
      selected?.code.fill(0)
      selected = value
      return true
    },
  }
}

export async function withRecoveryCode<T> (text: string, work: (code: Uint8Array) => Promise<T>) {
  const code = new TextEncoder().encode(text.trim())
  try {
    return await work(code)
  } finally {
    code.fill(0)
  }
}
