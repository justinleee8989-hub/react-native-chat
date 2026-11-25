/**
 * The profile and privacy settings the chat server keeps beside OpenIM's name and avatar:
 * bio, birthday, gender, and who may see the birthday, send a friend request, call, or add
 * the user to a group. The server enforces the privacy settings; the app only reflects them.
 */

/** Who a privacy setting lets in. */
export type Audience = 1 | 2 | 3
export const audiences = { everyone: 1, friends: 2, nobody: 3 } as const satisfies Record<string, Audience>

/** OpenIM's gender: 0 not said, 1 male, 2 female. */
export type Gender = 0 | 1 | 2

export const bioMaxLength = 70

export interface AccountProfile {
  userID: string
  email: string
  gender: Gender
  /** Unix milliseconds of the birthday (UTC midnight), 0 when not set. */
  birth: number
  bio: string
  birthVisibility: Audience
  allowAddFriend: boolean
  allowCall: Audience
  allowGroupInvite: Audience
  /** Who sees when the user was last online. */
  allowLastSeen: Audience
  /** The auto-delete time new conversations start with, in seconds; 0 is off. */
  autoDelete: AutoDelete
  /** Two-step verification (an extra password on a new device) is on. */
  twoStep: boolean
}

/** Auto-delete times a conversation may have, in seconds: off, 1 day, 1 week, 1 month. */
export const autoDeleteTimes = [0, 86400, 604800, 2592000] as const
export type AutoDelete = typeof autoDeleteTimes[number]
export function readAutoDelete (value: unknown): AutoDelete {
  return autoDeleteTimes.find(time => time === value) ?? 0
}

/** Another user's profile as far as they let the viewer see it. */
export interface PublicProfile {
  userID: string
  gender: Gender
  birth: number
  bio: string
  allowAddFriend: boolean
  allowCall: Audience
  allowGroupInvite: Audience
}

export type AccountProfilePatch = Partial<Pick<AccountProfile,
  'gender' | 'birth' | 'bio' | 'birthVisibility' | 'allowAddFriend' | 'allowCall' | 'allowGroupInvite' | 'allowLastSeen' | 'autoDelete'>>

function audience (value: unknown, fallback: Audience): Audience {
  return value === 1 || value === 2 || value === 3 ? value : fallback
}
function gender (value: unknown): Gender {
  return value === 1 || value === 2 ? value : 0
}
function birth (value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

/** The server's answer read defensively: an account from before a setting has its default. */
export function readAccountProfile (data: Record<string, unknown>): AccountProfile {
  return {
    userID: String(data.userID ?? ''),
    email: typeof data.email === 'string' ? data.email : '',
    gender: gender(data.gender),
    birth: birth(data.birth),
    bio: typeof data.bio === 'string' ? data.bio : '',
    birthVisibility: audience(data.birthVisibility, audiences.friends),
    // OpenIM's own setting: 1 takes requests; anything else (-1) does not.
    allowAddFriend: data.allowAddFriend === 1,
    allowCall: audience(data.allowCall, audiences.friends),
    allowGroupInvite: audience(data.allowGroupInvite, audiences.everyone),
    allowLastSeen: audience(data.allowLastSeen, audiences.friends),
    autoDelete: readAutoDelete(data.autoDelete),
    twoStep: data.twoStep === true,
  }
}

export function readPublicProfile (data: Record<string, unknown>): PublicProfile {
  return {
    userID: String(data.userID ?? ''),
    gender: gender(data.gender),
    birth: birth(data.birth),
    bio: typeof data.bio === 'string' ? data.bio : '',
    allowAddFriend: data.allowAddFriend === 1,
    allowCall: audience(data.allowCall, audiences.friends),
    allowGroupInvite: audience(data.allowGroupInvite, audiences.everyone),
  }
}

/**
 * The request body for the chat server's /user/update, only what changed. The fields are
 * protobuf wrappers there, which read a plain value (an unset field is left as it is).
 */
export function accountProfileUpdate (userID: string, patch: AccountProfilePatch) {
  const body: Record<string, unknown> = { userID }
  if (patch.bio !== undefined)
    body.bio = patch.bio.trim()
  if (patch.birth !== undefined)
    body.birth = patch.birth
  if (patch.gender !== undefined)
    body.gender = patch.gender
  if (patch.birthVisibility !== undefined)
    body.birthVisibility = patch.birthVisibility
  if (patch.allowAddFriend !== undefined)
    body.allowAddFriend = patch.allowAddFriend ? 1 : -1
  if (patch.allowCall !== undefined)
    body.allowCall = patch.allowCall
  if (patch.allowGroupInvite !== undefined)
    body.allowGroupInvite = patch.allowGroupInvite
  if (patch.allowLastSeen !== undefined)
    body.allowLastSeen = patch.allowLastSeen
  if (patch.autoDelete !== undefined)
    body.autoDelete = patch.autoDelete
  return body
}

/** Whether someone (a friend or not) is let in by an audience. */
export function admits (setting: Audience, isFriend: boolean) {
  return setting === audiences.everyone || (setting === audiences.friends && isFriend)
}
