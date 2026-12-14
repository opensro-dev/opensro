/*
===========================================================================

treasure_chests_test.go - the boot's Treasure Rush chest references

Off, or with no Treasure Rush in the file, the template is the native
one. On, the three chests are built, and their published rows wear the
model row's model at their size, their ground ring, and no minimap dot;
the model row itself is published as it always was.

===========================================================================
*/
package enterworld

import (
	"encoding/json"
	"fmt"
	"testing"

	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/treasurerush"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
treasureBootFile
================
*/
func treasureBootFile(t *testing.T) string {
	t.Helper()
	chest := func(perWave int, scale float64) treasurerush.ChestParams {
		return treasurerush.ChestParams{PerWave: perWave, HP: 5, Draws: 1, Model: "MOB_CH_MANGNYANG", ModelScale: scale,
			Ring: &treasurerush.RingParams{Slot: 3, Tint: [3]float64{1, 0.6, 0.2}},
			Loot: []treasurerush.LootEntry{{Codename: "ITEM_ETC_HP_POTION_01", Quantity: 1, Weight: 1}}}
	}
	params, err := json.Marshal(treasurerush.Params{DurationMinutes: 30, Waves: 5, WaveIntervalMinutes: 5, ReservationSeconds: 60,
		Regions: []treasurerush.RegionParams{{Name: "Hotan", Field: "호탄필드"}},
		Spawn:   treasurerush.SpawnParams{MaxAttempts: 10, RetrySeconds: 5, RetryWindowSeconds: 30},
		Chests:  treasurerush.ChestsParams{Bronze: chest(14, 1), Silver: chest(5, 1.2), Golden: chest(1, 1.5)}})
	if err != nil {
		t.Fatal(err)
	}
	return fmt.Sprintf(`{"events": [{"id": "treasure-rush", "kind": %q, "name": "Treasure Rush", "params": %s}]}`, treasurerush.Kind, params)
}

/*
================
TestTreasureChestsFollowTheSwitch
================
*/
func TestTreasureChestsFollowTheSwitch(t *testing.T) {
	t.Setenv(servermission.EnvFile, enragedBootFileAt(t, treasureBootFile(t)))
	template := enragedBootTemplate()
	t.Setenv(servermission.EnvEnabled, "0")
	if off := appendTreasureChests(template); len(off.Refs) != len(template.Refs) || off.TreasureLooks != nil {
		t.Fatal("the switch off built chests")
	}
	t.Setenv(servermission.EnvEnabled, "1")
	built := appendTreasureChests(template)
	if len(built.Refs) != len(template.Refs)+3 {
		t.Fatalf("%d references, want the native ones and 3 chests", len(built.Refs))
	}
	registry := simulation.NewMonsterState(built)
	for _, rarity := range monster.TreasureRarities {
		ref := built.Refs[monster.TreasureChestRefID(rarity)]
		row := monsterRefObjRow(ref, registry)
		if row.ModelRefObjID != enragedBootOrdinary || row.GroundRing == nil || row.GroundRing.Slot != 3 || !row.MinimapHidden {
			t.Fatalf("%s row = %+v", rarity.Key(), row)
		}
		// The client refuses a bootstrap whose monster row lacks either.
		if row.NameStrID == "" || row.Name == "" {
			t.Fatalf("%s row has no name symbol or name: %+v", rarity.Key(), row)
		}
	}
	if golden := monsterRefObjRow(built.Refs[monster.TreasureChestRefID(monster.TreasureGolden)], registry); golden.ModelScale != 1.5 {
		t.Fatalf("golden chest scale = %v", golden.ModelScale)
	}
	native := monsterRefObjRow(built.Refs[enragedBootOrdinary], registry)
	if native.ModelRefObjID != 0 || native.GroundRing != nil || native.MinimapHidden {
		t.Fatalf("the model row changed: %+v", native)
	}
}
