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
  for (const [language, docs] of Object.entries(legalTexts))
    for (const [doc, text] of Object.entries(docs)) {
      const name = `${language}/${doc}`
      assert.ok(!/【/.test(text), name)
      for (const line of text.split('\n'))
        assert.equal(line.split('**').length % 2, 1, `${name}: ${line}`)
      for (const block of parseLegal(text).filter(block => block.kind === 'table'))
        for (const row of block.rows)
          assert.equal(row.length, block.header.length, name)
    }
})

test('each translation has the same headings, items and table rows as the Chinese', () => {
  const shape = text => parseLegal(text).map(block =>
    block.kind === 'table' ? `table ${block.header.length}x${block.rows.length}` : block.kind === 'item' ? `item ${block.marker}` : block.kind)
  for (const [language, docs] of Object.entries(legalTexts))
    for (const doc of ['terms', 'privacy'])
      assert.deepEqual(shape(docs[doc]), shape(legalTexts.zh[doc]), `${language}/${doc}`)
})

test('no page offers a list of past versions', () => {
  for (const docs of Object.values(legalTexts))
    assert.ok(!/历史版本|past versions|previous versions/i.test(docs.privacy))
})
