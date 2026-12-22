/*
===========================================================================

public_name_test.go - no port-only announcement names a suited player

A player in a job suit is shown by the job alias, or as "a player"
without one, in the unique damage ranking and to the Treasure Rush,
which announces who destroyed a golden chest to the whole server.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
)

// publicNameCases are the ways a player is shown: suited with an alias,
// suited without one, and out of the suit with an alias set.
var publicNameCases = []struct {
	name, alias, shown string
	suited             bool
}{
	{name: "alias", alias: "leChiffre", shown: "leChiffre", suited: true},
	{name: "no alias", shown: "a player", suited: true},
	{name: "no suit", alias: "leChiffre", shown: "Gambler"},
}

/*
================
publicNameWear

Names the character Gambler, sets the alias and wears a trader suit when
the case is suited.
================
*/
func publicNameWear(c *enterworld.Character, alias string, suited bool) {
	c.Name, c.Job.Alias = "Gambler", alias
	if !suited {
		return
	}
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: enterworld.JobSuitSlot,
		RefObjID: 9101, Codename: "ITEM_CH_M_TRADE_TRADER_04", TypeFlags: wire.PackTypeFlags(3, 1, 7, 1), StackCount: 1})
}

/*
================
TestDamageRankingHidesASuitedPlayersName
================
*/
func TestDamageRankingHidesASuitedPlayersName(t *testing.T) {
	for _, test := range publicNameCases {
		t.Run(test.name, func(t *testing.T) {
			rt := &Runtime{UniqueDamageRank: true}
			impact, roster, characters := uniqueKillImpact(3, 1)
			publicNameWear(characters[0], test.alias, test.suited)
			frames, _ := rt.uniqueDamageRankFrames(characters[0], roster, impact, nil)
			want := string(wire.EncodeUniqueDamageRank(wire.UniqueDamageRank{RefObjID: 1954, Total: 10,
				Rows: []wire.UniqueDamageRow{{Name: test.shown, Damage: 10}}, SelfRank: 1, SelfDamage: 10}))
			if len(frames) != 1 || string(frames[0].Payload) != want {
				t.Fatalf("frames %+v, want one naming %q", frames, test.shown)
			}
		})
	}
}

/*
================
TestTreasureChestHidesASuitedWinnersName
================
*/
func TestTreasureChestHidesASuitedWinnersName(t *testing.T) {
	for _, test := range publicNameCases {
		t.Run(test.name, func(t *testing.T) {
			rt, _, winner, target := newCombatTestRuntime(t, 100)
			publicNameWear(winner, test.alias, test.suited)
			told := ""
			rt.TreasureChestDestroyed = func(kill TreasureChestKill) TreasureChestReward {
				told = kill.Winner
				return TreasureChestReward{}
			}
			impact, _, _ := uniqueKillImpact(3, 1)
			impact.Instance.Gid = target.Gid
			rt.settleTreasureChest(testDivision, winner, impact, monster.Pose{}, rt.Now().UnixMilli())
			if told != test.shown {
				t.Fatalf("the event was told %q, want %q", told, test.shown)
			}
		})
	}
}
