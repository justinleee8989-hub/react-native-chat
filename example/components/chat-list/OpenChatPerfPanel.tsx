import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import { cycleAnimation, cycleMountMode, ENABLED, useOpenChatConfig } from './openChatPerf'

/**
 * Temporary: two buttons over the chat list that switch, at runtime, when an opened chat mounts
 * `<Chat>` and which push animation it uses - so one release build can compare them
 * (see example/perf/OPEN_CHAT_PERF.md). Hidden when openChatPerf's ENABLED is false.
 */
export function OpenChatPerfPanel () {
  const { mountMode, animation } = useOpenChatConfig()

  if (!ENABLED)
    return null

  return (
    <View style={styles.panel} pointerEvents='box-none'>
      <Pressable onPress={cycleMountMode} style={styles.button} accessibilityRole='button'>
        <Text style={styles.text}>mount: {mountMode}</Text>
      </Pressable>
      <Pressable onPress={cycleAnimation} style={styles.button} accessibilityRole='button'>
        <Text style={styles.text}>anim: {animation}</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    left: 12,
    bottom: 16,
    gap: 6,
  },
  button: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
  },
  text: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
})
