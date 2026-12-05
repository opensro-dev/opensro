package simulation

import (
	"opensro.online/server/internal/game/world/monster"
	"testing"
	"time"
)

// linkedKillerGID is the credited killer of a linked pair in these tests.
const linkedKillerGID = 777

/*
================
templeGodFixture

Stands one Pharaoh god (ref 1) on its nest beside its body ref (2) and
a wave child ref (3), with ten percent batched damage so the god's
next summon wave is due. Mirrors summonFixture's population steps.
================
*/
func templeGodFixture(t *testing.T, godCodename, bodyCodename string) (*MonsterState, monster.Instance, map[uint32]float64, *int64) {
	t.Helper()
	now := int64(1000)
	refs := map[uint32]monster.MonsterRef{
		1: {TidWord: 0x00C6, RefObjID: 1, Codename: godCodename, MaxHP: 10000, MonsterType: 3, BodyRadius: 10, WalkSpeed: 8, RunSpeed: 20},
		2: {TidWord: 0x00C6, RefObjID: 2, Codename: bodyCodename, MaxHP: 1, MonsterType: 8, BodyRadius: 2, WalkSpeed: 8, RunSpeed: 20},
		3: {TidWord: 0x00C6, RefObjID: 3, Codename: "MOB_CH_MANGNYANG", MaxHP: 50, BodyRadius: 2, WalkSpeed: 8, RunSpeed: 20},
	}
	s := NewMonsterState(monster.TemplateFromParts(refs, []monster.NestRow{{SpawnPoint: monster.SpawnPoint{RefObjID: 1, RegionID: 0x62aa, X: 1910, Y: 20, Z: 100}}}))
	s.SetTimeSource(func() time.Time { return time.UnixMilli(now) })
	s.SetRandomSource(func() float64 { return 0 })
	s.StartDivision("summon")
	s.AdvancePopulation(s.CurrentTimeMillis())
	s.StartDivision("summon")
	s.AdvancePopulation(now)
	god := s.InstancesInRegions("summon", []uint16{0x62aa})[0]
	hit, _ := s.ApplyDamage("summon", god.Gid, god.EffectiveMaxHP()/10+1)
	return s, hit.Instance, map[uint32]float64{1: 100, 2: 10, 3: 10}, &now
}

/*
================
templeWave

One authored summon wave of the given entries (one child each) under
the given casting skill codename; empty names no skill, as a hand-built
wave the tests drive straight at the factory.
================
*/
func templeWave(skillCodename string, entries ...monster.SummonEntry) monster.SummonSkill {
	wave := monster.SummonSkill{Present: true, HPPercent: 80, SkillCodename: skillCodename}
	copy(wave.Entries[:], entries)
	return wave
}

// templeEntry is one single-child summon entry of the given grade.
func templeEntry(refObjID uint32, grade uint8) monster.SummonEntry {
	return monster.SummonEntry{RefObjID: refObjID, Grade: grade, Minimum: 1, Maximum: 1}
}

/*
================
assertTempleLanding

Requires the child to stand exactly on the god's named place: the
god's spawn point plus the place's offset, region-normalized as the
factory normalizes it (no ground is installed in these tests, so the
authored height stands).
================
*/
func assertTempleLanding(t *testing.T, child, god monster.Instance, place monster.SummonPlace) {
	t.Helper()
	want := normalizeGeneratedMonsterSpawn(monster.SpawnPoint{RefObjID: child.Ref.RefObjID, RegionID: god.Spawn.RegionID,
		X: god.Spawn.X + place.X, Y: god.Spawn.Y + place.Y, Z: god.Spawn.Z + place.Z})
	if child.Spawn.RegionID != want.RegionID || child.Spawn.X != want.X || child.Spawn.Y != want.Y || child.Spawn.Z != want.Z {
		t.Fatalf("child %d landed at region %d (%.1f, %.1f, %.1f), want region %d (%.1f, %.1f, %.1f)",
			child.Gid, child.Spawn.RegionID, child.Spawn.X, child.Spawn.Y, child.Spawn.Z, want.RegionID, want.X, want.Y, want.Z)
	}
}

