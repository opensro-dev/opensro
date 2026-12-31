/*
===========================================================================

questmonster_test.go - scripted guardian population and lifecycle boundaries

Quest actors use the normal spawn-ground and population owners. Failed or
stale admission must not allocate identities or leak actors into another world.

===========================================================================
*/
package simulation

import (
	"math"
	"testing"
	"time"

	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestQuestGuardianUsesExactPopulationAndDoesNotRespawn
================
*/
func TestQuestGuardianUsesExactPopulationAndDoesNotRespawn(t *testing.T) {
	const code = "MOB_QT_02_PUNISHER_CLON"
	state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: code, TidWord: 0xc6, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
	}, nil))
	state.SetRandomSource(func() float64 { return 0 })
	state.StartDivision("quest")
	lease, exists := state.PopulationLease("quest", instance.Pack(1, 1))
	if !exists {
		t.Fatal("ordinary population absent")
	}
	request := QuestMonsterSpawn{Division: "quest", Population: lease, Codename: code,
		Position: Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449}, NowMs: 1000, RadiusSpan: 20}
	stale := request
	stale.Population.Generation++
	if state.SpawnQuestMonster(stale) {
		t.Fatal("stale generation spawned a guardian")
	}
	if !state.SpawnQuestMonster(request) {
		t.Fatal("valid guardian admission failed")
	}
	actors := state.MaterializedInstances("quest")
	if len(actors) != 1 || !actors[0].NestDetached || actors[0].CurrentHP != 100 || actors[0].Spawn.X != 253 {
		t.Fatal("guardian lost its reference, native pose or detached lifetime", actors)
	}
	if !state.Defeat("quest", actors[0].Gid, time.UnixMilli(1001)) {
		t.Fatal("guardian could not retire through the ordinary population owner")
	}
	state.AdvancePopulation(1000000)
	if len(state.InstancesInRegions("quest", []uint16{0x655e})) != 0 {
		t.Fatal("script guardian acquired a respawning nest")
	}
	request.Position.RegionID |= 0x8000
	if state.SpawnQuestMonster(request) {
		t.Fatal("indoor guardian admitted")
	}
}

/*
================
TestQuestMonsterLandsOnANamedCavePoint

A cave floor refuses the radius sample, but a spawn at its named point
(fixed, no radius) lands there: the temple's Haroeris in his sanctum.
================
*/
func TestQuestMonsterLandsOnANamedCavePoint(t *testing.T) {
	const code = "MOB_SD_HAROERIS"
	state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: code, TidWord: 0xc6, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
	}, nil))
	state.SetRandomSource(func() float64 { return 0.5 })
	state.StartDivision("temple")
	lease, exists := state.PopulationLease("temple", instance.Pack(1, 1))
	if !exists {
		t.Fatal("ordinary population absent")
	}
	at := Spawn{RegionID: 0x800E, X: 9919, Y: 100, Z: 24}
	gid, ok := state.SpawnQuestMonsterGID(QuestMonsterSpawn{Division: "temple", Population: lease, Codename: code,
		Position: at, FixedPosition: true, NowMs: 1000})
	if !ok {
		t.Fatal("the named cave point was refused")
	}
	actors := state.MaterializedInstances("temple")
	if len(actors) != 1 || actors[0].Gid != gid || actors[0].Spawn.RegionID != at.RegionID ||
		actors[0].Spawn.X != at.X || actors[0].Spawn.Z != at.Z {
		t.Fatalf("landed at %+v, want %+v", actors, at)
	}
	sampled := QuestMonsterSpawn{Division: "temple", Population: lease, Codename: code,
		Position: at, FixedPosition: true, NowMs: 1000, RadiusSpan: 20}
	if _, ok := state.SpawnQuestMonsterGID(sampled); ok {
		t.Fatal("a radius sample in a cave was admitted")
	}
}

