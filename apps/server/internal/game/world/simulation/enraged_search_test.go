/*
===========================================================================

enraged_search_test.go - where an Enraged unique may be placed (F15)

The search draws around open-world nests and keeps only a point the
geometry admits: outdoor, not a safe zone, not forbidden, grounded, not
inside a closed object, and with a leash circle clear of forbidden ground. Its cost is bounded by the
attempts; an inadmissible world yields no point, never a forced one.

===========================================================================
*/
package simulation

import (
	"math/rand/v2"
	"sync"
	"testing"
	"time"

	"opensro.online/server/internal/game/world/monster"
)

const (
	// searchTestSafeRegion is an outdoor region the combat table marks
	// safe (the first one the table names).
	searchTestSafeRegion = 0x555a
	// searchTestAttempts is the bound the tests search with.
	searchTestAttempts = 20
	// enragedConcurrentSpawns is how many spawns race for one point.
	enragedConcurrentSpawns = 4
)

/*
================
searchTestState

One ordinary monster's nest at (1000, 1000) of region, as the only
anchor.
================
*/
func searchTestState(t *testing.T, region uint16) *MonsterState {
	t.Helper()
	state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		enragedTestOrdinary: {RefObjID: enragedTestOrdinary, Codename: "MOB_CH_MANGNYANG", TidWord: 0xc6, MaxHP: 54},
	}, []monster.NestRow{{SpawnPoint: monster.SpawnPoint{RefObjID: enragedTestOrdinary, RegionID: region, X: 1000, Y: 20, Z: 1000}, MaxCount: 1}}))
	state.SetRandomSource(func() float64 { return 0.5 })
	state.SetTimeSource(func() time.Time { return time.UnixMilli(10000) })
	state.StartDivision(enragedTestDivision)
	return state
}

/*
================
searchRequest
================
*/
func searchRequest(leash float64, forbidden func(monster.Pose) bool) EnragedSearch {
	return EnragedSearch{Division: enragedTestDivision, LeashUnits: leash,
		Attempts: searchTestAttempts, Forbidden: forbidden}
}

/*
================
TestEnragedSearchFindsAdmittedGround
================
*/
func TestEnragedSearchFindsAdmittedGround(t *testing.T) {
	state := searchTestState(t, monsterTestRegion)
	at, ok := state.SearchEnraged(searchRequest(100, nil))
	if !ok || at.RegionID != monsterTestRegion || WorldDistance2D(at, Spawn{RegionID: monsterTestRegion, X: 1000, Z: 1000}) > enragedAnchorScatter {
		t.Fatalf("search = %+v, %v", at, ok)
	}
}

/*
================
TestEnragedSearchRefusesSafeZonesAndForbiddenGround

A nest in a safe-zone region, forbidden ground everywhere, ground the
surface sampler refuses, a closed object and ground nobody can walk to
each leave no point.
================
*/
func TestEnragedSearchRefusesSafeZonesAndForbiddenGround(t *testing.T) {
	if !SafeZoneRegion(searchTestSafeRegion) {
		t.Fatalf("region %#x is no longer a safe zone in the combat table", searchTestSafeRegion)
	}
	if _, ok := searchTestState(t, searchTestSafeRegion).SearchEnraged(searchRequest(100, nil)); ok {
		t.Fatal("a point was drawn in a safe zone")
	}
	state := searchTestState(t, monsterTestRegion)
	if _, ok := state.SearchEnraged(searchRequest(100, func(monster.Pose) bool { return true })); ok {
		t.Fatal("a point was drawn on forbidden ground")
	}
	state.SetSpawnGroundResolver(func(uint16, float64, float64, float64) (float64, bool) { return 0, false })
	if _, ok := state.SearchEnraged(searchRequest(100, nil)); ok {
		t.Fatal("a point the surface sampler refuses was drawn")
	}
	closed := searchTestState(t, monsterTestRegion)
	closed.SetSpawnClosedObjectCheck(func(Spawn) bool { return true })
	if _, ok := closed.SearchEnraged(searchRequest(100, nil)); ok {
		t.Fatal("a point inside a closed object was drawn")
	}
	hilltop := searchRequest(100, nil)
	hilltop.Reachable = func(Spawn) bool { return false }
	if _, ok := searchTestState(t, monsterTestRegion).SearchEnraged(hilltop); ok {
		t.Fatal("a point nobody can walk to was drawn")
	}
}

/*
================
TestEnragedSearchKeepsTheLeashCircleClear

Forbidden ground past 100 units east of the nest; the draw lands 50
units west of it (the fixed roll): a 100-unit leash circle stays clear,
a 200-unit one reaches in.
================
*/
func TestEnragedSearchKeepsTheLeashCircleClear(t *testing.T) {
	town := func(pose monster.Pose) bool { return pose.RegionID == monsterTestRegion && pose.X > 1100 }
	state := searchTestState(t, monsterTestRegion)
	if _, ok := state.SearchEnraged(searchRequest(100, town)); !ok {
		t.Fatal("a leash circle clear of the town was refused")
	}
	if _, ok := state.SearchEnraged(searchRequest(200, town)); ok {
		t.Fatal("a leash circle reaching into the town was admitted")
	}
}

