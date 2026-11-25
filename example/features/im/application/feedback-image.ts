import { launchImageLibraryAsync } from 'expo-image-picker'
import { uploadAvatar } from '../infrastructure/openim/profile-avatar'

/** A screenshot for 意见反馈: picked from the library and uploaded like an avatar, uncropped. */
export async function chooseFeedbackImage (current: () => boolean) {
  const selection = await launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 })
  const asset = selection.canceled ? undefined : selection.assets[0]
  if (!asset || !current())
    return undefined
  const url = await uploadAvatar(asset, current)
  return { uri: asset.uri, url }
}
