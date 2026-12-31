/*
===========================================================================

monsterstate_nestlifecycle_test.go - native hive and nest lifecycle tests

===========================================================================
*/
package simulation

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/siegedungeon"
)

const lifecycleRegion = uint16(25258)

var lifecycleBase = time.UnixMilli(1_784_000_000_000)

/*
================
lifecycleRef
================
*/
func lifecycleRef(typeID4 uint8) monster.MonsterRef {
	return monster.MonsterRef{RefObjID: 1, TidWord: 0x00C6, TypeID4: typeID4, MaxHP: 100, ScaleDenom: 100}
}

/*
================
lifecycleNest
================
*/
func lifecycleNest(x float64) monster.NestRow {
	return monster.NestRow{
		SpawnPoint:         monster.SpawnPoint{RefObjID: 1, RegionID: lifecycleRegion, X: x, Y: 10, Z: 100},
		RetailEvidence:     true,
		MaxCount:           1,
		Respawn:            true,
		RespawnDelayMinSec: 10,
		RespawnDelayMaxSec: 10,
	}
}

/*
================
constantWord

Pins every population draw to one rand() result.
================
*/
func constantWord(word uint32) func() float64 {
	return func() float64 { return (float64(word) + 0.5) / 32768 }
}

/*
================
lifecycleWorld
================
*/
type lifecycleWorld struct {
	t   *testing.T
	s   *MonsterState
	now time.Time
}

/*
================
newLifecycleWorld
================
*/
func newLifecycleWorld(t *testing.T, ref monster.MonsterRef, nests ...monster.NestRow) *lifecycleWorld {
	t.Helper()
	w := &lifecycleWorld{t: t, now: lifecycleBase}
	w.s = NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{1: ref}, nests))
	w.s.SetTimeSource(func() time.Time { return w.now })
	w.s.SetRandomSource(constantWord(16384))
	return w
}

/*
================
lifecycleWorld.at
================
*/
func (w *lifecycleWorld) at(offsetMs int64) []monster.Instance {
	target := lifecycleBase.Add(time.Duration(offsetMs) * time.Millisecond)
	for next := w.now.Add(time.Second); !next.After(target); next = next.Add(time.Second) {
		w.now = next
		w.s.AdvancePopulation(next.UnixMilli())
	}
	w.now = target
	w.s.StartDivision("division")
	w.s.AdvancePopulation(w.s.CurrentTimeMillis())
	return w.s.InstancesInRegions("division", []uint16{lifecycleRegion})
}

/*
================
lifecycleWorld.expectLive
================
*/
func (w *lifecycleWorld) expectLive(offsetMs int64, want int) []monster.Instance {
	w.t.Helper()
	live := w.at(offsetMs)
	if len(live) != want {
		w.t.Fatalf("+%dms live = %d, want %d", offsetMs, len(live), want)
	}
	return live
}

/*
================
lifecycleWorld.kill
================
*/
func (w *lifecycleWorld) kill(offsetMs int64, gid uint32) {
	w.t.Helper()
	if !w.s.Defeat("division", gid, lifecycleBase.Add(time.Duration(offsetMs)*time.Millisecond)) {
		w.t.Fatalf("defeat of %d rejected", gid)
	}
}

/*
================
lifecycleWorld.nest
================
*/
func (w *lifecycleWorld) nest(index int) *nestRuntime {
	return w.s.divs["division"].nests[index]
}

/*
================
TestPopulationAdvancesWithoutViewersAndObservationDoesNotFillNests
================
*/
func TestPopulationAdvancesWithoutViewersAndObservationDoesNotFillNests(t *testing.T) {
	a, b := lifecycleNest(100), lifecycleNest(200)
	a.MaxCount, b.MaxCount = 3, 3
	b.RegionID++
	a.HiveKey, b.HiveKey = "ordinary", "ordinary"
	a.HiveOrder, b.HiveOrder = 1, 0
	w := newLifecycleWorld(t, lifecycleRef(1), a, b)
	w.s.StartDivision("division")
	if len(w.s.MaterializedInstances("division")) != 0 {
		t.Fatal("world creation bypassed timers")
	}
	w.s.AdvancePopulation(w.now.UnixMilli())
	live := w.s.MaterializedInstances("division")
	if len(live) != 2 || live[0].Spawn.RegionID != b.RegionID {
		t.Fatalf("viewer-free callback lost hive order: %+v", live)
	}
	w.expectLive(0, 1)
	w.expectLive(9999, 1)
	w.now = lifecycleBase.Add(10000 * time.Millisecond)
	w.s.AdvancePopulation(w.now.UnixMilli())
	if len(w.s.MaterializedInstances("division")) != 4 {
		t.Fatal("unobserved region did not refill")
	}
}

