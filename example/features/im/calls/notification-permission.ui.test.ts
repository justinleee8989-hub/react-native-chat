import { PermissionsAndroid, Platform } from 'react-native'
import { expect, it, jest } from '@jest/globals'
import { renderHook } from '@testing-library/react-native'
import { useNotificationPermission } from './notification-permission'

jest.mock('../../../modules/call-keep-alive', () => ({ __esModule: true, default: { start: jest.fn(), stop: jest.fn() } }))

it('asks for notifications once signed in, once a run, on Android 13 and later', async () => {
  const os = Platform.OS
  const version = Platform.Version
  Platform.OS = 'android'
  Object.defineProperty(Platform, 'Version', { value: 34, configurable: true })
  const check = jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false)
  const request = jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED)
  try {
    const { rerender, unmount } = await renderHook((signedIn: boolean) => useNotificationPermission(signedIn), { initialProps: false })
    expect(check).not.toHaveBeenCalled()
    await rerender(true)
    await Promise.resolve()
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)
    // Signed out and in again in the same run: not asked again.
    await rerender(false)
    await rerender(true)
    expect(request).toHaveBeenCalledTimes(1)
    await unmount()
  } finally {
    Platform.OS = os
    Object.defineProperty(Platform, 'Version', { value: version, configurable: true })
    check.mockRestore()
    request.mockRestore()
  }
})
