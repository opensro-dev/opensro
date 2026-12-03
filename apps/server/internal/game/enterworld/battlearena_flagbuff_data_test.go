/*
===========================================================================

battlearena_flagbuff_data_test.go - a staged Battle Arena carries its
carrier buff's skill row

Port-only (#3910). The Flag rule resolves its carrier buff by codename
at set-up (action.battleArenaFlagBuffCodename); a game data that stages
the arena without that row leaves every take without a buff. The row is
the v1.696 client's skill 31201, staged by scripts/content/battle_arena_import.py
(FLAG_SKILLS) into the layer's skill shard on an id of the tree's own.

===========================================================================
*/
package enterworld

import (
	"testing"

	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// The carrier buff as the v1.696 client authors it: skill group 921, the
// buff handler, keyed for its effect by its basic code.
const (
	arenaFlagBuffCodename  = "SKILL_BATTLE_ARENA_FLAG_GET_01"
	arenaFlagBuffBasicCode = "SKILL_BATTLE_ARENA_FLAG_GET"
	arenaFlagBuffGroup     = 921
	arenaFlagBuffHandler   = 3
)

/*
================
TestStagedBattleArenaCarriesTheCarrierBuff

A game data whose characters hold the arena's dropped flag (the layer
is staged) holds the carrier buff too, parsed as the rule engages it:
a bbuf of sixty seconds, the carry limit.
================
*/
func TestStagedBattleArenaCarriesTheCarrierBuff(t *testing.T) {
	dir := gamedatatest.TextdataDir(t)
	if _, staged := simulation.LoadNpcLookRef(dir, battlearena.GroundFlagCodename); !staged {
		t.Skip("the game data stages no Battle Arena; rebuild the variant with SRO_BATTLE_ARENA on")
	}
	row, ok := NewTextdataSkills(dir).SkillByCodename(arenaFlagBuffCodename)
	if !ok {
		t.Fatalf("the staged Battle Arena has no %s row; the Flag rule's takes run without a buff", arenaFlagBuffCodename)
	}
	if row.Group != arenaFlagBuffGroup || row.ActionHandler != arenaFlagBuffHandler {
		t.Fatalf("group %d handler %d, want %d and %d", row.Group, row.ActionHandler, arenaFlagBuffGroup, arenaFlagBuffHandler)
	}
	if row.Replacement.BasicCode != arenaFlagBuffBasicCode {
		t.Fatalf("basic code %q, want %q", row.Replacement.BasicCode, arenaFlagBuffBasicCode)
	}
	if !row.BuffSecondary || !row.EffectDurationPresent || row.EffectDurationMs != uint32(battlearena.FlagCarryMs) {
		t.Fatalf("bbuf %v, duration %d (present %v), want a bbuf of %d ms",
			row.BuffSecondary, row.EffectDurationMs, row.EffectDurationPresent, battlearena.FlagCarryMs)
	}
}