/*
================
assertTemplePlace

Requires the child to stand on the place TempleSummonPlace names for
it; the authored offsets themselves are pinned in the monster tests.
================
*/
func assertTemplePlace(t *testing.T, child, god monster.Instance, skill string, entryIndex int) {
	t.Helper()
	place, named := monster.TempleSummonPlace(god.Ref.BaseCodename(), skill, entryIndex, child.Ref.BaseCodename())
	if !named {
		t.Fatalf("no temple place named for child %d", child.Gid)
	}
	assertTempleLanding(t, child, god, place)
}

// killTempleMonster lands one fatal credited hit and returns its result.
func killTempleMonster(t *testing.T, s *MonsterState, gid uint32) MonsterDamageResult {
	t.Helper()
	victim, found := s.Get("summon", gid)
	if !found || victim.CurrentHP == 0 {
		t.Fatalf("victim %d not standing", gid)
	}
	results, ok := s.ApplyDamageBatch("summon", []MonsterDamagePlan{{GID: gid, ExpectedHP: victim.CurrentHP, Damage: victim.CurrentHP, CreditGID: linkedKillerGID}})
	if !ok || len(results) != 1 || !results[0].Fatal {
		t.Fatalf("fatal hit refused: ok=%v results=%v", ok, results)
	}
	return results[0]
}

/*
================
TestHaroerisSummonsLandOnNamedPlacesAndLinkTheBody

Haroeris's wave puts his body on the DROP point and his wave child on
SUMMON1, his ATTACK08 wave child on SUMMON2. The body stands in mode 2
and the pair names each other; the god's fatal hit then strikes the
body dead in the killer's name and clears the link.
================
*/
func TestHaroerisSummonsLandOnNamedPlacesAndLinkTheBody(t *testing.T) {
	s, god, ranges, now := templeGodFixture(t, "MOB_SD_HAROERIS", "MOB_SD_HAROERIS_DROP")
	created, ok := s.CommitSummon("summon", god, templeWave("", templeEntry(2, 8), templeEntry(3, 6)), *now, *now, ranges)
	if !ok || len(created) != 2 {
		t.Fatalf("wave refused or short: ok=%v created=%d", ok, len(created))
	}
	body, child := created[0], created[1]
	assertTemplePlace(t, body, god, "", 0)
	assertTemplePlace(t, child, god, "", 1)
	if !body.LinkedBody || body.LinkedPartnerGID != god.Gid || body.BodyStatus != monster.LinkedBodyStatus() {
		t.Fatalf("body not linked in mode 2: %+v", body)
	}
	stored, _ := s.Get("summon", god.Gid)
	if stored.LinkedPartnerGID != body.Gid || stored.LinkedBody {
		t.Fatalf("god does not name its body: %+v", stored)
	}
	hit, _ := s.ApplyDamage("summon", god.Gid, god.EffectiveMaxHP()/10+1)
	second, ok := s.CommitSummon("summon", hit.Instance, templeWave("MSKILL_SD_HAROERIS_ATTACK08", templeEntry(3, 6)), *now, *now, ranges)
	if !ok || len(second) != 1 {
		t.Fatalf("ATTACK08 wave refused or short: ok=%v created=%d", ok, len(second))
	}
	assertTemplePlace(t, second[0], god, "MSKILL_SD_HAROERIS_ATTACK08", 0)

	bodyBefore, _ := s.Get("summon", body.Gid)
	if bodyBefore.CurrentHP == 0 {
		t.Fatal("body not standing before the god falls")
	}
	result := killTempleMonster(t, s, god.Gid)
	linked := result.LinkedFatal
	if linked == nil || !linked.Fatal || linked.Instance.Gid != body.Gid {
		t.Fatalf("the god's death did not strike the body: %+v", linked)
	}
	credited := false
	for _, contribution := range linked.Contributions {
		credited = credited || contribution.CreditGID == linkedKillerGID && contribution.Damage == bodyBefore.CurrentHP
	}
	if !credited {
		t.Fatalf("the strike is not in the killer's name: %+v", linked.Contributions)
	}
	bodyAfter, _ := s.Get("summon", body.Gid)
	if bodyAfter.CurrentHP != 0 || bodyAfter.LinkedPartnerGID != 0 {
		t.Fatalf("body stands or stays linked after the strike: %+v", bodyAfter)
	}
	godAfter, _ := s.Get("summon", god.Gid)
	if godAfter.LinkedPartnerGID != 0 {
		t.Fatalf("god stays linked after the strike: %+v", godAfter)
	}
}

