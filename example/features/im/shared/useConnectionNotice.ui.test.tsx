import React from 'react'
import { AccessibilityInfo, Text } from 'react-native'
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals'
import { act, render, screen } from '@testing-library/react-native'
import type { ConnectionStatus } from '../application/connection-status'
import { useConnectionNotice } from './useConnectionNotice'

jest.mock('../ui/preferences', () => ({ useLanguageChoice: () => 'zh' }))

function Header ({ status, front = true }: { status?: ConnectionStatus, front?: boolean }) {
  return <Text testID='title'>{useConnectionNotice(status, front) ?? '消息'}</Text>
}
const title = () => screen.getByTestId('title').props.children
const wait = (ms: number) => act(async () => {
  jest.advanceTimersByTime(ms)
})

beforeEach(() => {
  jest.useFakeTimers()
})
afterEach(() => {
  jest.useRealTimers()
})

it('says nothing of a start that connects and syncs in a moment', async () => {
  const view = await render(<Header status='connecting' />)
  await wait(1000)
  await view.rerender(<Header status='fetching' />)
  await wait(500)
  await view.rerender(<Header status='syncing' />)
  await wait(500)
  await view.rerender(<Header status='connected' />)
  await wait(5000)
  expect(title()).toBe('消息')
})

it('says a slow connection, and keeps saying it through the steps until connected', async () => {
  const view = await render(<Header status='connecting' />)
  await wait(1400)
  expect(title()).toBe('消息')
  await wait(200)
  expect(title()).toBe('连接中')
  // Fetching alone waits longer, but the connection has already been said to be on its way.
  await view.rerender(<Header status='fetching' />)
  expect(title()).toBe('收取中…')
  await view.rerender(<Header status='connected' />)
  expect(title()).toBe('消息')
  // A later reconnect waits afresh.
  await view.rerender(<Header status='connecting' />)
  await wait(1000)
  expect(title()).toBe('消息')
})

it('says a slow sync after the connection, counted from when the wait began', async () => {
  const view = await render(<Header status='connecting' />)
  await wait(1000)
  await view.rerender(<Header status='fetching' />)
  await wait(1900)
  expect(title()).toBe('消息')
  await wait(200)
  expect(title()).toBe('收取中…')
})

it('times the catch-up right after connecting as part of the same reconnect', async () => {
  const view = await render(<Header status='connected' />)
  await view.rerender(<Header status='connecting' />)
  await wait(1000)
  await view.rerender(<Header status='connected' />)
  await wait(300)
  await view.rerender(<Header status='syncing' />)
  await wait(1600)
  expect(title()).toBe('消息')
  // 3 s since the reconnect began, not since the sync did.
  await wait(200)
  expect(title()).toBe('同步中')
  await view.rerender(<Header status='connected' />)
  expect(title()).toBe('消息')
  // A sync long after waits afresh.
  await wait(2000)
  await view.rerender(<Header status='syncing' />)
  await wait(2000)
  expect(title()).toBe('消息')
})

it('says a lost connection at once', async () => {
  const view = await render(<Header status='connected' />)
  await view.rerender(<Header status='offline' />)
  expect(title()).toBe('未连接')
})

it('does not flash 未连接 for a first attempt that fails while starting and is retried at once', async () => {
  const view = await render(<Header status='connecting' />)
  await wait(400)
  await view.rerender(<Header status='offline' />)
  expect(title()).toBe('消息')
  await wait(900)
  await view.rerender(<Header status='connecting' />)
  await view.rerender(<Header status='fetching' />)
  await view.rerender(<Header status='connected' />)
  await wait(5000)
  expect(title()).toBe('消息')
})

it('says a failure while starting once it has lasted, counted from when the wait began', async () => {
  const view = await render(<Header status='connecting' />)
  await wait(400)
  await view.rerender(<Header status='offline' />)
  await wait(2500)
  expect(title()).toBe('消息')
  await wait(200)
  expect(title()).toBe('未连接')
})

it('says a failure at once after the slow connection was already said', async () => {
  const view = await render(<Header status='connecting' />)
  await wait(1600)
  expect(title()).toBe('连接中')
  await view.rerender(<Header status='offline' />)
  expect(title()).toBe('未连接')
})

it('says it to a screen reader once, from the page in front only', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {})
  try {
    // The chat list under an open chat: the chat says it.
    const view = await render(<Header status='offline' front={false} />)
    expect(announce).not.toHaveBeenCalled()
    // Back in front, it is not said again.
    await view.rerender(<Header status='offline' />)
    expect(announce).not.toHaveBeenCalled()
    await view.rerender(<Header status='connected' />)
    await view.rerender(<Header status='offline' />)
    expect(announce.mock.calls).toEqual([['未连接']])
  } finally {
    announce.mockRestore()
  }
})
