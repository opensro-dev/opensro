/*
===========================================================================

spawnreplacement_test.go - the special-target replace table at a nest
spawn

===========================================================================
*/
package simulation

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/world/monster"
)

// replacementRef is the replace row's monster in these tests.
const replacementRef = 2

/*
================
replacementWorld

A champion-promoting nest whose every draw is word: 16300 promotes to
champion (16300 % 101 = 39, above the giant ratio) and its replace roll
is 49.7 of 100.
================
*/
func replacementWorld(t *testing.T, word uint32, table func(int64) []monster.SpawnReplacement) *lifecycleWorld {
	t.Helper()
	nest := lifecycleNest(100)
	nest.HasChampionTactics = true
	nest.ChampionGenPercentage = 100
	w := &lifecycleWorld{t: t, now: lifecycleBase}
	w.s = NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{1: lifecycleRef(1), replacementRef: replacementMonster()}, []monster.NestRow{nest}))
	w.s.SetTimeSource(func() time.Time { return w.now })
	w.s.SetRandomSource(constantWord(word))
	w.s.SetSpawnReplacements(table)
	return w
}

/*
================
replacementMonster

A replace-table monster with no tactics row of its own
(monster.ObjectTactics).
================
*/
func replacementMonster() monster.MonsterRef {
	ref := lifecycleRef(1)
	ref.RefObjID = replacementRef
	ref.Codename = "MOB_EV_TEST_REPLACEMENT"
	return ref
}

/*
================
snowSlaveMonster

The winter Snow Slave, which carries its own tactics row.
================
*/
func snowSlaveMonster() monster.MonsterRef {
	ref := replacementMonster()
	ref.Codename = "MOB_EV_WINTER_SNOWMAN"
	return ref
}

/*
================
championReplacementWorld

A world whose single nest always hatches a sight-aggressive champion,
which the table replaces with ref when the draw word falls under its
rate.
================
*/
func championReplacementWorld(t *testing.T, word uint32, ref monster.MonsterRef) *lifecycleWorld {
	t.Helper()
	table := func(int64) []monster.SpawnReplacement {
		return []monster.SpawnReplacement{{Ref: ref, Grade: 1, NewGrade: 0, RatePercent: 50}}
	}
	nest := lifecycleNest(100)
	nest.HasChampionTactics = true
	nest.ChampionGenPercentage = 100
	nest.ChampionTactics = monster.ChampionTactics{
		Controls:    monster.TacticsControls{ID: 42, SightRange: 150},
		HasControls: true,
		Aggressive:  true,
		SightRange:  150,
	}
	w := &lifecycleWorld{t: t, now: lifecycleBase}
	w.s = NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{1: lifecycleRef(1), replacementRef: ref}, []monster.NestRow{nest}))
	w.s.SetTimeSource(func() time.Time { return w.now })
	w.s.SetRandomSource(constantWord(word))
	w.s.SetSpawnReplacements(table)
	return w
}

/*
================
TestSpawnReplacementTurnsAChampionIntoTheRowMonster

The open world's champion becomes the row's monster at the ordinary
grade; above the roll, or without a table, it stays the nest's champion.
================
*/
func TestSpawnReplacementTurnsAChampionIntoTheRowMonster(t *testing.T) {
	snowman := replacementMonster()
	table := func(int64) []monster.SpawnReplacement {
		return []monster.SpawnReplacement{{Ref: snowman, Grade: 1, NewGrade: 0, RatePercent: 50}}
	}
	live := replacementWorld(t, 16300, table).expectLive(0, 1)
	if live[0].Ref.RefObjID != replacementRef || live[0].Rarity()&0x0f != 0 {
		t.Fatalf("replaced spawn = ref %d grade %#02x, want ref %d at grade 0", live[0].Ref.RefObjID, live[0].Rarity(), replacementRef)
	}
	// 16400 % 101 = 38 is still a champion, but its roll is 50.05.
	for name, w := range map[string]*lifecycleWorld{
		"above the roll":  replacementWorld(t, 16400, table),
		"no table":        replacementWorld(t, 16300, nil),
		"an empty window": replacementWorld(t, 16300, func(int64) []monster.SpawnReplacement { return nil }),
	} {
		live := w.expectLive(0, 1)
		if live[0].Ref.RefObjID != 1 || live[0].Rarity()&0x0f != 1 {
			t.Fatalf("%s: spawn = ref %d grade %#02x, want the nest's champion", name, live[0].Ref.RefObjID, live[0].Rarity())
		}
	}
}

