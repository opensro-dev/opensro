/*
===========================================================================

battlearena_guide.go - the Battle Arena's camp, vehicle and grace rules

Port of the reference game server's Battle Arena world rules for #3910
(SRO_BATTLE_ARENA; the v1.150 client has no arena). Joymax's guide
("Game Rules", Common Rules) names a safety zone, no transportation and
an untouchable time-out; the reference server holds these rules, and
the port follows it where the guide says more:

  - No transportation: a riding horse or transport summon (a COS of
    type 1/2/3/1 or 1/2/3/2) used in a Battle Arena world is refused
    with the expendable handler's 0x1879, the code a summon in a
    dungeon also gets (wire.ErrCodeSummonInDungeon). The mount request
    has no arena test.
  - No attack-safe camp: the arena's attack check tests participation,
    body modes, the clear line and the teams only, and every arena
    region is a battlefield in _RefRegion, so a fighter standing at
    their gate can be attacked. The camp walls, one-way out, keep
    enemies from walking in; the clear-line test refuses an attack
    through them (0x3010).
  - No untouchable time-out: the verdict only writes the match result
    and reports it; nothing changes a fighter's body mode, and the
    sides stay enemies until the close takes everyone home.

The arrival's grace is the reference server's: a character admitted
into a Battle Arena world is untouchable for 6.0 s, the revival's value
(spawnprotection.go).

The Flag rule's "no ground flag from the safe zone" (0x87) is the
reference server's movement query from the flag to the taker coming
back clipped, not a zone (battlearena_flag.go).

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// errCodeArenaVehicleSummon is the low byte of the expendable handler's
// 0x1879 for a riding or transport summon in a Battle Arena world: the
// same code as a summon in a dungeon.
const errCodeArenaVehicleSummon = wire.ErrCodeSummonInDungeon

/*
================
startBattleArenaArrivalGrace

The game-ready half of an arrival in a Battle Arena world: the
reference server's arena world admits every player with body mode 2
for 6.0 s (the revival's grant and value), whichever way they came in:
the match's transfer, or a relog back into the match.
================
*/
func (rt *Runtime) startBattleArenaArrivalGrace(division string, c *enterworld.Character) {
	if !battleArenaWorld(c) {
		return
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	character := rt.findCharacter(division, c.Name)
	if character == nil || !battleArenaWorld(character) {
		return
	}
	var frames []wire.Frame
	rt.deps.UpdateDeferred(character, "battle-arena-arrival-untouchable", func() bool {
		if character.DeletePending || !enterworld.CharacterAlive(character) {
			return false
		}
		frames = rt.grantUntouchable(division, character, rt.Now().UnixMilli(), reviveUntouchableMs)
		return len(frames) > 0
	})
	rt.publishBodyStatus(division, character.Name, frames)
}

/*
================
battleArenaVehicleSummonRefused

Whether a riding or transport summon is refused: the reference server's
expendable handler refuses one in any Battle Arena world (0x1879,
errCodeArenaVehicleSummon), after the summoner's stealth and invisible
modes and before the thief and murderer checks.
================
*/
func battleArenaVehicleSummonRefused(c *enterworld.Character) bool {
	return battleArenaWorld(c)
}
