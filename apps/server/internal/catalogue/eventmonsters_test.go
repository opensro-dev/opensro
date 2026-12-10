/*
===========================================================================

eventmonsters_test.go - an event's monsters are listed while it runs

The winter event's Snow Slave, White Knights and Princesses and
Halloween's Gourd stand in the world only while their event runs, so the
catalogue lists them then, with the loot their kill really rolls, and
never with the event off. The seal pity rule is published in every mode.

===========================================================================
*/
package catalogue

import (
	"reflect"
	"testing"

	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/quest"
	"opensro.online/server/internal/game/world/monster"
)

// The event monsters' fake reference ids.
const (
	snowSlaveID = 1
	knight60ID  = 2
	knight20ID  = 3
	princessID  = 4
	gourdID     = 5
)

/*
================
buildEventWorld

BuildMonsters over a world holding the event monsters and the quest
script's monsters (which BuildMonsters requires), with the given events.
================
*/
func buildEventWorld(t *testing.T, events EventMonsterRules) map[uint32]Monster {
	t.Helper()
	refs := map[uint32]monster.MonsterRef{
		snowSlaveID: {RefObjID: snowSlaveID, Codename: snowSlaveCodename, Level: 1, TypeID4: 1},
		knight60ID:  {RefObjID: knight60ID, Codename: "MOB_EV_WINTER_WHITEKNIGHT_60", Level: 60, TypeID4: 1, MonsterType: gradeUnique},
		knight20ID:  {RefObjID: knight20ID, Codename: "MOB_EV_WINTER_WHITEKNIGHT_20", Level: 20, TypeID4: 1, MonsterType: gradeUnique},
		princessID:  {RefObjID: princessID, Codename: "MOB_EV_WINTER_PRINCESS_60", Level: 60, TypeID4: 1, MonsterType: gradeUnique},
		gourdID:     {RefObjID: gourdID, Codename: gourdCodename, Level: 10, TypeID4: 1},
	}
	next := uint32(100)
	for _, codename := range quest.ScriptMonsterCodenames() {
		refs[next] = monster.MonsterRef{RefObjID: next, Codename: codename, Level: 10, TypeID4: 1}
		next++
	}
	monsters, err := BuildMonsters(MonsterSource{Template: monster.TemplateFromParts(refs, nil), ItemID: extraItemID,
		Skills: fakeSummonSkills{}, Events: events})
	if err != nil {
		t.Fatal(err)
	}
	listed := map[uint32]Monster{}
	for _, m := range monsters {
		listed[m.ID] = m
	}
	return listed
}

/*
================
TestEventMonstersStandOnlyWithTheirEvent
================
*/
func TestEventMonstersStandOnlyWithTheirEvent(t *testing.T) {
	listed := buildEventWorld(t, EventMonsterRules{})
	for _, id := range []uint32{snowSlaveID, knight60ID, knight20ID, princessID, gourdID} {
		if m, ok := listed[id]; ok {
			t.Errorf("%s listed with every event off", m.Codename)
		}
	}
}

