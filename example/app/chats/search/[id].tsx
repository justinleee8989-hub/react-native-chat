import React from 'react'
import { Href, Redirect, useLocalSearchParams } from 'expo-router'
import HistorySearchScreen from '@/features/im/messages/HistorySearchScreen'
import { messageSearchAvailable } from '@/features/im/messages/search-availability'

export default function SearchRoute () {
  const { id } = useLocalSearchParams<{ id: string }>()
  // A typed or restored URL must not reopen search where it is not offered.
  if (!messageSearchAvailable(id))
    return <Redirect href={`/chats/conversation/${encodeURIComponent(id)}` as Href} />
  return <HistorySearchScreen id={id} />
}
