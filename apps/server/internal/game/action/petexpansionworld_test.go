/*
===========================================================================

petexpansionworld_test.go - which worlds admit the attack-pet expansion

The expansion runs in the open world and the Forgotten World's temple band
worlds and in Muhan wave defence; unrelated instances still refuse it.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/temple"
)

/*
================
TestPetExpansionWorld
================
*/
func TestPetExpansionWorld(t *testing.T) {
	for _, id := range []instance.DefinitionID{30, 31} {
		packed := uint32(instance.Pack(id, 1))
		c := &enterworld.Character{World: &domain.CharacterWorld{PackedInstance: &packed}}
		if petExpansionWorld(c) {
			t.Fatal("ordinary battle zone admitted training")
		}
		c.SookArenaActive = true
		if !petExpansionWorld(c) || !petExpansionWorld(c.SnapshotCompanion()) {
			t.Fatal("solo pet training refused")
		}
	}
	if err := instance.RegisterPortOnly(instance.TempleDefinitions()); err != nil {
		t.Fatal(err)
	}
	if err := instance.RegisterPortOnly(instance.MuhanDefinitions()); err != nil {
		t.Fatal(err)
	}
	muhan := uint32(instance.Pack(instance.DefinitionID(instance.MuhanDefinitions()[0].ID), 1))
	worlds := temple.Worlds()
	if len(worlds) == 0 {
		t.Fatal("no temple worlds")
	}
	ctf := uint32(instance.Pack(flagWarWorldDefinition, 1))
	other := uint32(instance.Pack(instance.DefinitionID(0x7FFE), 1))
	for _, tc := range []struct {
		name   string
		packed *uint32
		want   bool
	}{
		{"open world", nil, true},
		{"temple band layer", packedFor(worlds[0], 3), true},
		{"last temple band layer", packedFor(worlds[len(worlds)-1], 1), true},
		{"Muhan", &muhan, true},
		{"Capture the Flag", &ctf, false},
		{"unknown instance", &other, false},
	} {
		c := &enterworld.Character{}
		if tc.packed != nil {
			c.World = &domain.CharacterWorld{PackedInstance: tc.packed}
		}
		if got := petExpansionWorld(c); got != tc.want {
			t.Errorf("%s: petExpansionWorld = %v, want %v", tc.name, got, tc.want)
		}
	}
}

/*
================
packedFor
================
*/
func packedFor(world temple.World, layer uint16) *uint32 {
	packed := uint32(instance.Pack(instance.DefinitionID(world.ID), layer))
	return &packed
}

/*
================
TestGrowthPetsSummonInEventBattle
================
*/
func TestGrowthPetsSummonInEventBattle(t *testing.T) {
	if err := instance.RegisterPortOnly(instance.TempleDefinitions()); err != nil {
		t.Fatal(err)
	}
	ctf := uint32(instance.Pack(flagWarWorldDefinition, 1))
	for _, tc := range []struct {
		name          string
		world         *uint32
		job           uint8
		wantExpansion bool
		disableJob    bool
	}{
		{name: "Forgotten World", world: packedFor(temple.Worlds()[0], 1), wantExpansion: true},
		{name: "Capture the Flag", world: &ctf},
		{name: "job expansion off", job: domain.JobTrader, disableJob: true},
		{name: "suited CTF", job: domain.JobHunter, world: &ctf},
		{name: "trader", job: domain.JobTrader, wantExpansion: true},
		{name: "hunter", job: domain.JobHunter, wantExpansion: true},
		{name: "thief", job: domain.JobThief, wantExpansion: true},
		{name: "suited in Forgotten World", job: domain.JobHunter, world: packedFor(temple.Worlds()[0], 1)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, refs := persistentSummonFixture()
			c.World = &domain.CharacterWorld{PackedInstance: tc.world}
			if tc.job != 0 {
				suit := &enterworld.ItemRef{TypeIDs: [4]int64{3, 1, 7, int64(tc.job)}}
				c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
					Slot: enterworld.JobSuitSlot, TypeFlags: suit.TypeFlags(),
				})
			}
			if got := enterworld.DressedJob(c); got != tc.job {
				t.Fatalf("fixture equipped job %d, want %d", got, tc.job)
			}
			rt, clock := newTestRuntime(c, refs)
			rt.BindPetSession(testDivision, c, 101)
			c.BattleUntilMs = clock.NowMs() + battleStateMs
			attack := refs.staticItemSource["SUMMON_ATTACK"]
			use := wire.NewWriter(3).U8(23).U16(attack.TypeFlags()).Payload()
			assertItemUseRefusedUnchanged(t, rt, c, use, cosSummonInBattle)
			rt.AttackPetExpansion = true
			rt.JobPetExpansion = !tc.disableJob
			useSummonerFixture(t, rt, c, 23, attack)
			row, _ := inventoryRowAt(c, 23)
			pet := row.Summon
			if pet == nil || rt.petExpansionAllowed(c, pet) != tc.wantExpansion {
				t.Fatal("summon changed the expansion world verdict")
			}
			cancel := rt.HandleCosCancel(testDivision, c, wire.NewWriter(4).U32(pet.GID).Payload())
			if len(cancel.Frames) == 0 || cancel.Frames[0].Payload[0] != 1 {
				t.Fatalf("growth pet dismissal in the event was refused: %+v", cancel)
			}
			pickup := refs.staticItemSource["SUMMON_PICKUP"]
			assertItemUseRefusedUnchanged(t, rt, c, wire.NewWriter(3).U8(24).U16(pickup.TypeFlags()).Payload(), cosSummonInBattle)
		})
	}
}
