import assert from 'node:assert/strict'
import test from 'node:test'
import { legalTexts } from '../i18n/legal.ts'
import { legalSpans, parseLegal } from './legal-markdown.ts'

test('bold runs, headings, items and tables come apart', () => {
  assert.deepEqual(legalSpans('a**b**c'), [{ text: 'a', bold: false }, { text: 'b', bold: true }, { text: 'c', bold: false }])
  const blocks = parseLegal('### 一、T\n\n1. one\n- two\n\n| h1 | h2 |\n| a | **b** |\n\ntext')
  assert.deepEqual(blocks.map(block => block.kind), ['heading', 'item', 'item', 'table', 'paragraph'])
  assert.equal(blocks[1].marker, '1.')
  assert.equal(blocks[2].marker, '•')
  assert.deepEqual(blocks[3].rows, [[[{ text: 'a', bold: false }], [{ text: 'b', bold: true }]]])
})

test('the agreements have no placeholder or stray bold left', () => {
  for (const [doc, text] of Object.entries(legalTexts)) {
    assert.ok(!/【/.test(text), doc)
    for (const line of text.split('\n'))
      assert.equal(line.split('**').length % 2, 1, `${doc}: ${line}`)
    for (const block of parseLegal(text).filter(block => block.kind === 'table'))
      for (const row of block.rows)
        assert.equal(row.length, block.header.length, doc)
  }
})
