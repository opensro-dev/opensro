package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/testsupport/gamedatatest"

	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestStructuresTakeOnlyBasicAttacksDuringTheWar

Natively outside the war a structure refuses everything; during it only the
weapon's basic attack lands, and never from the guild holding the fortress.
================
*/
func TestStructuresTakeOnlyBasicAttacksDuringTheWar(t *testing.T) {
	textdataDir := gamedatatest.TextdataDir(t)
	rt := NewRuntime(&enterworld.Deps{
		Items:  enterworld.NewTextdataItems(textdataDir),
		Skills: enterworld.NewTextdataSkills(textdataDir),
	}, nil)
	if err := rt.ConfigurePortals(textdataDir); err != nil {
		t.Fatal(err)
	}
	c := shippedEuropeanSwordsman()
	basic, _, why := rt.resolveBasicAttack(c)
	if why != "" {
		t.Fatalf("no basic attack: %s", why)
	}
	tower := monster.Instance{Gid: 7, Ref: monster.MonsterRef{Structure: true, TypeID4: 2}, Nest: monster.NestRow{WorldCode: "INS_FORT_JA"}}
	if code := rt.structureAttackRefusal(testDivision, c, tower, basic.ID, 0); code != structureRefusedOutsideWar {
		t.Fatalf("outside the war = %#x, want %#x", code, structureRefusedOutsideWar)
	}
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	if code := rt.structureAttackRefusal(testDivision, c, tower, basic.ID, 0); code != 0 {
		t.Fatalf("a basic attack during the war = %#x", code)
	}
	if code := rt.structureAttackRefusal(testDivision, c, tower, basic.ID+1, 0); code != structureRefusedSkill {
		t.Fatalf("another skill = %#x, want %#x", code, structureRefusedSkill)
	}
	guild := int64(77)
	c.GuildID = &guild
	var fortressID uint32
	for _, record := range rt.Fortresses.Records(testDivision) {
		if record.CodeName == "FORTRESS_JANGAN" {
			fortressID = record.ID
		}
	}
	if !rt.Fortresses.Occupy(testDivision, fortressID, guild) {
		t.Fatal("Jangan fortress missing")
	}
	if code := rt.structureAttackRefusal(testDivision, c, tower, basic.ID, 0); code != structureRefusedOwnStructure {
		t.Fatalf("the holder's own tower = %#x, want %#x", code, structureRefusedOwnStructure)
	}
	gate := tower
	gate.Ref.TypeID4 = structureKindGate
	if code := rt.structureAttackRefusal(testDivision, c, gate, basic.ID, 0); code != 0 {
		t.Fatalf("the holder's gate = %#x, want admitted", code)
	}
}

/*
================
TestAnOpenGateCannotBeStruck

Natively during the war a gate whose state word a pulley set
refuses every attacker 0x3042; shut (word 0), it takes the basic attack.
================
*/
func TestAnOpenGateCannotBeStruck(t *testing.T) {
	textdataDir := gamedatatest.TextdataDir(t)
	rt := NewRuntime(&enterworld.Deps{
		Items:  enterworld.NewTextdataItems(textdataDir),
		Skills: enterworld.NewTextdataSkills(textdataDir),
	}, nil)
	if err := rt.ConfigurePortals(textdataDir); err != nil {
		t.Fatal(err)
	}
	c := shippedEuropeanSwordsman()
	basic, _, why := rt.resolveBasicAttack(c)
	if why != "" {
		t.Fatalf("no basic attack: %s", why)
	}
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	gate := monster.Instance{Gid: 9, Ref: monster.MonsterRef{Structure: true, TypeID4: structureKindGate},
		Nest: monster.NestRow{WorldCode: "INS_FORT_JA"}, StructureState: 2}
	if code := rt.structureAttackRefusal(testDivision, c, gate, basic.ID, 0); code != structureRefusedOpenGate {
		t.Fatalf("an open gate answered %#x, want %#x", code, structureRefusedOpenGate)
	}
	gate.StructureState = 0
	if code := rt.structureAttackRefusal(testDivision, c, gate, basic.ID, 0); code != 0 {
		t.Fatalf("a shut gate answered %#x", code)
	}
}

// structureTestTidWord packs TID1=1, TID2=2, TID3=5: the CICATStruct band
// the monster loader keeps as a structure.
const structureTestTidWord uint16 = 0x02c6

/*
================
TestBasicAttackReachesABodilessStructure

A structure's record body radius is zero (its body is its model's
collision), and the reference server's attack range adds that zero as it
is. A player's basic attack on one must reach the structure branch: the
war refusal outside the war, an admitted swing during it (#5386).
================
*/
func TestBasicAttackReachesABodilessStructure(t *testing.T) {
	rt, _, c, gate := newCombatTestRuntimeMonsterTuned(t, 100000, 1, structureKindGate, func(ref *monster.MonsterRef) {
		ref.Structure, ref.TidWord = true, structureTestTidWord
		ref.BodyRadius = 0
	})
	rt.Fortresses = fortress.New([]fortress.Catalog{{ID: 1}})
	engage := wire.BasicAttackEngage{TargetGid: gate.Gid}.Encode()
	out := rt.HandleTargetInteract(testDivision, c, engage)
	refusal, ok := findFrame(out.Frames, wire.OpSkillCastResult)
	if !ok || len(refusal.Payload) != 2 || refusal.Payload[0] != 2 || uint16(refusal.Payload[1]) != structureRefusedOutsideWar&0xff {
		t.Fatalf("outside the war: %+v (%s), want the 0x3041 refusal", out.Frames, out.DiagnosticRefusal)
	}
	rt.ClearCombatIntent(testDivision, c.Name)
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	out = rt.HandleTargetInteract(testDivision, c, engage)
	admitted, ok := findFrame(out.Frames, wire.OpSkillCastResult)
	if !ok || len(admitted.Payload) == 0 || admitted.Payload[0] != 1 {
		t.Fatalf("during the war: %+v (%s), want an admitted swing", out.Frames, out.DiagnosticRefusal)
	}
}

/*
================
TestShippedStructuresHaveACombatSpacing

The shipped structure rows carry a zero body radius (Jangan's gate among
them), and every structure the loader keeps must still give a player's
attack a valid combat spacing (#5386).
================
*/
func TestShippedStructuresHaveACombatSpacing(t *testing.T) {
	template := monster.LoadTemplate(gamedatatest.TextdataDir(t))
	structures := 0
	for _, ref := range template.Refs {
		if !ref.Structure {
			continue
		}
		structures++
		if ref.Codename == "STRUCTURE_BIG_GATE_JA_01" && ref.BodyRadius != 0 {
			t.Errorf("%s body radius %v, want the shipped 0", ref.Codename, ref.BodyRadius)
		}
		spacing := simulation.CombatSpacing{ActorBodyRadius: 5, TargetBodyRadius: simulation.BodyRadius(ref.BodyRadius), ActionReach: 6}
		if !spacing.Valid() {
			t.Errorf("%s (body radius %v) gives no combat spacing", ref.Codename, ref.BodyRadius)
		}
	}
	if structures == 0 {
		t.Fatal("no structure rows loaded")
	}
}