/*
================
TestSethSummonsFollowSkillThenEntryPlaces

Seth's unnamed wave goes by entry (SUMMON1, SUMMON2, SUMMON3) with
its body on DROP; his ATTACK16 wave sends even the second entry to
SUMMON1, the skill naming the place before the entry does.
================
*/
func TestSethSummonsFollowSkillThenEntryPlaces(t *testing.T) {
	s, god, ranges, now := templeGodFixture(t, "MOB_SD_SETH", "MOB_SD_SETH_DROP")
	wave := templeWave("", templeEntry(3, 6), templeEntry(3, 6), templeEntry(3, 6), templeEntry(2, 8))
	created, ok := s.CommitSummon("summon", god, wave, *now, *now, ranges)
	if !ok || len(created) != 4 {
		t.Fatalf("wave refused or short: ok=%v created=%d", ok, len(created))
	}
	for i := 0; i < 3; i++ {
		assertTemplePlace(t, created[i], god, "", i)
	}
	body := created[3]
	assertTemplePlace(t, body, god, "", 3)
	if !body.LinkedBody || body.LinkedPartnerGID != god.Gid {
		t.Fatalf("body not linked: %+v", body)
	}
	hit, _ := s.ApplyDamage("summon", god.Gid, god.EffectiveMaxHP()/10+1)
	second, ok := s.CommitSummon("summon", hit.Instance, templeWave("MSKILL_SD_SETH_ATTACK16", templeEntry(3, 6), templeEntry(3, 6)), *now, *now, ranges)
	if !ok || len(second) != 2 {
		t.Fatalf("ATTACK16 wave refused or short: ok=%v created=%d", ok, len(second))
	}
	assertTemplePlace(t, second[0], god, "MSKILL_SD_SETH_ATTACK16", 0)
	assertTemplePlace(t, second[1], god, "MSKILL_SD_SETH_ATTACK16", 1)
}

/*
================
TestLinkedBodyKilledFirstOnlyUnlinks

A body's own death only unlinks: the god keeps its hit points, both
links clear, and the god's later death strikes nothing.
================
*/
func TestLinkedBodyKilledFirstOnlyUnlinks(t *testing.T) {
	s, god, ranges, now := templeGodFixture(t, "MOB_SD_HAROERIS", "MOB_SD_HAROERIS_DROP")
	created, ok := s.CommitSummon("summon", god, templeWave("", templeEntry(2, 8)), *now, *now, ranges)
	if !ok || len(created) != 1 {
		t.Fatalf("wave refused or short: ok=%v created=%d", ok, len(created))
	}
	body := created[0]
	godBefore, _ := s.Get("summon", god.Gid)
	result := killTempleMonster(t, s, body.Gid)
	if result.LinkedFatal != nil {
		t.Fatalf("the body's own death struck back: %+v", result.LinkedFatal)
	}
	godAfter, _ := s.Get("summon", god.Gid)
	if godAfter.CurrentHP != godBefore.CurrentHP || godAfter.LinkedPartnerGID != 0 {
		t.Fatalf("the god was struck or stays linked: before %+v after %+v", godBefore, godAfter)
	}
	if result := killTempleMonster(t, s, god.Gid); result.LinkedFatal != nil {
		t.Fatalf("the god's death struck a body already dead: %+v", result.LinkedFatal)
	}
}
