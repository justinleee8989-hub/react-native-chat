import { expect, it, jest } from '@jest/globals'
import { act, renderHook } from '@testing-library/react-native'
import { type ConnectionStatus, provideConnectionStatus } from '../application/connection-status'
import { ProductError } from './product-error'
import { useTask } from './useTask'

jest.mock('../ui/preferences', () => ({ useLanguageChoice: () => 'zh' }))

it('says a failure while the server cannot be reached as the want of it, and the app\'s own as it is', async () => {
  let status: ConnectionStatus = 'offline'
  provideConnectionStatus({ subscribe: () => () => {}, status: () => status })
  try {
    const { result } = await renderHook(() => useTask())
    await act(async () => result.current.run(async () => {
      throw { errCode: 10000, errMsg: 'sdk internal' }
    }))
    expect(result.current.error).toBe('网络异常，无法连接服务器')
    await act(async () => result.current.run(async () => {
      throw new ProductError('manage.enterName')
    }))
    expect(result.current.error).toBe('请输入群名称')
    status = 'connected'
    await act(async () => result.current.run(async () => {
      throw { errCode: 10000, errMsg: 'sdk internal' }
    }))
    expect(result.current.error).toBe('操作失败，请稍后重试')
  } finally {
    provideConnectionStatus({ subscribe: () => () => {}, status: () => 'signedOut' })
  }
})
