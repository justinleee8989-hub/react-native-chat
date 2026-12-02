import React from 'react'
import { Redirect } from 'expo-router'

/** With group keys the chat history is read from the server and decrypted in place, so no
 * device keeps a separate local archive to browse. */
export default function EncryptionHistoryScreen () {
  return <Redirect href='/chats/encryption' />
}
