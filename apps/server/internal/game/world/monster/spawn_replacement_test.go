/*
===========================================================================

spawn_replacement_test.go - the native special-target replace roll

===========================================================================
*/
package monster

import "testing"

/*
================
TestSpawnReplacementHalfOfTheChampions

The winter row (rate 50, grade 1 to 0): a champion becomes the row's
monster when its draw falls in the lower half of 0..32767, keeping its
party nibble; an ordinary spawn never does.
================
*/
func TestSpawnReplacementHalfOfTheChampions(t *testing.T) {
	snowman := MonsterRef{RefObjID: 9001, Codename: "MOB_EV_WINTER_SNOWMAN"}
	rows := []SpawnReplacement{{Ref: snowman, Grade: 1, NewGrade: 0, RatePercent: 50}}
	champion := func(grade uint8, draw uint32) NativeSpawnRoll {
		return NativeSpawnRoll{Nest: NestRow{RefObjID: 7, HasRarityOverride: true, RarityOverride: grade}, ReplaceDraw: draw}
	}
	ref, roll, ok := ApplySpawnReplacement(champion(0x11, 16383), rows)
	if !ok || ref.RefObjID != snowman.RefObjID || roll.Grade() != 0x10 || roll.Nest.RefObjID != 7 {
		t.Fatalf("champion at the half not replaced: ok=%v ref=%d grade=%#x", ok, ref.RefObjID, roll.Grade())
	}
	if _, _, ok := ApplySpawnReplacement(champion(1, 16385), rows); ok {
		t.Fatal("champion above the half replaced")
	}
	if _, _, ok := ApplySpawnReplacement(champion(0, 0), rows); ok {
		t.Fatal("an ordinary spawn replaced")
	}
	if _, _, ok := ApplySpawnReplacement(champion(1, 0), nil); ok {
		t.Fatal("an empty table replaced")
	}
}

/*
================
TestSpawnReplacementDropsTheSpawnTactics

A replacement is created with no tactics row (the hatch zeroes the
tactics argument on a match): the roll's nest copy keeps its grade,
radius and population fields but loses its controls, its latched
aggression, its sight and its AI-skill bindings. A spawn the roll
misses keeps the tactics it hatched with.
================
*/
func TestSpawnReplacementDropsTheSpawnTactics(t *testing.T) {
	// A monster with no tactics row of its own (object_tactics.go).
	replacement := MonsterRef{RefObjID: 9002, Codename: "MOB_EV_TEST_REPLACEMENT"}
	rows := []SpawnReplacement{{Ref: replacement, Grade: 1, NewGrade: 0, RatePercent: 50}}
	nest := NestRow{
		SpawnPoint:         SpawnPoint{RefObjID: 7},
		HasRarityOverride:  true,
		RarityOverride:     0x11,
		Controls:           TacticsControls{ID: 42, SightRange: 115},
		HasControls:        true,
		Aggressive:         true,
		SightRange:         115,
		TargetPolicy:       2,
		NativeTacticsFlags: 9,
		Radius:             66,
		MaxCount:           3,
	}
	nest.ConditionalSkills[0] = ConditionalSkill{SkillID: 5}
	_, roll, ok := ApplySpawnReplacement(NativeSpawnRoll{Nest: nest, ReplaceDraw: 0}, rows)
	if !ok {
		t.Fatal("the champion draw did not replace")
	}
	got := roll.Nest
	if !got.Tacticsless || got.HasControls || got.Controls != (TacticsControls{}) ||
		got.Aggressive || got.SightRange != 0 || got.TargetPolicy != 0 || got.NativeTacticsFlags != 0 ||
		got.ConditionalSkills != [8]ConditionalSkill{} {
		t.Fatalf("replaced nest keeps tactics: %+v", got)
	}
	if roll.Grade() != 0x10 || got.Radius != 66 || got.MaxCount != 3 || got.RefObjID != 7 {
		t.Fatalf("replacement lost the spawn's own fields: grade %#x nest %+v", roll.Grade(), got)
	}
	_, kept, ok := ApplySpawnReplacement(NativeSpawnRoll{Nest: nest, ReplaceDraw: 20000}, rows)
	if ok {
		t.Fatal("a draw above the rate replaced")
	}
	if kept.Nest.Tacticsless || !kept.Nest.HasControls || !kept.Nest.Aggressive || kept.Nest.SightRange != 115 {
		t.Fatalf("unreplaced spawn lost its tactics: %+v", kept.Nest)
	}
}