/*
================
TestNestRefillsOneMonsterPerInterval

The retail server refills a nest one monster per interval: after a wipe the timer
restarts at the first death from full, and each spawn re-rolls it.
================
*/
func TestNestRefillsOneMonsterPerInterval(t *testing.T) {
	nest := lifecycleNest(100)
	nest.MaxCount = 3
	w := newLifecycleWorld(t, lifecycleRef(1), nest)
	w.expectLive(-20000, 1)
	w.expectLive(-10000, 2)
	live := w.expectLive(0, 3)
	for _, instance := range live {
		w.kill(1000, instance.Gid)
	}
	w.expectLive(10999, 0)
	w.expectLive(11000, 1)
	w.expectLive(20999, 1)
	w.expectLive(21000, 2)
	w.expectLive(31000, 3)
}

/*
================
TestNestDeathBelowCapacityKeepsTheRunningTimer

The retail server restarts the timer only for a nest dying from full.
================
*/
func TestNestDeathBelowCapacityKeepsTheRunningTimer(t *testing.T) {
	nest := lifecycleNest(100)
	nest.MaxCount = 2
	w := newLifecycleWorld(t, lifecycleRef(1), nest)
	w.expectLive(-10000, 1)
	live := w.expectLive(0, 2)
	w.kill(0, live[0].Gid)
	w.kill(5000, live[1].Gid)
	w.expectLive(9999, 0)
	w.expectLive(10000, 1)
}

/*
================
TestBlockedOrdinaryCandidateRetriesNextCallback

In the retail server, a blocked ordinary candidate fails without touching the timer and
retries on the next hive callback.
================
*/
func TestBlockedOrdinaryCandidateRetriesNextCallback(t *testing.T) {
	nest := lifecycleNest(100)
	nest.GenerateRadius = 30
	w := newLifecycleWorld(t, lifecycleRef(1), nest)
	blocked := true
	calls := 0
	w.s.SetSpawnCollisionTest(func(from, to Spawn) MonsterSpawnMove {
		calls++
		if from.RegionID != lifecycleRegion || from.X != 100 || from.Z != 100 || from.Y != 10 {
			t.Fatalf("move test from %+v, want the nest centre", from)
		}
		if blocked {
			return MonsterSpawnMove{Result: monster.NavResultBlocked, Rest: from}
		}
		return MonsterSpawnMove{Rest: to}
	})
	w.expectLive(0, 0)
	if calls != 1 {
		t.Fatalf("initial callback made %d move tests, want one", calls)
	}
	if n := w.nest(0); n.lastMs != 0 || n.intervalMs != 10000 {
		t.Fatalf("rejected creation touched the timer: %+v", *n)
	}
	blocked = false
	w.expectLive(999, 0)
	live := w.expectLive(1000, 1)
	if live[0].Spawn.X == 100 && live[0].Spawn.Z == 100 {
		t.Fatalf("admitted candidate collapsed to the centre: %+v", live[0].Spawn)
	}
}

/*
================
TestBlockedPromotedCandidateSpawnsAtTheCentre

In the retail server, a blocked candidate keeps a promoted grade at the nest centre.
================
*/
func TestBlockedPromotedCandidateSpawnsAtTheCentre(t *testing.T) {
	nest := lifecycleNest(100)
	nest.GenerateRadius = 30
	nest.HasChampionTactics = true
	nest.ChampionGenPercentage = 100
	w := newLifecycleWorld(t, lifecycleRef(1), nest)
	w.s.SetSpawnCollisionTest(func(from, _ Spawn) MonsterSpawnMove {
		return MonsterSpawnMove{Result: monster.NavResultBlocked, Rest: from}
	})
	live := w.expectLive(0, 1)
	if live[0].Rarity()&0x0f == 0 || live[0].Spawn.X != 100 || live[0].Spawn.Z != 100 {
		t.Fatalf("promoted blocked spawn = rarity %#02x at %+v, want the centre", live[0].Rarity(), live[0].Spawn)
	}
}

