import React from 'react'
import { render } from '@testing-library/react-native'
import * as Reanimated from 'react-native-reanimated'

import { BubbleGradientContext, GradientBubbleBackground } from '../components/BubbleBackground'

// Reanimated's Jest mock gives a mutable no `get`, which the bubble reads where it first shows.
const mutable = <T, >(value: T) => Object.assign(Reanimated.makeMutable(value), { get: () => value })

it.each([undefined, 'left', 'right'] as const)('registers tail color work only for a visible tail (%s)', async tailSide => {
  const derived = jest.spyOn(Reanimated, 'useDerivedValue')
  const store = {
    scrolledY: mutable(0),
    listHeight: mutable(800),
    cellLayout: () => mutable({ y: 0, height: 60 }),
    isInverted: false,
    slider: { add: () => 1, remove: () => {} },
  }
  await render(
    <BubbleGradientContext.Provider value={store}>
      <GradientBubbleBackground stops={['#6E6BF2', '#0087F2']} mode='window' messageId='qa' bottomGap={0} cornerStyle={{}} tailSide={tailSide} />
    </BubbleGradientContext.Provider>
  )
  expect(derived).toHaveBeenCalledTimes(tailSide ? 1 : 0)
  derived.mockRestore()
})
