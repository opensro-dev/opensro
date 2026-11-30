/*
===========================================================================

npc_headings_arena.go - the arena officers' town facing

Port-only, not native (#3910, #3648). The arena manager and exchanger
stand at the later client's npcpos stands (npcstyria.go,
npcbattlearena.go), which carry no heading; battlearena.OfficerStands
is each stand's ISRO-R nest heading. Exact placement keys, like every
other heading table: an officer elsewhere is not matched.

===========================================================================
*/
package simulation

import "opensro.online/server/internal/game/world/battlearena"

var arenaOfficerNPCHeadings = arenaOfficerHeadings()

/*
================
arenaOfficerHeadings

The officer stands keyed as npcPlacementHeading joins them.
================
*/
func arenaOfficerHeadings() map[npcHeadingKey]uint16 {
	stands := battlearena.OfficerStands()
	headings := make(map[npcHeadingKey]uint16, len(stands))
	for _, stand := range stands {
		key := npcHeadingKey{stand.Codename, stand.RegionID,
			npcHeadingTenth(stand.X), npcHeadingTenth(stand.Y), npcHeadingTenth(stand.Z)}
		headings[key] = stand.Heading
	}
	return headings
}