/*
================
TestClippedCandidateHalvesTheNestInterval

In the retail server, a clipped candidate halves the interval (floor 1 s) and restarts the
timer.
================
*/
func TestClippedCandidateHalvesTheNestInterval(t *testing.T) {
	nest := lifecycleNest(100)
	nest.GenerateRadius = 30
	w := newLifecycleWorld(t, lifecycleRef(1), nest)
	clipped := false
	w.s.SetSpawnCollisionTest(func(from, to Spawn) MonsterSpawnMove {
		if clipped {
			return MonsterSpawnMove{Result: monster.NavResultClipped, Rest: from}
		}
		return MonsterSpawnMove{Rest: to}
	})
	live := w.expectLive(0, 1)
	w.kill(0, live[0].Gid)
	clipped = true
	w.expectLive(10000, 0)
	if n := w.nest(0); n.intervalMs != 5000 || n.lastMs != lifecycleBase.Add(10*time.Second).UnixMilli() {
		t.Fatalf("clipped creation timer = %+v, want interval 5000 restarted at +10s", *n)
	}
	clipped = false
	w.expectLive(14999, 0)
	w.expectLive(15000, 1)
}

/*
================
TestArmedNestSpawnsOnePartyMonster

In the retail server, an armed nest rolls a party monster and disarms; monster
TID4 4 draws the roll but is never promoted to a party monster. A world
without party monsters (party_strip.go) still disarms the nest on the party roll
but creates the monster at its ordinary grade.
================
*/
func TestArmedNestSpawnsOnePartyMonster(t *testing.T) {
	for _, tc := range []struct {
		name      string
		typeID4   uint8
		stripped  bool
		wantGrade uint8
		stayArmed bool
	}{
		{name: "ordinary", typeID4: 1, wantGrade: 0x10},
		{name: "quest monster", typeID4: 4, wantGrade: 0, stayArmed: true},
		{name: "world without party monsters", typeID4: 1, stripped: true, wantGrade: 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			nest := lifecycleNest(100)
			nest.PartyStripped = tc.stripped
			w := newLifecycleWorld(t, lifecycleRef(tc.typeID4), nest)
			live := w.expectLive(0, 1)
			w.kill(0, live[0].Gid)
			w.nest(0).partyArmed = true
			live = w.expectLive(10000, 1)
			if live[0].Rarity() != tc.wantGrade || w.nest(0).partyArmed != tc.stayArmed {
				t.Fatalf("grade %#02x armed=%v, want %#02x armed=%v", live[0].Rarity(), w.nest(0).partyArmed, tc.wantGrade, tc.stayArmed)
			}
			if tc.wantGrade == 0x10 && live[0].EffectiveMaxHP() != 1000 {
				t.Fatalf("party monster HP = %d, want x10", live[0].EffectiveMaxHP())
			}
		})
	}
}

/*
================
TestAuthoredPartyNestArmsAtBoot

In the retail server, a nest whose authored spawn kind is 1 starts with its
live spawn-kind byte set, so its first hatch already rolls a party monster;
the party hatch clears the byte, and later spawns are ordinary until something
arms the nest again. A kind carried without population evidence (the cap-110
families' own preserved fact) never arms a nest here.
================
*/
func TestAuthoredPartyNestArmsAtBoot(t *testing.T) {
	nest := lifecycleNest(100)
	nest.SpawnType = 1
	w := newLifecycleWorld(t, lifecycleRef(1), nest)
	live := w.expectLive(0, 1)
	if live[0].Rarity() != 0x10 || w.nest(0).partyArmed {
		t.Fatalf("first hatch rarity=%#02x armed=%v, want 0x10 disarmed", live[0].Rarity(), w.nest(0).partyArmed)
	}
	if live[0].EffectiveMaxHP() != 1000 {
		t.Fatalf("party monster HP = %d, want x10", live[0].EffectiveMaxHP())
	}
	w.kill(0, live[0].Gid)
	live = w.expectLive(10000, 1)
	if live[0].Rarity() != 0 {
		t.Fatalf("respawn rarity=%#02x, want ordinary after the one-shot arm", live[0].Rarity())
	}

	foreign := lifecycleNest(100)
	foreign.SpawnType = 1
	foreign.RetailEvidence = false
	w = newLifecycleWorld(t, lifecycleRef(1), foreign)
	live = w.expectLive(0, 1)
	if live[0].Rarity() != 0 || w.nest(0).partyArmed {
		t.Fatalf("evidence-less kind armed: rarity=%#02x armed=%v, want ordinary unarmed", live[0].Rarity(), w.nest(0).partyArmed)
	}

	w = newLifecycleWorld(t, lifecycleRef(1), lifecycleNest(100))
	live = w.expectLive(0, 1)
	if live[0].Rarity() != 0 || w.nest(0).partyArmed {
		t.Fatalf("ordinary nest armed: rarity=%#02x armed=%v", live[0].Rarity(), w.nest(0).partyArmed)
	}
}

