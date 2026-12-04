import type { MessageKey } from '../i18n'

const platformNames: Record<number, MessageKey> = {
  1: 'devices.ios',
  2: 'devices.android',
  3: 'devices.windows',
  4: 'devices.mac',
  5: 'devices.web',
  6: 'devices.miniWeb',
  7: 'devices.linux',
  8: 'devices.androidPad',
  9: 'devices.ipad',
  11: 'devices.harmony',
}

/** The name of an OpenIM platform ID as people say it: iPhone, Android 手机, 网页版… */
export function platformNameKey (platformID: number): MessageKey {
  return platformNames[platformID] ?? 'devices.other'
}
