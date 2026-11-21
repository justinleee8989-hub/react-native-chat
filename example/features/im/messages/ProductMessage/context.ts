import { createContext } from 'react'

// Row content width, shared from the measured list viewport or a standalone row.
export const MessageWidth = createContext<number | undefined>(undefined)

// A failed message's retry, drawn by the bubble next to itself (the row does not know where the
// bubble ends).
export const MessageRetry = createContext<(() => void) | undefined>(undefined)