/*
================
overwriteHiveNests
================
*/
func overwriteHiveNests(limit int, orders ...int) []monster.NestRow {
	nests := make([]monster.NestRow, len(orders))
	for i, order := range orders {
		nests[i] = lifecycleNest(float64(100 + 100*i))
		nests[i].MaxCount = 2
		nests[i].HiveKey = "hive"
		nests[i].HiveMaxCount = limit
		nests[i].HiveOrder = order
	}
	return nests
}

/*
================
TestOverwriteHiveFillsInHiveOrder

The retail server fills an overwrite hive one monster per member per callback, in
native hive order, until the shared limit.
================
*/
func TestOverwriteHiveFillsInHiveOrder(t *testing.T) {
	w := newLifecycleWorld(t, lifecycleRef(1), overwriteHiveNests(2, 2, 0, 1)...)
	live := w.expectLive(0, 2)
	for _, instance := range live {
		if instance.Nest.HiveOrder == 2 {
			t.Fatalf("hive order 2 filled before orders 0 and 1: %+v", live)
		}
	}
	if live[0].Nest.X == live[1].Nest.X {
		t.Fatalf("one member took two monsters before the others took one: %+v", live)
	}
}

/*
================
TestSingleOccupantHiveMovesToTheDrawnMember

In the retail server, a single-occupant hive dying from full draws its next location
(rand()%(n+1), the extra bucket folding onto the last member) and every
member restarts its timer.
================
*/
func TestSingleOccupantHiveMovesToTheDrawnMember(t *testing.T) {
	w := newLifecycleWorld(t, lifecycleRef(1), overwriteHiveNests(1, 1, 2, 0)...)
	live := w.expectLive(0, 1)
	if live[0].Nest.HiveOrder != 0 {
		t.Fatalf("initial occupant at hive order %d, want 0", live[0].Nest.HiveOrder)
	}
	w.s.SetRandomSource(constantWord(3)) // 3 % 4 folds onto the last member
	w.kill(2000, live[0].Gid)
	w.expectLive(11999, 0)
	live = w.expectLive(12000, 1)
	if live[0].Nest.HiveOrder != 2 {
		t.Fatalf("respawned at hive order %d, want the drawn last member", live[0].Nest.HiveOrder)
	}
}

/*
================
TestSpawnHeadingReachesTheMoverPose

In the retail server, an ordinary monster is created facing the drawn heading, and the
mover publishes it.
================
*/
func TestSpawnHeadingReachesTheMoverPose(t *testing.T) {
	w := newLifecycleWorld(t, lifecycleRef(1), lifecycleNest(100))
	live := w.expectLive(0, 1)
	fraction := float32(16384.0 / 32767.0)
	want := HeadingWordFromRadians(float64(float32(float64(fraction) * 6.2831854820251465)))
	mover := w.s.divs["division"].movers.get(live[0].Gid)
	if live[0].SpawnHeading != want || mover.Pose.Heading != want {
		t.Fatalf("heading instance=%d mover=%d, want %d", live[0].SpawnHeading, mover.Pose.Heading, want)
	}
}

/*
================
TestBetaUniqueRespawnWindow

With SRO_BETA_UNIQUE_RESPAWN on, a respawning unique nest draws its respawn
interval over 45-90 minutes instead of the row's authored seconds, while an
ordinary nest and the off setting keep the authored seconds.
================
*/
func TestBetaUniqueRespawnWindow(t *testing.T) {
	uniqueRef := lifecycleRef(1)
	uniqueRef.MonsterType = 3
	ordinaryRef := lifecycleRef(1)
	for _, tc := range []struct {
		name string
		env  string
		ref  monster.MonsterRef
		min  uint32
		max  uint32
	}{
		{"unique off", "off", uniqueRef, 10_000, 10_000},
		{"unique on", "on", uniqueRef, 45 * 60 * 1000, 90 * 60 * 1000},
		{"ordinary on", "on", ordinaryRef, 10_000, 10_000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(EnvBetaUniqueRespawn, tc.env)
			w := newLifecycleWorld(t, tc.ref, lifecycleNest(100))
			w.expectLive(0, 1)
			got := w.nest(0).intervalMs
			if got < tc.min || got > tc.max {
				t.Fatalf("intervalMs = %d, want in [%d, %d]", got, tc.min, tc.max)
			}
		})
	}
}

