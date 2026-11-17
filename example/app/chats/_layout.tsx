import { Stack } from 'expo-router'

import { useOpenChatConfig } from '@/components/chat-list/openChatPerf'

// The chat list's screens draw their own header, so the stack shows none. The push animation is
// switchable from the chat list for now (see openChatPerf.ts).
export default function ChatsLayout () {
  const { animation } = useOpenChatConfig()
  return <Stack screenOptions={{ headerShown: false, animation }} activityEnabled />
}
