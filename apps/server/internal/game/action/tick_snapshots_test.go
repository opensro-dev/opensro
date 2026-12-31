/*
===========================================================================

tick_snapshots_test.go - the tick's shared record copies (#3099)

Inside one tick bracket the snapshot roots serve one copy per
character and copy kind; a door write retires it; outside the bracket
- or without the write epoch wired - every root clones as before.

===========================================================================
*/

package action

import (
	"fmt"
	"path/filepath"
	"sync"
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
tickSnapshotDoorRuntime

openDoorRuntime with the read door and the write epoch wired from
the real store, as the production composition wires them.
================
*/
func tickSnapshotDoorRuntime(t *testing.T) *doorRuntime {
	t.Helper()
	d := openDoorRuntime(t, filepath.Join(t.TempDir(), "authority"), testCharacter())
	deps := d.rt.deps.(*enterworld.Deps)
	deps.ReadCharacter = func(_ string, read func()) { d.authority.ReadState(read) }
	deps.ReadLock = func(string) { d.authority.ReadLock() }
	deps.ReadUnlock = func(string) { d.authority.ReadUnlock() }
	deps.CharacterWriteEpoch = d.authority.CharacterWriteEpoch
	return d
}

/*
================
TestTickSnapshotsShareWithinTheBracket
================
*/
func TestTickSnapshotsShareWithinTheBracket(t *testing.T) {
	d := tickSnapshotDoorRuntime(t)
	rt, c := d.rt, d.character

	rt.beginTickSnapshots()
	cast1 := rt.characterSnapshotCast(testDivision, c)
	cast2 := rt.characterSnapshotCast(testDivision, c)
	combat := rt.characterSnapshotCombat(testDivision, c)
	rt.endTickSnapshots()

	if cast1 == nil || cast1 != cast2 {
		t.Fatal("two cast roots in one tick did not share their copy")
	}
	if combat == nil || combat == cast1 {
		t.Fatal("the combat root shared the cast copy's shape")
	}
	if fresh := rt.characterSnapshotCast(testDivision, c); fresh == cast1 {
		t.Fatal("a root outside the bracket served the tick's copy")
	}
}

/*
================
TestTickSnapshotsRetireOnWrite
================
*/
func TestTickSnapshotsRetireOnWrite(t *testing.T) {
	d := tickSnapshotDoorRuntime(t)
	rt, c := d.rt, d.character

	rt.beginTickSnapshots()
	before := rt.characterSnapshotCast(testDivision, c)
	if before == nil || before.DeletePending {
		t.Fatal("the seeded record reads as deletion-pending")
	}
	if !rt.deps.Update(c, "tick-snapshot-test", func() bool {
		c.DeletePending = true
		return true
	}) {
		t.Fatal("the writing door refused")
	}
	after := rt.characterSnapshotCast(testDivision, c)
	rt.endTickSnapshots()

	if after == before {
		t.Fatal("the root served the copy a door write had retired")
	}
	if after == nil || !after.DeletePending {
		t.Fatal("the fresh copy does not carry the tick's own write")
	}
}

/*
================
TestTickSnapshotsAdmissionJudgesTheLiveRecord
================
*/
func TestTickSnapshotsAdmissionJudgesTheLiveRecord(t *testing.T) {
	d := tickSnapshotDoorRuntime(t)
	rt, c := d.rt, d.character
	alive := func(character *enterworld.Character) bool { return !character.DeletePending }

	rt.beginTickSnapshots()
	if got := rt.characterSnapshotCombatAdmitted(testDivision, c, alive); got == nil {
		t.Fatal("a live record was refused")
	}
	if !rt.deps.Update(c, "tick-snapshot-test", func() bool {
		c.DeletePending = true
		return true
	}) {
		t.Fatal("the writing door refused")
	}
	if got := rt.characterSnapshotCombatAdmitted(testDivision, c, alive); got != nil {
		t.Fatal("the admitted root served a copy of a record admission now refuses")
	}
	rt.endTickSnapshots()
}

/*
================
TestTickSnapshotCloneBudget

The clones are the cost the cache removes (#3099): a root served
from the tick's cache allocates nothing, and the same root outside
the bracket pays the clone - so the budget breaks if sharing
silently stops working in either direction.
================
*/
func TestTickSnapshotCloneBudget(t *testing.T) {
	d := tickSnapshotDoorRuntime(t)
	rt, c := d.rt, d.character

	rt.beginTickSnapshots()
	if got := rt.characterSnapshotCast(testDivision, c); got == nil {
		t.Fatal("the warm-up root returned nothing")
	}
	if allocs := testing.AllocsPerRun(50, func() {
		_ = rt.characterSnapshotCast(testDivision, c)
	}); allocs != 0 {
		t.Fatalf("a shared cast root allocated %v per run, want 0", allocs)
	}
	rt.endTickSnapshots()

	if allocs := testing.AllocsPerRun(10, func() {
		_ = rt.characterSnapshotCast(testDivision, c)
	}); allocs == 0 {
		t.Fatal("an unshared cast root allocated nothing: the clone is not being measured")
	}
}

// tickSnapshotBenchPlayers is the synthetic population the benchmark
// ticks over: 100 characters with a carried bag, on a real store.
const tickSnapshotBenchPlayers = 100

/*
================
tickSnapshotBenchRuntime
================
*/
func tickSnapshotBenchRuntime(b *testing.B) (*Runtime, []*enterworld.Character) {
	b.Helper()
	authority, err := store.Open(filepath.Join(b.TempDir(), "authority"), store.Options{DefaultSkills: doorSkillSeeder})
	if err != nil {
		b.Fatalf("store.Open: %v", err)
	}
	b.Cleanup(authority.Close)
	deps := &enterworld.Deps{
		Characters: authority.Characters(),
		Items:      testItems(),
	}
	deps.ReadCharacter = func(_ string, read func()) { authority.ReadState(read) }
	deps.ReadLock = func(string) { authority.ReadLock() }
	deps.ReadUnlock = func(string) { authority.ReadUnlock() }
	deps.CharacterWriteEpoch = authority.CharacterWriteEpoch
	// The stepping bench writes through the same scoped door the
	// server wiring hands movement (openDoorRuntime's seam).
	deps.MutateCharacter = func(c *enterworld.Character, label string, fn func()) {
		authority.MutateCharacter(c, label, fn)
	}
	rt := NewRuntime(deps, nil)

	characters := make([]*enterworld.Character, 0, tickSnapshotBenchPlayers)
	for i := range tickSnapshotBenchPlayers {
		seed := testCharacter()
		seed.Name = fmt.Sprintf("Bench%03d", i)
		for slot := 0; slot < 24; slot++ {
			row := seed.MissionInventory[0]
			row.Slot = int64(30 + slot)
			seed.MissionInventory = append(seed.MissionInventory, row)
		}
		if err := authority.CreateCharacter(testDivision, fmt.Sprintf("bench-%03d", i), seed); err != nil {
			b.Fatalf("CreateCharacter: %v", err)
		}
		characters = append(characters, seed)
	}
	return rt, characters
}

/*
================
BenchmarkTickSnapshotRoots100

One tick's snapshot-root traffic over 100 synthetic players: the
press, finalize, pet and presentation roots ask for the same
character's cast, combat and companion copies several times a tick
(the 2026-11-10 profile put the repeated read-door clones at about
10 ms of the 61 ms tick). The pair pins the store-clone share of the
action hook with sharing on and off; off is the pre-#3099 behaviour,
where every root cloned. Run with -benchmem: clones are allocations.
================
*/
func BenchmarkTickSnapshotRoots100(b *testing.B) {
	rt, characters := tickSnapshotBenchRuntime(b)
	roots := func() {
		for _, c := range characters {
			_ = rt.characterSnapshotCast(testDivision, c)
			_ = rt.characterSnapshotCast(testDivision, c)
			_ = rt.characterSnapshotCast(testDivision, c)
			_ = rt.characterSnapshotCombat(testDivision, c)
			_ = rt.characterSnapshotCombat(testDivision, c)
			_ = rt.characterSnapshotCombatAdmitted(testDivision, c, nil)
			_ = rt.characterSnapshotCompanionAdmitted(testDivision, c, nil)
			_ = rt.characterSnapshotCompanionAdmitted(testDivision, c, nil)
			_ = rt.characterSnapshot(testDivision, c)
		}
	}
	b.Run("shared", func(b *testing.B) {
		b.ReportAllocs()
		for range b.N {
			rt.beginTickSnapshots()
			roots()
			rt.endTickSnapshots()
		}
	})
	b.Run("unshared", func(b *testing.B) {
		b.ReportAllocs()
		for range b.N {
			roots()
		}
	})
}

/*
================
TestTickSnapshotsNeedTheEpoch
================
*/
func TestTickSnapshotsNeedTheEpoch(t *testing.T) {
	d := openDoorRuntime(t, filepath.Join(t.TempDir(), "authority"), testCharacter())
	deps := d.rt.deps.(*enterworld.Deps)
	deps.ReadCharacter = func(_ string, read func()) { d.authority.ReadState(read) }
	rt, c := d.rt, d.character

	rt.beginTickSnapshots()
	first := rt.characterSnapshotCast(testDivision, c)
	second := rt.characterSnapshotCast(testDivision, c)
	rt.endTickSnapshots()

	if first == nil || second == nil || first == second {
		t.Fatal("copies were shared without the write epoch wired")
	}
}

/*
================
TestKeptCastCopyOutlivesTheTick

EntryActionSpeed's cast copy (#3427) is read in prepareTick, outside
any bracket: it is kept across ticks while every input the entry read
consumes stands (#4587: a ground step or a vitals pulse moves the
write epoch almost every tick yet moves none of those inputs, so it
no longer retires the copy; any other door write, DeletePending
included, keeps it too). It is retired the tick a consumed input
moves, released once no read touches it for a full tick, and costs
no allocation when served.
================
*/
func TestKeptCastCopyOutlivesTheTick(t *testing.T) {
	d := tickSnapshotDoorRuntime(t)
	rt, c := d.rt, d.character

	first := rt.keptCastCopy(testDivision, c)
	rt.rotateKeptCasts()
	second := rt.keptCastCopy(testDivision, c)
	if first == nil || first != second {
		t.Fatal("an unchanged record was cloned again across a tick")
	}
	if allocs := testing.AllocsPerRun(50, func() {
		_ = rt.keptCastCopy(testDivision, c)
	}); allocs != 0 {
		t.Fatalf("a kept cast copy allocated %v per read, want 0", allocs)
	}

	write := func(name string, change func()) {
		t.Helper()
		if !rt.deps.Update(c, "kept-cast-test", func() bool {
			change()
			return true
		}) {
			t.Fatalf("the %s door refused", name)
		}
	}

	// One ground step plus one vitals pulse: the two per-tick writers
	// on an active player. Neither moves a consumed input.
	write("ground step and vitals", func() {
		if c.World == nil {
			c.World = &enterworld.CharacterWorld{}
		}
		if c.World.Spawn == nil {
			c.World.Spawn = &enterworld.WorldSpawn{}
		}
		if c.World.Spawn.X == nil {
			x := float64(1)
			c.World.Spawn.X = &x
		} else {
			*c.World.Spawn.X++
		}
		if c.CurrentHP == nil {
			hp := int64(90)
			c.CurrentHP = &hp
		} else if *c.CurrentHP > 1 {
			*c.CurrentHP--
		}
	})
	if stepped := rt.keptCastCopy(testDivision, c); stepped != second {
		t.Fatal("a step or vitals write retired the kept copy")
	}

	// DeletePending is persisted state this read never consumes; the
	// copy stands (EntryActionSpeed answers identically either way).
	write("deletion", func() { c.DeletePending = true })
	if pending := rt.keptCastCopy(testDivision, c); pending != second {
		t.Fatal("a write to unconsumed state retired the kept copy")
	}

	// A stat-point spend moves no consumed input either: the
	// projection validates the base stats' presence and builds its
	// base writes from the level alone.
	write("stat spend", func() { *c.Strength++ })
	if spent := rt.keptCastCopy(testDivision, c); spent != second {
		t.Fatal("a stat-point spend retired the kept copy")
	}

	// The high-water level likewise: its value above the level is
	// not consumed, but its fall below the level is the projection's
	// error, so only the fall retires the copy.
	write("high-water level", func() {
		mark := *c.Level + 50
		c.MaxLevel = &mark
	})
	if marked := rt.keptCastCopy(testDivision, c); marked != second {
		t.Fatal("a high-water level move retired the kept copy")
	}
	write("high-water fall", func() { *c.MaxLevel = *c.Level - 1 })
	if fallen := rt.keptCastCopy(testDivision, c); fallen == second {
		t.Fatal("the high-water level's fall below the level did not retire the kept copy")
	}

	// The level feeds the projection's base writes: it retires the
	// copy, and the fresh clone carries it.
	write("level", func() { *c.Level++ })
	leveled := rt.keptCastCopy(testDivision, c)
	if leveled == second || leveled == nil || leveled.Level == nil || *leveled.Level != *c.Level {
		t.Fatal("a level write did not retire the kept copy")
	}

	rt.rotateKeptCasts()
	rt.rotateKeptCasts()
	if again := rt.keptCastCopy(testDivision, c); again == leveled {
		t.Fatal("a copy no read touched for a full tick was still kept")
	}
}

/*
================
TestKeptCastCopyReadsRaceDoorWrites

The kept copy's key walks the live record on every read, so the
walk must hold the store's read door while door writes land on the
same fields (the -race suite is what sees it). A writer loops the
writing door over the fields the key dereferences while the reads
run; without the door the walk races the writes, and a torn
companion walk could panic outright.
================
*/
func TestKeptCastCopyReadsRaceDoorWrites(t *testing.T) {
	d := tickSnapshotDoorRuntime(t)
	rt, c := d.rt, d.character

	const reads = 500
	done := make(chan struct{})
	var writer sync.WaitGroup
	writer.Add(1)
	go func() {
		defer writer.Done()
		for {
			select {
			case <-done:
				return
			default:
			}
			rt.deps.Update(c, "kept-cast-race", func() bool {
				if c.CurrentHP == nil {
					hp := int64(90)
					c.CurrentHP = &hp
				} else if *c.CurrentHP > 1 {
					*c.CurrentHP--
				} else {
					*c.CurrentHP = 90
				}
				*c.Level = 3 - *c.Level
				return true
			})
		}
	}()
	for range reads {
		if got := rt.keptCastCopy(testDivision, c); got == nil {
			t.Fatal("a raced read returned nothing")
		}
	}
	close(done)
	writer.Wait()
}

/*
================
TestKeptCastCopySpeedAcrossStepDoors

The differential guard for the narrowed kept-cast key (#4587, per
the T6480 prescription): with the write epoch wired, the entry speed
served through the kept copy across ground-step and vitals doors
matches the fresh evaluation, and a consumed input moving under a
door (the owner's death, under a live wolf-howl grant) is seen on
the very next read.
================
*/
func TestKeptCastCopySpeedAcrossStepDoors(t *testing.T) {
	d := tickSnapshotDoorRuntime(t)
	rt, c := d.rt, d.character
	rt.AttackPetExpansion = true
	// Out of town, where the grant reaches the owner: a complete
	// field spawn on the record (an incomplete one seeds the race
	// start, a town) and no cached world entry, as the combat
	// fixture arranges it.
	if !rt.deps.Update(c, "kept-cast-test", func() bool {
		if c.World == nil {
			c.World = &enterworld.CharacterWorld{}
		}
		if c.World.Spawn == nil {
			c.World.Spawn = &enterworld.WorldSpawn{}
		}
		x, y, z := float64(0), float64(0), float64(0)
		c.World.Spawn.RegionID = testInt64(0x62a6)
		c.World.Spawn.X, c.World.Spawn.Y, c.World.Spawn.Z = &x, &y, &z
		hp := int64(100)
		c.CurrentHP = &hp
		return true
	}) {
		t.Fatal("the seeding door refused")
	}
	rt.Worlds.Forget(simulation.WorldKey(testDivision, c.Name))
	if rt.wolfHowls.rows == nil {
		rt.wolfHowls.rows = map[petOwnerKey]wolfHowl{}
	}
	rt.wolfHowls.rows[petOwnerKey{division: testDivision, name: "howl", gid: 999}] = wolfHowl{
		until: d.clock.NowMs() + 8000, percent: 500,
		members: map[uint32]string{enterworld.ObjectIDForCharacter(c): c.Name},
	}
	grant := float32(100.0 / 6)
	if got := rt.EntryActionSpeed(testDivision, c.Name); got != grant {
		t.Fatalf("entry speed under the grant %v, want %v", got, grant)
	}

	for step := 0; step < 3; step++ {
		if !rt.deps.Update(c, "ground-step", func() bool {
			*c.World.Spawn.X += 1
			*c.CurrentHP--
			return true
		}) {
			t.Fatal("the ground-step door refused")
		}
		if got := rt.EntryActionSpeed(testDivision, c.Name); got != grant {
			t.Fatalf("entry speed after step %d %v, want the grant %v still", step, got, grant)
		}
	}

	if !rt.deps.Update(c, "kept-cast-test", func() bool {
		*c.CurrentHP = 0
		return true
	}) {
		t.Fatal("the death door refused")
	}
	if got := rt.EntryActionSpeed(testDivision, c.Name); got != 100 {
		t.Fatalf("entry speed for a dead owner %v, want the base 100", got)
	}
	if !rt.deps.Update(c, "kept-cast-test", func() bool {
		*c.CurrentHP = 100
		return true
	}) {
		t.Fatal("the revival door refused")
	}
	if got := rt.EntryActionSpeed(testDivision, c.Name); got != grant {
		t.Fatalf("entry speed for a revived owner %v, want the grant %v again", got, grant)
	}
}

/*
================
TestKeptCastCopyUnwiredClones
================
*/
func TestKeptCastCopyUnwiredClones(t *testing.T) {
	d := openDoorRuntime(t, filepath.Join(t.TempDir(), "authority"), testCharacter())
	rt, c := d.rt, d.character
	if a, b := rt.keptCastCopy(testDivision, c), rt.keptCastCopy(testDivision, c); a == nil || a == b {
		t.Fatal("without the write epoch wired the cast copy was shared")
	}
}

/*
================
BenchmarkEntryActionSpeed100

prepareTick's per-session EntryActionSpeed over 100 synthetic players
(#3427): kept is a steady-state tick, where the cast copies outlive
the tick; "with pet rules" is the same tick with the attack-pet expansion
on; cloned is the pre-#3427 behaviour, where every read cloned.
================
*/
func BenchmarkEntryActionSpeed100(b *testing.B) {
	rt, characters := tickSnapshotBenchRuntime(b)
	b.Run("kept", func(b *testing.B) {
		b.ReportAllocs()
		for range b.N {
			for _, c := range characters {
				_ = rt.EntryActionSpeed(testDivision, c.Name)
			}
			rt.rotateKeptCasts()
		}
	})
	b.Run("kept with pet rules", func(b *testing.B) {
		rt.AttackPetExpansion = true
		defer func() { rt.AttackPetExpansion = false }()
		b.ReportAllocs()
		for range b.N {
			for _, c := range characters {
				_ = rt.EntryActionSpeed(testDivision, c.Name)
			}
			rt.rotateKeptCasts()
		}
	})
	b.Run("cloned", func(b *testing.B) {
		// The castCopy seam bypasses the kept copies: every read clones,
		// through the same door the cast root uses.
		rt.castCopy = func(divisionID string, character *enterworld.Character) *enterworld.Character {
			var snapshot *enterworld.Character
			rt.deps.Read(divisionID, func() { snapshot = character.SnapshotCast() })
			return snapshot
		}
		defer func() { rt.castCopy = nil }()
		b.ReportAllocs()
		for range b.N {
			for _, c := range characters {
				_ = rt.EntryActionSpeed(testDivision, c.Name)
			}
		}
	})
}

/*
================
BenchmarkEntryActionSpeedStepping100

The live tick's shape (#4587): every player steps through the
ground-step door (the write epoch moves for every session), then
prepareTick reads every entry speed. Only the reads are timed (the
doors run untimed between rounds): while the kept cast copies keyed
on the epoch they re-cloned every record per tick (the 0.82 s of
the 2026-11-27 profile); keyed on the inputs the read consumes, a
step moves none of them and the reads serve the kept copies.
================
*/
func BenchmarkEntryActionSpeedStepping100(b *testing.B) {
	rt, seeds := tickSnapshotBenchRuntime(b)
	characters := make([]*enterworld.Character, 0, len(seeds))
	for _, seed := range seeds {
		characters = append(characters, rt.findCharacter(testDivision, seed.Name))
	}
	// Warm the kept copies, so the loop measures the steady state.
	for _, c := range characters {
		_ = rt.EntryActionSpeed(testDivision, c.Name)
	}
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		b.StopTimer()
		for _, c := range characters {
			rt.deps.Update(c, "ground-step", func() bool {
				if c.World == nil {
					c.World = &enterworld.CharacterWorld{}
				}
				if c.World.Spawn == nil {
					c.World.Spawn = &enterworld.WorldSpawn{}
				}
				if c.World.Spawn.X == nil {
					x := float64(1)
					c.World.Spawn.X = &x
				} else {
					*c.World.Spawn.X++
				}
				return true
			})
		}
		b.StartTimer()
		for _, c := range characters {
			_ = rt.EntryActionSpeed(testDivision, c.Name)
		}
		rt.rotateKeptCasts()
	}
}