/*
================
TestCaveGeneralsKeepTheirRespawn

The Cave of Discipline closes after 20 minutes, so its generals keep their
authored seconds under SRO_BETA_UNIQUE_RESPAWN.
================
*/
func TestCaveGeneralsKeepTheirRespawn(t *testing.T) {
	t.Setenv(EnvBetaUniqueRespawn, "on")
	unique := lifecycleRef(1)
	unique.MonsterType = 3
	field := lifecycleNest(100)
	cave := field
	cave.WorldCode = siegedungeon.WorldCodeName
	w := newLifecycleWorld(t, unique, field)
	authored, _ := w.s.nestDelay(cave, 0)
	window, _ := w.s.nestDelay(field, 0)
	if authored != 10_000 || window < 45*60*1000 {
		t.Fatalf("the cave draws %d ms and the field %d, want the authored 10000 and the beta window", authored, window)
	}
}

/*
================
TestJanganCaveRespawnWindow

With SRO_JANGAN_CAVE_RESPAWN on, a respawning nest in the Ch'in Tomb cave
regions (32770-32775) draws its respawn interval over 1-3 seconds instead
of the authored 6-8 seconds, while the off setting, a non-cave region (the
neighbouring Donwhang Stone Cave, 32769) and a non-respawning nest keep the
authored seconds (#2719).
================
*/
func TestJanganCaveRespawnWindow(t *testing.T) {
	ordinaryRef := lifecycleRef(1)
	caveNest := lifecycleNest(100)
	caveNest.SpawnPoint.RegionID = 32774
	// The shipped cave rows' authored range (qinshi_tomb_nests.tsv).
	caveNest.RespawnDelayMinSec = 6
	caveNest.RespawnDelayMaxSec = 8
	stoneCaveNest := caveNest
	stoneCaveNest.SpawnPoint.RegionID = 32769
	noRespawnNest := caveNest
	noRespawnNest.Respawn = false
	for _, tc := range []struct {
		name string
		env  string
		nest monster.NestRow
		min  uint32
		max  uint32
	}{
		{"cave off", "off", caveNest, 6_000, 8_000},
		{"cave on", "on", caveNest, 1_000, 3_000},
		{"stone cave on", "on", stoneCaveNest, 6_000, 8_000},
		{"non-respawning cave on", "on", noRespawnNest, 6_000, 8_000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(EnvJanganCaveRespawn, tc.env)
			w := newLifecycleWorld(t, ordinaryRef, tc.nest)
			// The synthetic nest position stands on no cave floor, so the
			// spawn itself never materializes here; assert the rolled
			// interval the nest runtime starts with.
			w.s.StartDivision("division")
			got := w.nest(0).intervalMs
			if got < tc.min || got > tc.max {
				t.Fatalf("intervalMs = %d, want in [%d, %d]", got, tc.min, tc.max)
			}
		})
	}
}

/*
================
TestJanganCaveRespawnSkipsUniqueNests

A unique nest in the cave regions (the shipped rows are the tomb
guardians, Flame Master and White Snake, authored 1800-3600 seconds)
keeps its own rule: the authored seconds with only the cave flag on, and
the beta unique window when SRO_BETA_UNIQUE_RESPAWN is also on, as the
deployment enables both (#2719).
================
*/
func TestJanganCaveRespawnSkipsUniqueNests(t *testing.T) {
	uniqueRef := lifecycleRef(1)
	uniqueRef.MonsterType = 3
	caveUniqueNest := lifecycleNest(100)
	caveUniqueNest.SpawnPoint.RegionID = 32774
	caveUniqueNest.RespawnDelayMinSec = 1800
	caveUniqueNest.RespawnDelayMaxSec = 3600
	for _, tc := range []struct {
		name  string
		cave  string
		beta  string
		minMs uint32
		maxMs uint32
	}{
		{"cave only", "on", "off", 1800_000, 3600_000},
		{"cave and beta", "on", "on", 45 * 60 * 1000, 90 * 60 * 1000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(EnvJanganCaveRespawn, tc.cave)
			t.Setenv(EnvBetaUniqueRespawn, tc.beta)
			w := newLifecycleWorld(t, uniqueRef, caveUniqueNest)
			// As above, the spawn never materializes; assert the rolled
			// interval the nest runtime starts with.
			w.s.StartDivision("division")
			got := w.nest(0).intervalMs
			if got < tc.minMs || got > tc.maxMs {
				t.Fatalf("intervalMs = %d, want in [%d, %d]", got, tc.minMs, tc.maxMs)
			}
		})
	}
}
