/*
===========================================================================

fortress_structure_aura_side_test.go - who a fortress aura admits

A standing structure's aura serves one guild: a flag's owner, a camp's
builder, or the fortress's holder for its own structures. A union
member of that guild stands outside it (#5327).

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// auraSideOwnerGuild is the attacking guild that owns a flag or a camp.
	auraSideOwnerGuild = 88
	// auraSideUnionGuild is a guild in one union with the guild under test.
	auraSideUnionGuild = 99
	// auraSideHeadquartersZone is the fixture headquarters' nest zone.
	auraSideHeadquartersZone = 92
)

/*
================
TestFortressFlagAuraServesItsGuildNotItsUnion

A placed flag at war installs its aura on its own guild's member in
its area and not on a member of a guild in that guild's union beside
him.
================
*/
func TestFortressFlagAuraServesItsGuildNotItsUnion(t *testing.T) {
	rt, c, clock := auraFixture(t)
	skill := auraSkillID(t, rt, "SKILL_FORT_STRUCTURE_AGGRESSIVE_FLAG")
	rt.Unions = union.New()
	if _, err := rt.Unions.Join(testDivision, auraSideOwnerGuild, auraSideUnionGuild); err != nil {
		t.Fatal(err)
	}
	member := seatAtTheStone(t, rt, c, 51, "FlagMember", auraSideOwnerGuild)
	ally := seatAtTheStone(t, rt, c, 52, "FlagAlly", auraSideUnionGuild)
	at := simulation.Spawn{RegionID: 0x62aa, X: 1500, Y: 20, Z: 500}
	if !rt.SpawnQuestMonster(testDivision, c, simulation.QuestMonsterSpawn{Codename: testFlagCodename, Position: at, FixedPosition: true,
		SiegeGuildID: auraSideOwnerGuild}) {
		t.Fatal("the flag did not land")
	}
	placeResident(rt, member, simulation.Spawn{RegionID: 0x62aa, X: 1510, Y: 20, Z: 500})
	placeResident(rt, ally, simulation.Spawn{RegionID: 0x62aa, X: 1505, Y: 20, Z: 500})
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	rt.advanceFortressStructureAuras(clock.NowMs())
	if _, holds := rt.fieldInstance(testDivision, member.Name, skill); !holds {
		t.Fatal("the flag's own guild holds no flag instance")
	}
	if _, holds := rt.fieldInstance(testDivision, ally.Name, skill); holds {
		t.Fatal("a union member of the flag's guild holds the flag instance")
	}
}

/*
================
TestFortressCampAuraServesItsBuilder

A camp built by an attacking guild heals that guild's member in its
area and not the fortress's holder standing beside him.
================
*/
func TestFortressCampAuraServesItsBuilder(t *testing.T) {
	rt, c, clock := auraFixture(t)
	hq := auraSkillID(t, rt, "SKILL_FORT_STRUCTURE_HEADQUARTERS")
	if !rt.Monsters.SetStructureOwner(testDivision, instance.Pack(2, 1), auraSideHeadquartersZone, auraSideOwnerGuild, "Builders") {
		t.Fatal("the camp took no owner")
	}
	builder := seatAtTheStone(t, rt, c, 51, "CampBuilder", auraSideOwnerGuild)
	placeResident(rt, builder, simulation.Spawn{RegionID: 0x62aa, X: 960, Y: 20, Z: 100})
	placeResident(rt, c, simulation.Spawn{RegionID: 0x62aa, X: 955, Y: 20, Z: 100})
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	rt.advanceFortressStructureAuras(clock.NowMs())
	if _, holds := rt.fieldInstance(testDivision, builder.Name, hq); !holds {
		t.Fatal("the camp's builder holds no camp instance")
	}
	if _, holds := rt.fieldInstance(testDivision, c.Name, hq); holds {
		t.Fatal("the holder holds the attacker's camp instance")
	}
}

/*
================
TestFortressPositionAuraServesTheHolderOnly

The fortress's own position buffs the holder guild's member in its
area and not a member of a guild in the holder's union.
================
*/
func TestFortressPositionAuraServesTheHolderOnly(t *testing.T) {
	rt, c, clock := auraFixture(t)
	skill := auraSkillID(t, rt, "SKILL_FORT_STRUCTURE_AGGRESSIVE_FLAG")
	rt.Unions = union.New()
	if _, err := rt.Unions.Join(testDivision, *c.GuildID, auraSideUnionGuild); err != nil {
		t.Fatal(err)
	}
	ally := seatAtTheStone(t, rt, c, 52, "HolderAlly", auraSideUnionGuild)
	placeResident(rt, c, simulation.Spawn{RegionID: 0x62aa, X: 160, Y: 20, Z: 100})
	placeResident(rt, ally, simulation.Spawn{RegionID: 0x62aa, X: 165, Y: 20, Z: 100})
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	rt.advanceFortressStructureAuras(clock.NowMs())
	if _, holds := rt.fieldInstance(testDivision, c.Name, skill); !holds {
		t.Fatal("the holder holds no position instance")
	}
	if _, holds := rt.fieldInstance(testDivision, ally.Name, skill); holds {
		t.Fatal("the holder's union member holds the position instance")
	}
}

/*
================
TestShippedCampCarriesTheHeadquartersAura

The shipped camp row (STRUCTURE_HEADQUARTERS_01) carries the
headquarters' standing aura as its first default skill, so the guild
rule above reaches the camp a guild builds.
================
*/
func TestShippedCampCarriesTheHeadquartersAura(t *testing.T) {
	skills := shippedSkills(t)
	template := monster.LoadTemplate(gamedatatest.TextdataDir(t))
	ref, ok := template.Refs[testCampRef]
	if !ok || ref.Codename != "STRUCTURE_HEADQUARTERS_01" {
		t.Fatalf("camp ref %d loads as %q (present %v)", testCampRef, ref.Codename, ok)
	}
	skill, ok := skills.SkillByID(ref.DefaultSkillIDs[0])
	area := skill.Abnormal.PersistentArea
	if !ok || skill.Codename != "SKILL_FORT_STRUCTURE_HEADQUARTERS" || !area.Present || area.Select != auraAreaSelect {
		t.Fatalf("the camp's first skill is %q (area %+v), want the headquarters aura", skill.Codename, area)
	}
}
