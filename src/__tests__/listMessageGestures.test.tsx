import { MessageGestureTargets } from '../gestures/listMessageGestures'

const reply = () => ({ onReply: jest.fn(), isEnabled: true })

describe('MessageGestureTargets', () => {
  it('keeps each kind a row registers, and forgets the row once it has none', () => {
    const targets = new MessageGestureTargets()
    const swipe = reply()
    const press = { measure: jest.fn(), open: jest.fn() }
    const dropSwipe = targets.set('a', 'swipe', swipe)
    const dropPress = targets.set('a', 'press', press)
    expect(targets.get('a')).toEqual({ swipe, press })

    dropSwipe()
    expect(targets.get('a')).toEqual({ press })
    dropPress()
    expect(targets.get('a')).toBeUndefined()
  })

  it('leaves a newer registration alone when an older one is dropped', () => {
    const targets = new MessageGestureTargets()
    const older = reply()
    const newer = reply()
    const dropOlder = targets.set('a', 'swipe', older)
    targets.set('a', 'swipe', newer)
    dropOlder()
    expect(targets.get('a')?.swipe).toBe(newer)
  })

  it('lists the rows that registered a view of the kind asked for', () => {
    const targets = new MessageGestureTargets()
    const row = { current: null } as never
    const surface = { current: null } as never
    targets.set('a', 'row', row)
    targets.set('b', 'surface', surface)
    targets.set('c', 'swipe', reply())
    expect(targets.views('row')).toEqual({ keys: ['a'], views: [row] })
    expect(targets.views('surface')).toEqual({ keys: ['b'], views: [surface] })
  })

  it('wakes only the rows whose swiped state changes, and only then', () => {
    const targets = new MessageGestureTargets()
    const a = jest.fn()
    const b = jest.fn()
    const c = jest.fn()
    targets.swiped.subscribeKey('a', a)
    targets.swiped.subscribeKey('b', b)
    targets.swiped.subscribeKey('c', c)
    targets.setActiveSwipe('a')
    targets.setActiveSwipe('a')
    expect(a).toHaveBeenCalledTimes(1)
    expect(targets.getActiveSwipe()).toBe('a')
    expect(targets.swiped.get('a')).toBe(true)
    targets.setActiveSwipe('b')
    expect(a).toHaveBeenCalledTimes(2)
    expect(b).toHaveBeenCalledTimes(1)
    targets.setActiveSwipe(null)
    expect(b).toHaveBeenCalledTimes(2)
    expect(c).not.toHaveBeenCalled()
    expect(targets.swiped.keys()).toEqual([])
  })

  it('answers only the latest row lookup, once', () => {
    const targets = new MessageGestureTargets()
    const first = jest.fn()
    const second = jest.fn()
    const firstId = targets.startLookup(first)
    const secondId = targets.startLookup(second)
    targets.answerLookup(firstId, 'a')
    targets.answerLookup(secondId, 'b')
    targets.answerLookup(secondId, 'c')
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledWith('b')
  })
})