/*
================
TestEnragedUniquesMayShareTheirGround

Phase 3.3 dropped the separation: a living Enraged unique by the only
nest leaves the search its points, and spawns asked at once at one
point (two waves' Tiger Girls) are each placed under the lock with
their own gid.
================
*/
func TestEnragedUniquesMayShareTheirGround(t *testing.T) {
	state, lease := enragedTestState(t, 22)
	spawn := EnragedSpawn{Division: enragedTestDivision, Population: lease, RefObjID: enragedTestVariant,
		At: Spawn{RegionID: monsterTestRegion, X: 500, Y: 20, Z: 500}, NowMs: 10000}
	if _, ok := state.SpawnEnraged(spawn); !ok {
		t.Fatal("the Enraged spawn was refused")
	}
	if _, found := state.SearchEnraged(searchRequest(0, nil)); !found {
		t.Fatal("a living unique still kept the search off its ground")
	}
	gids := make(chan uint32, enragedConcurrentSpawns)
	var group sync.WaitGroup
	for range enragedConcurrentSpawns {
		group.Go(func() {
			gid, _ := state.SpawnEnraged(spawn)
			gids <- gid
		})
	}
	group.Wait()
	close(gids)
	seen := map[uint32]bool{}
	for gid := range gids {
		if gid == 0 || seen[gid] {
			t.Fatalf("a concurrent spawn was refused or shared gid %d", gid)
		}
		seen[gid] = true
	}
}

/*
================
TestEnragedSearchCostIsBounded

Every attempt asks the forbidden ground at most once for the point and
once per leash probe: the attempt bound caps the work.
================
*/
func TestEnragedSearchCostIsBounded(t *testing.T) {
	state := searchTestState(t, monsterTestRegion)
	asked := 0
	request := searchRequest(100, func(monster.Pose) bool {
		asked++
		return true
	})
	if _, ok := state.SearchEnraged(request); ok {
		t.Fatal("a point was drawn on forbidden ground")
	}
	if asked == 0 || asked > searchTestAttempts*(1+enragedLeashProbes) {
		t.Fatalf("%d checks for %d attempts", asked, searchTestAttempts)
	}
	if _, ok := state.SearchEnraged(EnragedSearch{Division: enragedTestDivision, Attempts: 0}); ok {
		t.Fatal("a search with no attempt found a point")
	}
}

/*
================
TestEnragedSearchReusesTheNamedSpawnPoints

Owner, 2026-12-13: a hunt naming spawn points draws around the native
nests of those uniques alone (a unique's own nest included), never
around the ordinary nest; two rows at one point count as one point, and
a codename without a nest yields none.
================
*/
func TestEnragedSearchReusesTheNamedSpawnPoints(t *testing.T) {
	unique := monster.MonsterRef{RefObjID: enragedTestBase, Codename: "MOB_CH_TIGERWOMAN", TidWord: 0xc6, MonsterType: 3, MaxHP: 1000}
	ordinary := monster.MonsterRef{RefObjID: enragedTestOrdinary, Codename: "MOB_CH_MANGNYANG", TidWord: 0xc6, MaxHP: 54}
	nest := func(ref uint32, x float64) monster.NestRow {
		return monster.NestRow{SpawnPoint: monster.SpawnPoint{RefObjID: ref, RegionID: monsterTestRegion, X: x, Y: 20, Z: 1000}, MaxCount: 1}
	}
	state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{enragedTestBase: unique, enragedTestOrdinary: ordinary},
		[]monster.NestRow{nest(enragedTestOrdinary, 300), nest(enragedTestBase, 1500), nest(enragedTestBase, 1520)}))
	state.SetRandomSource(func() float64 { return 0.5 })
	state.SetTimeSource(func() time.Time { return time.UnixMilli(10000) })
	state.StartDivision(enragedTestDivision)
	if points := state.EnragedSpawnPoints([]string{unique.Codename}); len(points) != 1 || points[0].X != 1500 {
		t.Fatalf("spawn points = %+v, want the one point at x 1500", points)
	}
	if points := state.EnragedSpawnPoints([]string{"MOB_CH_UNKNOWN"}); len(points) != 0 {
		t.Fatalf("an unknown codename has spawn points %+v", points)
	}
	request := searchRequest(100, nil)
	request.SpawnPoints = []string{unique.Codename}
	at, ok := state.SearchEnraged(request)
	if !ok || WorldDistance2D(at, Spawn{RegionID: monsterTestRegion, X: 1500, Z: 1000}) > enragedAnchorScatter {
		t.Fatalf("search = %+v, %v, want a point near the unique's nest", at, ok)
	}
	request.SpawnPoints = []string{"MOB_CH_UNKNOWN"}
	if at, ok := state.SearchEnraged(request); ok {
		t.Fatalf("a search without a spawn point placed one at %+v", at)
	}
}

