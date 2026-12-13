// expo-image's native module is not there under Jest: React Native's image stands in for it, taking
// only the props both have.
import React from 'react'
import { Image as NativeImage, type ImageProps } from 'react-native'

export function Image ({ source, style, onError, testID }: Pick<ImageProps, 'source' | 'style' | 'onError' | 'testID'>) {
  return <NativeImage source={source} style={style} onError={onError} testID={testID} />
}
