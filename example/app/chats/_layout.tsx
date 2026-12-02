import { Stack } from 'expo-router'
import { chatPushAnimation } from '@/features/im/navigation/chat-transition'
import ProductShell from '@/features/im/navigation/ProductShell'

// The chat list's screens draw their own header, so the stack shows none.
// iOS 26 defaults to full-screen back swipes, which steal inline media scrubbing.
// Keep edge-back navigation while reserving interior drags for chat controls.
export default function ChatsLayout () {
  return (
    <ProductShell>
      <Stack screenOptions={{ headerShown: false, animation: chatPushAnimation }} activityEnabled>
        <Stack.Screen name='[id]' options={{ fullScreenGestureEnabled: false }} />
        <Stack.Screen
          name='call'
          options={{ presentation: 'transparentModal', animation: 'none', contentStyle: { backgroundColor: 'transparent' } }}
        />
      </Stack>
    </ProductShell>
  )
}