/*
================
TestReplacedSpawnNeverAggroesOrRetaliates

The replaced spawn is created with no tactics row, where the nest's
unreplaced champion sight-aggroes with its champion tactics and
pursues a player who hits it: the row's monster resolves passive,
never arms a retaliation, and records no hostility.
================
*/
func TestReplacedSpawnNeverAggroesOrRetaliates(t *testing.T) {
	replacedWorld := championReplacementWorld(t, 16300, replacementMonster())
	replaced := replacedWorld.expectLive(0, 1)[0]
	if replaced.Ref.RefObjID != replacementRef || !replaced.Nest.Tacticsless {
		t.Fatalf("replaced spawn = ref %d tacticsless %v, want the row's tacticless monster", replaced.Ref.RefObjID, replaced.Nest.Tacticsless)
	}
	if tactics := monster.ResolveTactics(&replaced); tactics.Aggressive || tactics.SightRange != 0 {
		t.Fatalf("replaced spawn resolves hostile tactics: %+v", tactics)
	}
	if replacedWorld.s.ArmRetaliation("division", replaced.Gid, 777) {
		t.Fatal("a tacticsless spawn armed a retaliation")
	}
	if replacedWorld.s.RecordHostility("division", replaced.Gid, 777, 1, 1, [3]monster.OpponentCandidate{}, lifecycleBase.UnixMilli()) {
		t.Fatal("a tacticsless spawn recorded hostility")
	}
	championWorld := championReplacementWorld(t, 16400, replacementMonster())
	champion := championWorld.expectLive(0, 1)[0]
	if champion.Ref.RefObjID != 1 || champion.Nest.Tacticsless {
		t.Fatalf("control spawn = ref %d tacticsless %v, want the nest's champion", champion.Ref.RefObjID, champion.Nest.Tacticsless)
	}
	if tactics := monster.ResolveTactics(&champion); !tactics.Aggressive || tactics.SightRange <= 0 {
		t.Fatalf("control champion resolves passive tactics: %+v", tactics)
	}
	if !championWorld.s.ArmRetaliation("division", champion.Gid, 777) {
		t.Fatal("the nest's champion refused a retaliation")
	}
}

/*
================
TestReplacedSnowSlaveFightsBackOnlyWhenHit

The Snow Slave runs its own tactics row (Tab_RefTactics 40000) in place
of the champion's it replaced: no sight aggression, but a hit arms a
retaliation and records hostility, as for any passive monster.
================
*/
func TestReplacedSnowSlaveFightsBackOnlyWhenHit(t *testing.T) {
	w := championReplacementWorld(t, 16300, snowSlaveMonster())
	slave := w.expectLive(0, 1)[0]
	if slave.Ref.RefObjID != replacementRef || slave.Nest.Tacticsless || slave.Nest.Controls.ID != 40000 {
		t.Fatalf("replaced snow slave = ref %d tacticsless %v tactics %d, want its own row", slave.Ref.RefObjID, slave.Nest.Tacticsless, slave.Nest.Controls.ID)
	}
	if tactics := monster.ResolveTactics(&slave); tactics.Aggressive || tactics.SightRange <= 0 {
		t.Fatalf("snow slave tactics = %+v, want passive with sight", tactics)
	}
	if !w.s.RecordHostility("division", slave.Gid, 777, 1, 1, [3]monster.OpponentCandidate{}, lifecycleBase.UnixMilli()) {
		t.Fatal("a hit snow slave recorded no hostility")
	}
	if !w.s.ArmRetaliation("division", slave.Gid, 777) {
		t.Fatal("a hit snow slave refused its retaliation")
	}
	mover, ok := w.s.Mover("division", slave.Gid)
	if !ok || mover.TargetGID() != 777 || !mover.Retaliating() || mover.Mode() != monster.MoverChasing {
		t.Fatalf("snow slave mover = target %d retaliating %v mode %v, want chasing its attacker", mover.TargetGID(), mover.Retaliating(), mover.Mode())
	}
}
