import AsyncStorage from '@react-native-async-storage/async-storage'
import type { HeldMessage, MessageOutbox } from '../../application/messaging'
import { requireUnprotectedMessage } from '../../e2ee/protected-message.ts'

const prefix = 'im-message-outbox:v1:'
const scopeKey = (scope: string) => `${prefix}${encodeURIComponent(scope)}:`

export const messageOutbox: MessageOutbox = {
  async load (scope) {
    const keys = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(scopeKey(scope)))
    const records = await AsyncStorage.getMany(keys)
    return Object.values(records).flatMap(value => value === null ? [] : [JSON.parse(value) as HeldMessage])
  },
  async save (scope, held) {
    requireUnprotectedMessage(held.message)
    await AsyncStorage.setItem(`${scopeKey(scope)}${held.message.clientMsgID}`, JSON.stringify(held))
  },
  async remove (scope, clientMsgID) {
    await AsyncStorage.removeItem(`${scopeKey(scope)}${clientMsgID}`)
  },
}