/*
================
TestQuestSpawnRedrawsAPointInsideAClosedObject

A random landing point inside a tree or rock is drawn again. With none free
the monster stands on the centre, or where it was last drawn when the centre
is inside too: a used scroll still gets its monster. A redraw without ground
counts as refused. A point the quest named draws nothing.
================
*/
func TestQuestSpawnRedrawsAPointInsideAClosedObject(t *testing.T) {
	const code = "MOB_QT_CH_CHARGHOST_01"
	east := func(x float64) bool { return x > 1000 }
	offCentre := func(x float64) bool { return x != 1000 }
	everywhere := func(float64) bool { return true }
	nowhere := func(float64) bool { return false }
	land := func(radius float64, inside, groundless func(x float64) bool) (float64, int) {
		state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
			1: {RefObjID: 1, Codename: code, TidWord: 0xc6, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
		}, nil))
		// Draws: angle 0, radius 0 (east of the centre), then angle 0.5, radius 0 (west of it).
		draws := []float64{0, 0, 0.5, 0, 0.5, 0}
		next := 0
		state.SetRandomSource(func() float64 {
			value := draws[next%len(draws)]
			next++
			return value
		})
		checks := 0
		state.SetSpawnClosedObjectCheck(func(at Spawn) bool {
			checks++
			return inside(at.X)
		})
		state.SetSpawnGroundResolver(func(_ uint16, x, y, _ float64) (float64, bool) { return y, !groundless(x) })
		state.StartDivision("quest")
		lease, _ := state.PopulationLease("quest", instance.Pack(1, 1))
		if !state.SpawnQuestMonster(QuestMonsterSpawn{Division: "quest", Population: lease, Codename: code,
			Position: Spawn{RegionID: 0x655e, X: 1000, Y: 85, Z: 449}, NowMs: 1000, FixedPosition: true, RadiusMin: radius}) {
			t.Fatal("the spawn failed")
		}
		return state.MaterializedInstances("quest")[0].Spawn.X, checks
	}
	for _, c := range []struct {
		name               string
		radius             float64
		inside, groundless func(x float64) bool
		x                  float64
		checks             int
	}{
		{"a tree in the east", 90, east, nowhere, 910, 2},
		{"only the centre is free", 90, offCentre, nowhere, 1000, questSpawnAttempts + 1},
		{"nothing is free", 90, everywhere, nowhere, 910, questSpawnAttempts + 1},
		// One draw in three is east, where the check is asked.
		{"no ground in the west", 90, east, func(x float64) bool { return x < 1000 }, 1000, questSpawnAttempts/3 + 1},
		{"a named point", 0, everywhere, nowhere, 1000, 0},
	} {
		if x, checks := land(c.radius, c.inside, c.groundless); math.Abs(x-c.x) > 0.01 || checks != c.checks {
			t.Errorf("%s: landed at x %.1f after %d checks, want %.1f after %d", c.name, x, checks, c.x, c.checks)
		}
	}
}

/*
================
TestQuestMonstersLeaveOnTheirTimers

The spawn base arms the Ivy guardian's 300 s, and a quest's own timer
(Hidden Treasure 5's guardian) removes a monster the base never times.
================
*/
func TestQuestMonstersLeaveOnTheirTimers(t *testing.T) {
	const guardian, ong = "MOB_QT_02_PUNISHER_CLON", "MOB_QT_01_ONG"
	state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: guardian, TidWord: 0xc6, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
		2: {RefObjID: 2, Codename: ong, TidWord: 0xc6, MaxHP: 100, WalkSpeed: 8, RunSpeed: 20},
	}, nil))
	state.SetRandomSource(func() float64 { return 0 })
	state.StartDivision("quest")
	lease, exists := state.PopulationLease("quest", instance.Pack(1, 1))
	if !exists {
		t.Fatal("ordinary population absent")
	}
	at := Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449}
	if !state.SpawnQuestMonster(QuestMonsterSpawn{Division: "quest", Population: lease, Codename: guardian,
		Position: at, NowMs: 1000, RadiusSpan: 20}) {
		t.Fatal("guardian admission failed")
	}
	if !state.SpawnQuestMonster(QuestMonsterSpawn{Division: "quest", Population: lease, Codename: ong,
		Position: at, NowMs: 2000, RadiusMin: 20, RadiusSpan: 80, LifetimeMs: 300000}) {
		t.Fatal("treasure guardian admission failed")
	}
	if left := state.ExpireMonsterLifetimes(300999); left != 0 {
		t.Fatalf("%d quest monsters left before their timers", left)
	}
	if left := state.ExpireMonsterLifetimes(301000); left != 1 {
		t.Fatalf("the Ivy guardian's spawn-base timer removed %d monsters", left)
	}
	if left := state.ExpireMonsterLifetimes(302000); left != 1 {
		t.Fatalf("the quest timer removed %d monsters", left)
	}
	if len(state.MaterializedInstances("quest")) != 0 {
		t.Fatal("a timed quest monster stayed in the world")
	}
}

