import { useEffect, useRef, useState } from 'react'
import { directory } from '../../application/directory'
import type { Person } from '../../domain/directory'

const shownName = (person?: Person) => person?.remark || person?.nickname || ''

/**
 * What to call each person in a call, by user ID. The call's room names its people by user ID
 * only (the server's token), so a camera's label read 9255821889 instead of nox1 (2026-12-18).
 * In a group the member's name is asked for; one-to-one, `known` already has both.
 */
export function useParticipantNames (userIDs: string[], groupID: string | undefined, known: Record<string, string>) {
  const [found, setFound] = useState<Record<string, string>>({})
  // Asked once each: a name that comes back shortens `wanted`, and the others still on their way
  // are not asked again.
  const asked = useRef(new Set<string>())
  const wanted = userIDs.filter(id => id && !known[id] && found[id] === undefined).sort().join(',')
  useEffect(() => {
    const userName = (id: string) => directory.users(id).then(people => shownName(people[0]))
    for (const id of wanted ? wanted.split(',') : []) {
      if (asked.current.has(id))
        continue
      asked.current.add(id)
      const lookup = groupID
        ? directory.member(groupID, id).then(member => shownName(member) || userName(id))
        : userName(id)
      void lookup.catch(() => '').then(name => setFound(current => ({ ...current, [id]: name })))
    }
  }, [wanted, groupID])
  return (id: string) => known[id] || found[id] || id
}
