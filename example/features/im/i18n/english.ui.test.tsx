import React from 'react'
import { Text } from 'react-native'
import { expect, it, jest } from '@jest/globals'
import { render, screen } from '@testing-library/react-native'
import type { ConnectionStatus } from '../application/connection-status'
import { errorMessage } from '../shared/error-message'
import { ProductError } from '../shared/product-error'
import { useConnectionNotice } from '../shared/useConnectionNotice'
import { translatorFor } from './translate'

let mockChoice = 'en'
function Notice ({ status }: { status: ConnectionStatus }) {
  return <Text>{useConnectionNotice(status, false)}</Text>
}
jest.mock('../ui/preferences', () => ({ useLanguageChoice: () => mockChoice, useProductLayout: () => ({ desktop: false }), useProductScheme: () => 'light' }))

it('a screen picked to show English says its status in English, and follows a change back', async () => {
  const view = await render(<Notice status='offline' />)
  expect(screen.getByText('Not connected')).toBeTruthy()
  mockChoice = 'zh'
  await view.rerender(<Notice status='offline' />)
  expect(screen.getByText('未连接')).toBeTruthy()
})

it('failures are said in the language asked for, from their key or server code', () => {
  const en = translatorFor('en')
  expect(errorMessage(new ProductError('web.resourceFailed', { src: 'sdk.js' }), en)).toBe('Couldn\'t load sdk.js')
  expect(errorMessage({ errCode: 20203, errMsg: 'CallBusy' }, en)).toBe('They\'re on another call.')
  expect(errorMessage({ errCode: 99999, errMsg: 'internal detail /srv/x.go:1' }, en)).toBe('Something went wrong. Please try again.')
  // Two warnings from one connect are both said.
  expect(errorMessage([new ProductError('sync.attachmentRestoreFailed'), new ProductError('extras.unavailable')], en))
    .toBe(`${en('sync.attachmentRestoreFailed')} ${en('extras.unavailable')}`)
})
