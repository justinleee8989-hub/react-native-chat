import type { Translate } from '../i18n'
import { showProductToast } from '../shared/ProductToast'

const said = { saved: 'file.saved', revealed: 'file.revealed' } as const

/**
 * Says what became of a file the user opened or saved, when there is something to say: saved, or
 * only shown in its folder by the desktop app (a program or script is never started there).
 */
export function sayFileResult (result: 'saved' | 'done' | 'revealed' | false | undefined, tr: Translate) {
  if (result === 'saved' || result === 'revealed')
    showProductToast(tr(said[result]))
}
