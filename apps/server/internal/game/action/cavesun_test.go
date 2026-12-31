/*
===========================================================================

cavesun_test.go - Natural spawns and the complete cave equipment pick

===========================================================================
*/
package action

import (
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
)

/*
================
caveSunSpawn

Uses a real nest shared with outdoor populations.
================
*/
func caveSunSpawn(t *testing.T) monster.Instance {
	t.Helper()
	seed := monster.TemplateFromParts(map[uint32]monster.MonsterRef{1933: {RefObjID: 1933, Codename: "MOB_CH_MANGNYANG", Level: 1}}, nil)
	tmpl, err := seed.WithQinShiTomb("")
	if err != nil {
		t.Fatal(err)
	}
	for _, nest := range tmpl.Nests {
		ref := tmpl.Refs[nest.RefObjID]
		if ref.Codename == "MOB_TQ_TOMBBUGGHOST_CLON" && nest.RegionID == 32773 {
			return monster.Instance{Nest: nest, Ref: ref}
		}
	}
	t.Fatal("missing level 91 tomb nest")
	return monster.Instance{}
}

/*
================
TestCaveSunEligibility
================
*/
func TestCaveSunEligibility(t *testing.T) {
	t.Setenv(progression.EnvBetaSealRates, "on")
	rt := Runtime{LevelCap: 90, SealRates: progression.BetaSealRatesFromEnv()}
	mob := caveSunSpawn(t)
	if !rt.rareRules(&mob).CaveSun {
		t.Fatalf("missing natural cave spawn %s", mob.Ref.Codename)
	}
	for name, change := range map[string]func(*monster.Instance){
		"field":          func(m *monster.Instance) { m.Nest.RegionID = 23020 },
		"instanced":      func(m *monster.Instance) { m.Nest.RegionID = 32771 },
		"summon":         func(m *monster.Instance) { m.SummonerGID = 1 },
		"gm":             func(m *monster.Instance) { m.GMSpawned = true },
		"arena":          func(m *monster.Instance) { m.Arena = true },
		"unique":         func(m *monster.Instance) { m.Ref.MonsterType = 3 },
		"override":       func(m *monster.Instance) { m.Nest.HasRarityOverride = true; m.Nest.RarityOverride = 0x18 },
		"event":          func(m *monster.Instance) { m.Ref.EventActor = true },
		"level90":        func(m *monster.Instance) { m.Ref.Level = 90 },
		"synthetic":      func(m *monster.Instance) { m.Nest.RetailEvidence = false },
		"different nest": func(m *monster.Instance) { m.Nest.RefObjID++ },
	} {
		changed := mob
		change(&changed)
		if rt.rareRules(&changed).CaveSun {
			t.Errorf("%s unexpectedly eligible", name)
		}
	}
	for _, capLevel := range []int64{0, 100, 110} {
		rt.LevelCap = capLevel
		if rt.rareRules(&mob).CaveSun {
			t.Errorf("active under cap %d", capLevel)
		}
	}
	rt.LevelCap = 90
	t.Setenv(progression.EnvSunEventOnly, "on")
	rt.SunEventOnly = progression.SunEventOnlyFromEnv()
	if rt.rareRules(&mob).CaveSun {
		t.Fatal("event-only lost precedence")
	}
	rt.SunEventOnly = progression.SunEventOnly{}
	rt.SealRates = progression.SealRates{}
	if rt.rareRules(&mob).CaveSun {
		t.Fatal("active with beta seals off")
	}
}

/*
================
TestCaveSunGroundItem

Exercises selection, admission and a shipped item.
The level 91 band ends at 3008 inclusive. Reuse roll 3009 without a
second equipment attempt, even for the party form of this monster.
================
*/
func TestCaveSunGroundItem(t *testing.T) {
	clientdata.RequireGameData(t)
	t.Setenv(progression.EnvBetaSealRates, "on")
	rt := sunRateRuntime(t)
	rt.SealRates = progression.BetaSealRatesFromEnv()
	rt.LevelCap = 90
	mob := caveSunSpawn(t)
	for _, grade := range []uint8{0, 1, 4, 0x10, 0x11, 0x14} {
		mob.Nest.HasRarityOverride = true
		mob.Nest.RarityOverride = grade
		calls := 0
		rt.DropRoll = func() (uint32, error) {
			calls++
			if calls == 1 {
				return 3009, nil
			}
			return 0, nil
		}
		item, ok := rt.prepareEquipmentDropKind(mob, simulation.Spawn{RegionID: mob.Nest.RegionID}, "owner", time.UnixMilli(0), true)
		if !ok || !strings.Contains(item.Codename, "_09_") || !strings.HasSuffix(item.Codename, "_C_RARE") {
			t.Fatalf("grade %x got %q after %d draws", grade, item.Codename, calls)
		}
		calls = 0
		field := mob
		field.Nest.RegionID = 23020
		if _, ok := rt.equipmentGroup(field, field.Ref.Level, true); ok || calls != 2 {
			t.Fatalf("outdoor selection %v calls %d", ok, calls)
		}
	}
}
