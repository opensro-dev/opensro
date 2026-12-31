/*
===========================================================================

kill_door_bench_test.go - what one burn tick and one kill cost a full shard

A real store holds every online player, each with a full bag. One pass is
the hit and the tick's batched commit, because the door's width is paid in
both: the item counts at its open and close, and the comparison of every
named record at the commit (#4587).

===========================================================================
*/

package action

import (
	"fmt"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
)

const (
	killBenchOnline    = 215
	killBenchBagRows   = 90
	killBenchSkills    = 200
	killBenchBurnHP    = 2_000_000_000
	killBenchTickMs    = 750
	killBenchFirstSlot = 13
	killBenchFirstID   = 1000
)

/*
================
killBenchPlayer

One online player beside the killer, with a full bag and a long skill list.
================
*/
func killBenchPlayer(killer *enterworld.Character, i int) *enterworld.Character {
	c := *killer.Snapshot()
	c.ID, c.Name = int64(killBenchFirstID+i), fmt.Sprintf("online%d", i)
	row := c.MissionInventory[0]
	for slot := range killBenchBagRows {
		row.Slot, row.RecordID = int64(killBenchFirstSlot+slot), 0
		c.MissionInventory = append(c.MissionInventory, row)
	}
	for id := range killBenchSkills {
		c.Skills = append(c.Skills, uint32(1000+id))
	}
	return &c
}

/*
================
newKillBench

The combat fixture over a real store that holds every player.
================
*/
func newKillBench(b *testing.B, monsterHP uint32) (*Runtime, *fakeClock, *enterworld.Character, monster.Instance, *store.Store) {
	b.Helper()
	rt, clock, killer, mob := newCombatTestRuntime(b, monsterHP)
	authority, err := store.Open(filepath.Join(b.TempDir(), "authority"), store.Options{})
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(authority.Close)
	for i := range killBenchOnline {
		if err := authority.CreateCharacter(testDivision, fmt.Sprintf("account%d", i), killBenchPlayer(killer, i)); err != nil {
			b.Fatal(err)
		}
	}
	deps := rt.deps.(*enterworld.Deps)
	deps.Characters = authority.Characters()
	deps.ReadCharacter = func(_ string, read func()) { authority.ReadState(read) }
	deps.UpdateCharacter, deps.UpdateCharacterDeferred = authority.UpdateCharacter, authority.UpdateCharacterDeferred
	deps.UpdateCharacters, deps.UpdateCharactersDeferred = authority.UpdateCharacters, authority.UpdateCharactersDeferred
	online := authority.Characters().CharactersForDivision(testDivision)
	rt.UpdateExperience = func(c *enterworld.Character, exp, _ int64, _ uint32) ([]wire.Frame, bool) {
		total := exp
		if c.Experience != nil {
			total += *c.Experience
		}
		c.Experience = &total
		return nil, true
	}
	return rt, clock, online[0], mob, authority
}

/*
================
BenchmarkBurnTickFullShard
================
*/
func BenchmarkBurnTickFullShard(b *testing.B) {
	rt, clock, killer, mob, authority := newKillBench(b, killBenchBurnHP)
	record := playerBurnRecord(killer)
	record.DurationMs = 1 << 30
	seedMonsterAbnormal(b, rt, mob.Gid, record, record.SourceGID)
	b.ReportAllocs()
	for b.Loop() {
		clock.now = clock.now.Add(killBenchTickMs * 1_000_000)
		authority.BeginTickBatch()
		rt.advanceMonsterAbnormals(clock.NowMs())
		authority.FlushTickBatch()
	}
	b.StopTimer()
	if after, _ := rt.Monsters.Get(testDivision, mob.Gid); after.CurrentHP == mob.CurrentHP {
		b.Fatal("the monster never burned")
	}
}

/*
================
BenchmarkKillFullShard
================
*/
func BenchmarkKillFullShard(b *testing.B) {
	rt, clock, killer, _, authority := newKillBench(b, 1)
	row := rt.deps.SkillData().(staticSkillSource)[2]
	at := rt.LiveSpawnFor(testDivision, killer)
	b.ReportAllocs()
	for b.Loop() {
		b.StopTimer()
		mob := wolfSpawnAt(b, rt, killer, at, clock.NowMs())
		snapshot := rt.characterSnapshot(testDivision, killer)
		b.StartTimer()
		authority.BeginTickBatch()
		hit, ok := rt.commitCreditedMonsterHit(testDivision, killer, snapshot, row, mob, combat.Result{Damage: mob.CurrentHP, ResultFlags: 1}, "bench-kill", clock.NowMs())
		authority.FlushTickBatch()
		if !ok || !hit.impacts[0].Fatal {
			b.Fatal("the hit did not kill")
		}
	}
}
