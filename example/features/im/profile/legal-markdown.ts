/** A run of text, bold or not. */
export type LegalSpan = { text: string, bold: boolean }

export type LegalBlock =
  | { kind: 'heading', spans: LegalSpan[] }
  | { kind: 'paragraph', spans: LegalSpan[] }
  | { kind: 'item', marker: string, spans: LegalSpan[] }
  | { kind: 'table', header: LegalSpan[][], rows: LegalSpan[][][] }

/** Splits **bold** runs out of a line. */
export function legalSpans (line: string): LegalSpan[] {
  return line.split('**').map((text, index) => ({ text, bold: index % 2 === 1 })).filter(span => span.text)
}

/** The small markdown of i18n/legal.ts: ### headings, "1. " and "- " items, | tables |, paragraphs. */
export function parseLegal (source: string): LegalBlock[] {
  const blocks: LegalBlock[] = []
  for (const line of source.split('\n').map(text => text.trim())) {
    if (!line)
      continue
    if (line.startsWith('### ')) {
      blocks.push({ kind: 'heading', spans: legalSpans(line.slice(4)) })
    } else if (line.startsWith('|')) {
      const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => legalSpans(cell.trim()))
      const last = blocks[blocks.length - 1]
      if (last?.kind === 'table')
        last.rows.push(cells)
      else
        blocks.push({ kind: 'table', header: cells, rows: [] })
    } else {
      const item = /^(\d+\.|-) (.*)$/.exec(line)
      blocks.push(item
        ? { kind: 'item', marker: item[1] === '-' ? '•' : item[1], spans: legalSpans(item[2]) }
        : { kind: 'paragraph', spans: legalSpans(line) })
    }
  }
  return blocks
}
