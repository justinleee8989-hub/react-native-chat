// The 用户协议 and 隐私政策 in each language, as LegalScreen shows them: legal-zh.ts is the original,
// legal-en.ts its translation with the same headings, items and table rows.
// A small markdown: ### headings, "1. " and "- " list items, | tables |, **bold**, blank lines between blocks.

import { privacyEn, termsEn } from './legal-en.ts'
import { privacyZh, termsZh } from './legal-zh.ts'
import type { Language } from './translate.ts'

export type LegalDoc = 'terms' | 'privacy'

export const legalTexts: Record<Language, Record<LegalDoc, string>> = {
  zh: { terms: termsZh, privacy: privacyZh },
  en: { terms: termsEn, privacy: privacyEn },
}

export function isLegalDoc (value: unknown): value is LegalDoc {
  return value === 'terms' || value === 'privacy'
}
