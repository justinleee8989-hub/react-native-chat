import type { Group, Person } from '../domain/directory'
import { rememberedByKey } from '../shared/remembered'

/**
 * What a group's pages (群资料, 聊天信息) showed last, by group ID, so either opens again at once
 * with the group and its members instead of drawing them in during the slide-in.
 */
export const rememberedGroups = rememberedByKey<{ group: Group, members: Person[], self?: Person }>()
