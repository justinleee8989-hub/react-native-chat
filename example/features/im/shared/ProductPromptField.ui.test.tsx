import React from 'react'
import { StyleSheet } from 'react-native'
import { expect, it, jest } from '@jest/globals'
import { render, screen } from '@testing-library/react-native'
import { ProductPromptField } from './ProductPromptField'

jest.mock('../ui/theme', () => ({ useProductTheme: () => ({ text: '#111', text3: '#999', surface2: '#eee' }) }))

it('takes the caller style except the ones iOS carries over to the next input', async () => {
  await render(<ProductPromptField testID='code' style={{ height: 52, textAlign: 'center', letterSpacing: 8, fontVariant: ['tabular-nums'] }} />)
  const style = StyleSheet.flatten(screen.getByTestId('code').props.style)
  expect(style).toMatchObject({ height: 52, textAlign: 'center', backgroundColor: '#eee' })
  expect(style.letterSpacing).toBeUndefined()
  expect(style.fontVariant).toBeUndefined()
})
