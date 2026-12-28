import type { Translate } from '../i18n'
import { showProductToast } from '../shared/ProductToast'

/** What became of a file the user opened or saved: false when they gave it up. */
export type ChatFileResult = 'saved' | 'done' | 'revealed' | false

const said = { saved: 'file.saved', revealed: 'file.revealed' } as const

/**
 * Says what became of a file the user opened or saved, when there is something to say: saved, or
 * only shown in its folder by the desktop app (a program or script is never started there).
 */
export function sayFileResult (result: ChatFileResult | undefined, tr: Translate) {
  if (result === 'saved' || result === 'revealed')
    showProductToast(tr(said[result]))
}