/*
================
groundTestState

Two ordinary codenames and a unique, their nests in monsterTestRegion
(xs of each codename), and one ordinary nest in the next region; the
random source is seeded so draws vary.
================
*/
func groundTestState(t *testing.T, many, few []float64) *MonsterState {
	t.Helper()
	refs := map[uint32]monster.MonsterRef{
		enragedTestBase:         {RefObjID: enragedTestBase, Codename: "MOB_CH_TIGERWOMAN", TidWord: 0xc6, MonsterType: 3, MaxHP: 1000},
		enragedTestOrdinary:     {RefObjID: enragedTestOrdinary, Codename: "MOB_CH_MANGNYANG", TidWord: 0xc6, MaxHP: 54},
		enragedTestOrdinary + 1: {RefObjID: enragedTestOrdinary + 1, Codename: "MOB_CH_BIGEYEGHOST", TidWord: 0xc6, MaxHP: 54},
	}
	nest := func(ref uint32, region uint16, x float64) monster.NestRow {
		return monster.NestRow{SpawnPoint: monster.SpawnPoint{RefObjID: ref, RegionID: region, X: x, Y: 20, Z: 1000}, MaxCount: 1}
	}
	nests := []monster.NestRow{nest(enragedTestBase, monsterTestRegion, 900), nest(enragedTestOrdinary, monsterTestRegion+1, 900)}
	for _, x := range many {
		nests = append(nests, nest(enragedTestOrdinary, monsterTestRegion, x))
	}
	for _, x := range few {
		nests = append(nests, nest(enragedTestOrdinary+1, monsterTestRegion, x))
	}
	state := NewMonsterState(monster.TemplateFromParts(refs, nests))
	random := rand.New(rand.NewPCG(1, 2))
	state.SetRandomSource(random.Float64)
	state.SetTimeSource(func() time.Time { return time.UnixMilli(10000) })
	state.StartDivision(enragedTestDivision)
	return state
}

/*
================
TestEnragedGroundsKeepTheFieldsNests

A ground is an ordinary codename with its nests inside the regions:
no unique, no nest of another region, codenames in order.
================
*/
func TestEnragedGroundsKeepTheFieldsNests(t *testing.T) {
	state := groundTestState(t, []float64{300, 500}, []float64{1500})
	grounds := state.EnragedGrounds(map[uint16]bool{monsterTestRegion: true})
	if len(grounds) != 2 || grounds[0].Codename != "MOB_CH_BIGEYEGHOST" || grounds[1].Codename != "MOB_CH_MANGNYANG" {
		t.Fatalf("grounds = %+v", grounds)
	}
	if len(grounds[0].Nests) != 1 || len(grounds[1].Nests) != 2 {
		t.Fatalf("ground nests = %d, %d; want 1, 2", len(grounds[0].Nests), len(grounds[1].Nests))
	}
	if got := state.EnragedGrounds(map[uint16]bool{monsterTestRegion + 2: true}); len(got) != 0 {
		t.Fatalf("a region without nests has grounds %+v", got)
	}
}

/*
================
TestEnragedGroundDrawIsPerCodename

A codename with fifty nests is drawn about as often as one with a
single nest, and the search names the ground whose nest anchored it.
================
*/
func TestEnragedGroundDrawIsPerCodename(t *testing.T) {
	var many []float64
	for i := range 50 {
		many = append(many, float64(300+i*20))
	}
	state := groundTestState(t, many, []float64{1500})
	request := searchRequest(100, nil)
	request.Grounds = state.EnragedGrounds(map[uint16]bool{monsterTestRegion: true})
	few, found := 0, 0
	for range 400 {
		at, ground, ok := state.SearchEnragedGround(request)
		if !ok {
			continue
		}
		found++
		if ground == "MOB_CH_BIGEYEGHOST" {
			few++
			if WorldDistance2D(at, Spawn{RegionID: monsterTestRegion, X: 1500, Z: 1000}) > enragedAnchorScatter {
				t.Fatalf("a %s point at %+v is not around its nest", ground, at)
			}
		}
	}
	if found < 200 || few*4 < found {
		t.Fatalf("the one-nest ground won %d of %d searches; want at least a quarter", few, found)
	}
	if _, ground, ok := state.SearchEnragedGround(searchRequest(100, nil)); ok && ground != "" {
		t.Fatalf("a search without grounds named %q", ground)
	}
}
