/*
===========================================================================

npcstyria.go - the arena manager's stands and the Styria treasure boxes

Port-only, not native (#3648). The shipped v1.150 tables carry no
NPC_BATTLE_ARENA_MANAGER row and place nothing for it: the later client
authors the officer and six town stands (its npcpos rows). While
SRO_STYRIA_CLASH or SRO_BATTLE_ARENA is on, the roster stands the
manager's characterdata row at those stands; with both off, the roster
is exactly the shipped one. The row is resolved by codename
(npcarenakinds.go): the variant build stages it, or keeps the VSRO
import's own row, and a stand an authored npcpos row of the same
codename already occupies is not stood twice.

The manager is one officer for both programmes, as the later client
authors one (its talk names the Battle Arena and the job war alike).
With both switches on it still stands once per stand: its select
result carries the Battle Arena state word (action/battlearena.go),
which the later client's own arena window reads, and its talk keeps
the Styria Clash rows (action/styria.go). The two lanes never share a
menu row, so neither hides the other (PORT CHOICE, #3910). The
exchanger is npcbattlearena.go's.

===========================================================================
*/
package simulation

import (
	"math"

	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/styria"
)

// arenaManagerGIDBase starts the manager band inside the static NPC
// range: above the Magic Pop operators (240016) and below the
// teleport gates at 250000 + RefObjID.
const arenaManagerGIDBase uint32 = 240100

// arenaStandSharedRadius is how close an authored placement of the same
// codename stands to an officer stand for the authored NPC to serve it
// (PORT CHOICE: the VSRO import places the manager at one of the later
// client's six stands to within its authored precision).
const arenaStandSharedRadius = 5.0

// styriaBoxGIDBase starts the treasure-box band inside the static
// NPC range, above the Muhan arena NPCs (241000..241999).
const styriaBoxGIDBase uint32 = 242000

/*
================
StyriaArenaBoxes

The treasure boxes standing in the arena world (107) while the
Styria switch is on, as world NPCs: a viewer sees them only inside
a layer of that world. Their stands are the port's (styria.BoxSpots);
their row is the box kind kinds resolved by codename. Off, or with no
box resolved, there are none (the boot refuses that case first,
LoadArenaKinds). Which box is full and what an opening pays is the
match owner's (action/styria_match.go); these only stand.
================
*/
func StyriaArenaBoxes(kinds ArenaKinds) []WorldNpc {
	if !styria.Enabled() {
		return nil
	}
	ref, ok := kinds.ref(styria.BoxCodename)
	if !ok {
		return nil
	}
	boxes := make([]WorldNpc, 0, len(styria.BoxSpots))
	for index, spot := range styria.BoxSpots {
		spawn := Spawn{RegionID: spot.RegionID, X: spot.X, Y: spot.Y, Z: spot.Z}
		npc := newWorldNpc(ref, styriaBoxGIDBase+uint32(index), spawn, worldNpcLookups{})
		boxes = append(boxes, WorldNpc{World: instance.DefinitionID(styria.WorldID), Npc: npc})
	}
	return boxes
}

/*
================
StyriaBoxIndex

The box index a world-NPC identity names (its stand in
styria.BoxSpots), or -1 when the identity is no Styria box.
================
*/
func StyriaBoxIndex(gid uint32) int {
	if gid < styriaBoxGIDBase || gid >= styriaBoxGIDBase+uint32(len(styria.BoxSpots)) {
		return -1
	}
	return int(gid - styriaBoxGIDBase)
}

/*
================
standOccupied

Whether an authored roster row of the codename already stands at the
spawn: the same region, within arenaStandSharedRadius on the ground.
================
*/
func standOccupied(roster []NpcDef, codename string, spawn Spawn) bool {
	for _, npc := range roster {
		if npc.Codename != codename || npc.Spawn.RegionID != spawn.RegionID {
			continue
		}
		if math.Hypot(npc.Spawn.X-spawn.X, npc.Spawn.Z-spawn.Z) <= arenaStandSharedRadius {
			return true
		}
	}
	return false
}

/*
================
appendArenaManager

Appends the arena manager at each of its authored stands while the
Styria or the Battle Arena switch is on - once per stand with both
(see the file header), and not at a stand an authored row of the
manager already occupies. The stands ride the shared town grid, so
the poses land as the later client authored them. With no manager row
resolved nothing is appended (the boot refuses that case first).
================
*/
func appendArenaManager(roster []NpcDef, byCodename map[string]npcWorldRef, lookups worldNpcLookups) []NpcDef {
	if !styria.Enabled() && !battlearena.Enabled() {
		return roster
	}
	ref, ok := byCodename[styria.ManagerCodename]
	if !ok {
		return roster
	}
	// A tree row without its npcchat line (#4866) still speaks the manager's.
	if ref.base == "" {
		ref.base = styria.ManagerSpeech
	}
	authored := roster
	for index, placement := range styria.ManagerPlacements {
		spawn := Spawn{
			RegionID: placement.RegionID,
			X:        placement.X,
			Y:        placement.Y,
			Z:        placement.Z,
		}
		if standOccupied(authored, ref.codename, spawn) {
			continue
		}
		roster = append(roster, newWorldNpc(ref, arenaManagerGIDBase+uint32(index), spawn, lookups))
	}
	return roster
}
