import { expect, it } from '@jest/globals'
import type { IMMessage } from '../domain/types'
import { createRuntime } from './runtime'

const config = { api: 'http://api', ws: 'ws://ws', chat: 'http://chat' }
const target: IMMessage = { clientMsgID: 'target', sendID: 'alice', recvID: 'bob', sendTime: 1, seq: 1, contentType: 101, status: 2, encryptedText: true, textElem: { content: 'old' } }
const edit: IMMessage = { clientMsgID: 'edit', sendID: 'alice', recvID: 'bob', sendTime: 5, seq: 2, contentType: 101, status: 2, encryptedText: true,
  textElem: { content: 'new' }, encryptedControl: { target: 'target', type: 'edit', text: 'new', at: 5 } }

it('applies a control that arrived before its target, and again when the target is read anew', () => {
  const runtime = createRuntime(config)
  runtime.update({ session: { userID: 'bob', imToken: 't', chatToken: 'c' } as never })
  runtime.addMessages('si_alice_bob', [edit])
  expect(runtime.state.messages.si_alice_bob ?? []).toHaveLength(0)
  runtime.addMessages('si_alice_bob', [target])
  expect(runtime.state.messages.si_alice_bob).toEqual([expect.objectContaining({ clientMsgID: 'target', textElem: { content: 'new' }, projection: { editedAt: 5, revision: 5 } })])
  runtime.addMessages('si_alice_bob', [{ ...target }])
  expect(runtime.state.messages.si_alice_bob?.[0].textElem?.content).toBe('new')
})

it('ignores a control sent by someone other than the target\'s author', () => {
  const runtime = createRuntime(config)
  runtime.update({ session: { userID: 'bob', imToken: 't', chatToken: 'c' } as never })
  runtime.addMessages('si_alice_bob', [target, { ...edit, sendID: 'bob' }])
  expect(runtime.state.messages.si_alice_bob?.[0].textElem?.content).toBe('old')
})