/*
================
TestSnowSlaveReplacementRunsItsOwnTactics

The Snow Slave has its own tactics row (Tab_RefTactics 40000): where
the nest's row is dropped, the replaced copy takes that one. It never
aggroes on sight (AggressType 1), keeps the row's 500 trace boundary
and never flees, and is no longer tactics-less, so retaliation and
pursuit run the shared machinery.
================
*/
func TestSnowSlaveReplacementRunsItsOwnTactics(t *testing.T) {
	snowman := MonsterRef{RefObjID: 9001, Codename: "MOB_EV_WINTER_SNOWMAN"}
	rows := []SpawnReplacement{{Ref: snowman, Grade: 1, NewGrade: 0, RatePercent: 50}}
	nest := NestRow{
		SpawnPoint:        SpawnPoint{RefObjID: 7},
		HasRarityOverride: true,
		RarityOverride:    0x11,
		Controls:          TacticsControls{ID: 42, AggressType: 0, SightRange: 115, TraceData: 900},
		HasControls:       true,
		Aggressive:        true,
		SightRange:        115,
		Radius:            66,
	}
	_, roll, ok := ApplySpawnReplacement(NativeSpawnRoll{Nest: nest, ReplaceDraw: 0}, rows)
	if !ok {
		t.Fatal("the champion draw did not replace")
	}
	got := roll.Nest
	if got.Tacticsless || !got.HasControls || got.Controls.ID != 40000 {
		t.Fatalf("snow slave did not take its own tactics row: %+v", got)
	}
	if got.Aggressive || got.Controls.AggressType != 1 || got.SightRange != 130 {
		t.Fatalf("snow slave sight-aggressive: aggressive %v type %d sight %v", got.Aggressive, got.Controls.AggressType, got.SightRange)
	}
	if got.Controls.TraceBoundary != 1 || got.Controls.TraceData != 500 || got.Controls.FleeType != 0 {
		t.Fatalf("snow slave pursuit row: boundary %d data %d flee %d", got.Controls.TraceBoundary, got.Controls.TraceData, got.Controls.FleeType)
	}
	if got.TargetPolicy != 2 || got.Radius != 66 || roll.Grade() != 0x10 {
		t.Fatalf("snow slave nest: policy %d radius %v grade %#x", got.TargetPolicy, got.Radius, roll.Grade())
	}
}

/*
================
TestSoloOnlySpawnReplacementLeavesPartyChampions

Port-only: a SoloOnly row replaces a solo champion as the native row
does, but a party champion (party nibble set) never matches it and
hatches as rolled, whatever the draw.
================
*/
func TestSoloOnlySpawnReplacementLeavesPartyChampions(t *testing.T) {
	snowman := MonsterRef{RefObjID: 9001, Codename: "MOB_EV_WINTER_SNOWMAN"}
	rows := []SpawnReplacement{{Ref: snowman, Grade: 1, NewGrade: 0, RatePercent: 50, SoloOnly: true}}
	champion := func(grade uint8, draw uint32) NativeSpawnRoll {
		return NativeSpawnRoll{Nest: NestRow{RefObjID: 7, HasRarityOverride: true, RarityOverride: grade}, ReplaceDraw: draw}
	}
	ref, roll, ok := ApplySpawnReplacement(champion(0x01, 0), rows)
	if !ok || ref.RefObjID != snowman.RefObjID || roll.Grade() != 0 {
		t.Fatalf("solo champion not replaced: ok=%v ref=%d grade=%#x", ok, ref.RefObjID, roll.Grade())
	}
	_, kept, ok := ApplySpawnReplacement(champion(0x11, 0), rows)
	if ok || kept.Grade() != 0x11 {
		t.Fatalf("party champion replaced: ok=%v grade=%#x", ok, kept.Grade())
	}
}