/*
================
TestQuestMonsterRarityOverride

A spawn naming a grade lands at that grade (the party summon scroll's
grade 7), at the full health that grade gives; without one the
reference's own grade stands.
================
*/
func TestQuestMonsterRarityOverride(t *testing.T) {
	const code = "MOB_KK_YETI"
	state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: code, TidWord: 0xc6, MaxHP: 7059, WalkSpeed: 8, RunSpeed: 20},
	}, nil))
	state.SetRandomSource(func() float64 { return 0 })
	state.StartDivision("quest")
	lease, _ := state.PopulationLease("quest", instance.Pack(1, 1))
	request := QuestMonsterSpawn{Division: "quest", Population: lease, Codename: code,
		Position: Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449}, NowMs: 1000, RadiusMin: 20, RadiusSpan: 80, LifetimeMs: 300000}
	if !state.SpawnQuestMonster(request) {
		t.Fatal("plain spawn refused")
	}
	request.Rarity, request.HasRarity = 7, true
	if !state.SpawnQuestMonster(request) {
		t.Fatal("graded spawn refused")
	}
	grades := map[uint8]int{}
	for _, actor := range state.MaterializedInstances("quest") {
		grades[actor.Rarity()]++
	}
	if grades[0] != 1 || grades[7] != 1 {
		t.Fatalf("grades %v, want one plain and one grade 7", grades)
	}
	for _, actor := range state.MaterializedInstances("quest") {
		if actor.CurrentHP != actor.EffectiveMaxHP() || (actor.Rarity() == 7 && actor.CurrentHP != 7059*30) {
			t.Fatalf("grade %d spawned at %d of %d HP, want full", actor.Rarity(), actor.CurrentHP, actor.EffectiveMaxHP())
		}
	}
}

/*
================
TestSpawnRingsPickTheirThirdByTheRoll

The v1.188 rings on a radius of 51: the event spawner's roll (rand() %
101) below 50 lands in the outer third, 50 to 79 in the middle, 80 to 100
in the inner third; the factory's cuts are 70 and 90. The fraction
places the point inside its third.
================
*/
func TestSpawnRingsPickTheirThirdByTheRoll(t *testing.T) {
	const radius = 51
	cases := []struct {
		ring           SpawnRing
		band, fraction uint32
		want           float64
	}{
		{ring: EventSpawnerRing(radius), band: 0, fraction: 0, want: 34},
		{ring: EventSpawnerRing(radius), band: 49, fraction: nativeRandomMaximum, want: 51},
		{ring: EventSpawnerRing(radius), band: 50, fraction: 0, want: 17},
		{ring: EventSpawnerRing(radius), band: 79, fraction: 0, want: 17},
		{ring: EventSpawnerRing(radius), band: 80, fraction: 0, want: 0},
		{ring: EventSpawnerRing(radius), band: 100, fraction: nativeRandomMaximum, want: 17},
		{ring: EventSpawnerRing(radius), band: 101, fraction: 0, want: 34},
		{ring: FactoryRing(radius), band: 69, fraction: 0, want: 34},
		{ring: FactoryRing(radius), band: 70, fraction: 0, want: 17},
		{ring: FactoryRing(radius), band: 89, fraction: nativeRandomMaximum, want: 34},
		{ring: FactoryRing(radius), band: 90, fraction: 0, want: 0},
	}
	for _, c := range cases {
		if got := c.ring.distance(c.band, c.fraction); math.Abs(got-c.want) > 1e-4 {
			t.Errorf("cuts %d/%d band %d fraction %d: %f, want %f", c.ring.OuterCut, c.ring.InnerCut, c.band, c.fraction, got, c.want)
		}
	}
}

/*
================
TestHwanSoldierAttacksAnOrdinaryPlayer

The Blue Berserk trial's soldier shares its model with a fortress guard. It
takes a player in its sight, not only a siege enemy, so standing still does
not pass the trial.
================
*/
func TestHwanSoldierAttacksAnOrdinaryPlayer(t *testing.T) {
	const (
		code   = "MOB_QT_CH_SOLDIER_01_2"
		inside = 100
		beyond = 140
	)
	state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: code, OriginalCodename: "COS_GUARD_CH_BOW_02_001", TidWord: 0xc6, MaxHP: 100, WalkSpeed: 40, RunSpeed: 75},
	}, nil))
	state.SetRandomSource(func() float64 { return 0 })
	state.StartDivision("quest")
	lease, _ := state.PopulationLease("quest", instance.Pack(1, 1))
	at := Spawn{RegionID: monsterTestRegion, X: 1000, Z: 1000}
	if !state.SpawnQuestMonster(QuestMonsterSpawn{Division: "quest", Population: lease, Codename: code, Position: at, FixedPosition: true, NowMs: 1000}) {
		t.Fatal("the soldier did not spawn")
	}
	soldier := state.MaterializedInstances("quest")[0]
	tactics := monster.ResolveTactics(&soldier)
	if !tactics.Aggressive {
		t.Fatal("the soldier is passive")
	}
	from := monster.Pose{RegionID: at.RegionID, X: at.X, Z: at.Z}
	for distance, want := range map[float64]bool{inside: true, beyond: false} {
		players := []playerPose{{Gid: 1, Pose: Spawn{RegionID: monsterTestRegion, X: at.X + distance, Z: at.Z}}}
		if _, got := nearestEligiblePlayer(&soldier, from, players, tactics.SightRange, nil); got != want {
			t.Errorf("a player %v away: taken %v, want %v", distance, got, want)
		}
	}
}