/*
================
TestBalancedWinterSummonsLootAsTheyRoll

With the winter event and its balance on: the Snow Slave leaves only its
flake; a White Knight (only from level 60) loots as a champion plus one
pass, leaves 1-2 flakes and runs the prepass one kill in ten; a Princess
keeps a unique's loot with the prepass one kill in two; each names the
winter event and its points' regions.
================
*/
func TestBalancedWinterSummonsLootAsTheyRoll(t *testing.T) {
	listed := buildEventWorld(t, EventMonsterRules{Winter: true, WinterBalance: progression.WinterSummonBalance{On: true}})
	slave := listed[snowSlaveID]
	want := []KillExtra{{ItemID: extraItemID(progression.ChristmasSnowflakeCodename), Chance: 1, Source: extraSourceEvent}}
	if slave.Event != eventWinter || len(slave.Drops) != 0 || !slave.Variants[0].ExtrasOnly || !reflect.DeepEqual(slave.Variants[0].Extras, want) {
		t.Fatalf("Snow Slave = %+v, want the winter event's flake alone", slave)
	}
	if _, ok := listed[knight20ID]; ok {
		t.Fatalf("a level-20 White Knight is listed, but the balance summons from level 60")
	}
	knight := listed[knight60ID]
	_, passes, _ := loot.MonsterDropBudget(gradeChampion, knight.Codename)
	form := knight.Variants[0]
	if form.LootGrade != "champion" || form.Passes != passes+1 || knight.Unique.PrepassShare != 0.1 || len(knight.Regions) == 0 {
		t.Fatalf("White Knight = %+v (form %+v), want a champion's passes + 1, prepass share 0.1 and its regions", knight, form)
	}
	flakes := form.Extras[len(form.Extras)-1]
	if flakes.Source != extraSourceEvent || flakes.Chance != 1 || flakes.CountMin != 1 || flakes.CountMax != 2 || !flakes.LevelGap {
		t.Fatalf("knight flakes = %+v, want 1-2 every kill, through the level gap", flakes)
	}
	princess := listed[princessID]
	if princess.Variants[0].LootGrade != "" || princess.Unique.PrepassShare != 0.5 {
		t.Fatalf("Princess = %+v, want a unique's loot with prepass share 0.5", princess)
	}
}

/*
================
TestNativeWinterSummonsKeepAUniquesLoot

With the balance off every band is summoned, and a knight keeps a
unique's whole loot: no champion budget, no prepass share, no flakes.
================
*/
func TestNativeWinterSummonsKeepAUniquesLoot(t *testing.T) {
	listed := buildEventWorld(t, EventMonsterRules{Winter: true})
	knight, ok := listed[knight20ID]
	if !ok || knight.Variants[0].LootGrade != "" || knight.Unique.PrepassShare != 0 || len(knight.Variants[0].Extras) != 0 {
		t.Fatalf("level-20 White Knight = %+v (listed %v), want a unique's native loot", knight, ok)
	}
}

/*
================
TestGourdPaysEveryDamagerItsBox
================
*/
func TestGourdPaysEveryDamagerItsBox(t *testing.T) {
	gourd := buildEventWorld(t, EventMonsterRules{Halloween: true})[gourdID]
	box := gourd.Variants[0].Extras
	want := []KillExtra{{ItemID: extraItemID(progression.HalloweenBoxCodename), Chance: 1, Source: extraSourceEvent,
		Helpers: true, DailyCap: progression.HalloweenGourdBoxDailyCap}}
	if gourd.Event != eventHalloween || !reflect.DeepEqual(box, want) {
		t.Fatalf("Gourd = %+v, want Halloween's box for every damager", gourd)
	}
}

/*
================
TestSealPityPublishesEveryMode
================
*/
func TestSealPityPublishesEveryMode(t *testing.T) {
	t.Setenv(progression.EnvSealPity, "off")
	if got := sealPityRule(); !reflect.DeepEqual(got, &SealPityRule{Mode: "off"}) {
		t.Fatalf("off = %+v", got)
	}
	t.Setenv(progression.EnvSealPity, "shadow")
	if got := sealPityRule(); !reflect.DeepEqual(got, &SealPityRule{Mode: "shadow"}) {
		t.Fatalf("shadow = %+v, want no player-facing terms", got)
	}
	t.Setenv(progression.EnvSealPity, "on")
	want := &SealPityRule{Mode: "on", DailyCap: progression.DefaultSealPityDailyCap, Thresholds: []SealPityThreshold{
		{Degree: 9, Tier: "moon", Expected: 1.5}, {Degree: 9, Tier: "sun", Expected: 1.5}}}
	if got := sealPityRule(); !reflect.DeepEqual(got, want) {
		t.Fatalf("on = %+v, want %+v", got, want)
	}
	t.Setenv(progression.EnvSealPity, "sometimes")
	if got := sealPityRule(); got != nil {
		t.Fatalf("a malformed mode published %+v; the GameWorld refuses to boot on it", got)
	}
}
