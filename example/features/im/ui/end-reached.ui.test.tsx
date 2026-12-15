import React, { useState } from 'react'
import { ScrollView, Text } from 'react-native'
import { expect, it, jest } from '@jest/globals'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { LoadMore } from '../shared/shared'
import { EndReachedProvider, useEndReached } from './end-reached'

jest.mock('expo-router', () => ({ useRouter: () => ({}) }))
jest.mock('../ui/primitives', () => ({ ProductHeader: () => null }))
jest.mock('../ui/ProductModal', () => ({ ProductModal: () => null }))
jest.mock('../i18n', () => ({ useT: () => (key: string) => key }))
jest.mock('../ui/theme', () => ({
  useProductColors: () => ({ attachment: '#36f' }),
  useProductTheme: () => ({}),
}))

/** A list read 30 rows at a time, in a scroll view that reads on by itself. */
function List ({ read, fail = false }: { read: () => void, fail?: boolean }) {
  const [rows, setRows] = useState(1)
  const [busy, setBusy] = useState(false)
  const endReached = useEndReached()
  return (
    <ScrollView testID='list' {...endReached.scrollProps}>
      <EndReachedProvider value={endReached.context}>
        <Text>{`rows ${rows}`}</Text>
        {rows < 3 && (
          <LoadMore
            title='加载更多'
            disabled={busy}
            onPress={() => {
              read()
              setBusy(true)
              setTimeout(() => {
                if (!fail)
                  setRows(value => value + 1)
                setBusy(false)
              }, 0)
            }}
          />
        )}
      </EndReachedProvider>
    </ScrollView>
  )
}

const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } })
const scroll = (y: number) => ({ nativeEvent: { contentOffset: { x: 0, y } } })

it('reads on while the list does not fill the screen, with a spinner and nothing to press', async () => {
  jest.useFakeTimers()
  const read = jest.fn()
  await render(<List read={read} />)
  // A spinner, not a button.
  expect(screen.getByLabelText('加载更多')).toBeTruthy()
  expect(screen.queryByText('加载更多')).toBeNull()
  const list = screen.getByTestId('list')
  await fireEvent(list, 'layout', layout(800))
  await fireEvent(list, 'contentSizeChange', 300, 200)
  expect(read).toHaveBeenCalledTimes(1)
  await act(async () => jest.runAllTimers())
  // The rows came and the list still does not fill the screen: it reads again.
  await fireEvent(list, 'contentSizeChange', 300, 260)
  await act(async () => jest.runAllTimers())
  expect(read).toHaveBeenCalledTimes(2)
  expect(screen.getByText('rows 3')).toBeTruthy()
  expect(screen.queryByLabelText('加载更多')).toBeNull()
  jest.useRealTimers()
})

it('reads on only near the end of a long list', async () => {
  jest.useFakeTimers()
  const read = jest.fn()
  await render(<List read={read} />)
  const list = screen.getByTestId('list')
  await fireEvent(list, 'layout', layout(800))
  await fireEvent(list, 'contentSizeChange', 300, 3000)
  await fireEvent(list, 'scroll', scroll(1000))
  expect(read).not.toHaveBeenCalled()
  await fireEvent(list, 'scroll', scroll(1700))
  expect(read).toHaveBeenCalledTimes(1)
  jest.useRealTimers()
})

it('does not read again by itself after a read that brought nothing (it failed)', async () => {
  jest.useFakeTimers()
  const read = jest.fn()
  await render(<List read={read} fail />)
  const list = screen.getByTestId('list')
  await fireEvent(list, 'layout', layout(800))
  await fireEvent(list, 'contentSizeChange', 300, 200)
  await act(async () => jest.runAllTimers())
  expect(read).toHaveBeenCalledTimes(1)
  // The user scrolling tries again.
  await fireEvent(list, 'scroll', scroll(0))
  expect(read).toHaveBeenCalledTimes(2)
  jest.useRealTimers()
})
