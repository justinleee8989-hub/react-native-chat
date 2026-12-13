/**
 * @所有人: OpenIM's own marker for "everyone in the group" (its `AtAllTag`), carried inside the
 * encrypted mention like any member, so every member's client can tell it apart.
 */
export const MENTION_ALL_ID = 'AtAllTag'

/** @所有人 as a member to pick and to name in the text, under `name` (`mention.all`). */
export const mentionAllMember = (name: string) => ({ userID: MENTION_ALL_ID, nickname: name })
