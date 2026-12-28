/*
===========================================================================

areabroadphase_test.go - the broad phase admits what the full walk admitted

The broad phase (areabroadphase.go) may only shrink the set of players
an area strike weighs, never change which it admits. These tests place
a crowd across neighbouring regions, some walking between them, and
check that every present player within reach of a centre reaches the
judge, and that the admitted candidates equal the full walk's. The
benchmark is the live shape: 220 players in a division, four beside the
caster. Run:

	go test -run xxx -bench AreaBroadPhase -benchmem ./internal/game/action/

===========================================================================
*/
package action

import (
	"slices"
	"sort"
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// broadPhaseCrowd is the live division's head count (capture 2026-12-04).
	broadPhaseCrowd = 220
	// broadPhaseNear is how many of the crowd stand beside the caster.
	broadPhaseNear = 4
	// broadPhaseRegionSpread is how many regions east of the caster's
	// the crowd scatters over.
	broadPhaseRegionSpread = 6
	// broadPhaseRegionSize is the side of one outdoor region.
	broadPhaseRegionSize = 1920
	// broadPhaseStride is how far a walking victim's segment starts from
	// its goal on each axis at most: one click of ground travel.
	broadPhaseStride = 400
	// broadPhaseSeed seeds the crowd's deterministic placement.
	broadPhaseSeed = 0x2545F491
	// broadPhaseReach is an area skill's ordinary reach.
	broadPhaseReach = 50
	// broadPhaseFirstPet is the first object ID of the crowd's companions.
	broadPhaseFirstPet = 70000
)

/*
================
broadPhaseRandom

A small deterministic generator (xorshift32): the placement must be
the same every run.
================
*/
type broadPhaseRandom uint32

func (r *broadPhaseRandom) next(limit int) int {
	x := uint32(*r)
	x ^= x << 13
	x ^= x >> 17
	x ^= x << 5
	*r = broadPhaseRandom(x)
	return int(x % uint32(limit))
}

/*
================
broadPhaseSpawn

A position in the region east of the caster's by offset.
================
*/
func broadPhaseSpawn(r *broadPhaseRandom, offset int) simulation.Spawn {
	return simulation.Spawn{RegionID: pvpRegion + uint16(offset), Y: 20,
		X: float64(r.next(broadPhaseRegionSize)), Z: float64(r.next(broadPhaseRegionSize))}
}

/*
================
placeBroadPhaseCrowd

Stand the first near victims beside the caster (960, 458 in its
region) and scatter the rest. Every third scattered victim walks a
segment of up to broadPhaseStride per axis, crossing cell and region
edges the index must cover; the last walks from another region, too
far to file, so the unbounded set is in play.
================
*/
func placeBroadPhaseCrowd(rt *Runtime, victims []*enterworld.Character, near int, now int64) {
	r := broadPhaseRandom(broadPhaseSeed)
	for i, victim := range victims {
		goal := broadPhaseSpawn(&r, r.next(broadPhaseRegionSpread))
		var segment *simulation.MoveSegment
		if i < near {
			goal = simulation.Spawn{RegionID: pvpRegion, X: 960 + float64(i*10), Y: 20, Z: 458}
		} else if i%3 == 0 {
			from := goal
			from.X += float64(r.next(2*broadPhaseStride) - broadPhaseStride)
			from.Z += float64(r.next(2*broadPhaseStride) - broadPhaseStride)
			segment = &simulation.MoveSegment{From: from, StartedAtMs: now - 1000, ArrivesAtMs: now + 1000}
		}
		if i == len(victims)-1 {
			segment = &simulation.MoveSegment{From: broadPhaseSpawn(&r, broadPhaseRegionSpread*8),
				StartedAtMs: now - 1000, ArrivesAtMs: now + 1000}
		}
		rt.Worlds.Update(simulation.WorldKey(testDivision, victim.Name), func() simulation.WorldState { return simulation.SeedWorldState(victim) },
			func(w *simulation.WorldState) {
				w.Spawn, w.MoveSegment, w.SpawnSet = goal, segment, true
			})
	}
}

/*
================
broadPhaseLookup

The crowd's character source, indexed by name and ID as the store's is
(data/store/character_lookup.go): the static source's linear scans
would measure the fixture, not the walk.
================
*/
type broadPhaseLookup struct {
	enterworld.StaticCharacterSource
	names map[string]*enterworld.Character
	ids   map[int64]*enterworld.Character
}

func (l broadPhaseLookup) CharacterByName(_, name string) *enterworld.Character {
	return l.names[strings.ToLower(name)]
}

func (l broadPhaseLookup) CharacterByID(_ string, id int64) *enterworld.Character {
	return l.ids[id]
}

/*
================
broadPhaseRuntime

The crowd fixture: count victims placed by placeBroadPhaseCrowd, behind
an indexed character source.
================
*/
func broadPhaseRuntime(tb testing.TB, count, near int) (*Runtime, *enterworld.Character, []*enterworld.Character, int64) {
	tb.Helper()
	rt, attacker, victims, now := targetSnapshotBenchRuntime(tb, count, 100)
	deps := rt.deps.(*enterworld.Deps)
	static := deps.Characters.(enterworld.StaticCharacterSource)
	lookup := broadPhaseLookup{StaticCharacterSource: static,
		names: map[string]*enterworld.Character{}, ids: map[int64]*enterworld.Character{}}
	for _, c := range static[testDivision] {
		lookup.names[strings.ToLower(c.Name)], lookup.ids[c.ID] = c, c
	}
	deps.Characters = lookup
	placeBroadPhaseCrowd(rt, victims, near, now)
	return rt, attacker, victims, now
}

/*
================
areaFullWalk

The walk before the broad phase: every present player of the
division, judged one by one.
================
*/
func areaFullWalk(rt *Runtime, q areaQuery) []areaCandidate {
	var out []areaCandidate
	var scratch areaPlayerScratch
	for _, present := range rt.PopulationPlayers(q.division, q.now) {
		out = rt.appendAreaPlayer(out, &q, present, &scratch)
	}
	return out
}

/*
================
candidateGIDs
================
*/
func candidateGIDs(candidates []areaCandidate) []uint32 {
	gids := make([]uint32, 0, len(candidates))
	for _, candidate := range candidates {
		gids = append(gids, candidate.target.gid)
	}
	sort.Slice(gids, func(i, j int) bool { return gids[i] < gids[j] })
	return gids
}

/*
================
broadPhaseQuery

An area of reach at every centre the test probes: each victim's live
position and the caster's.
================
*/
func broadPhaseQuery(rt *Runtime, attacker *enterworld.Character, center simulation.Spawn, reach float64, now int64) areaQuery {
	skill := enterworld.SkillRow{Attack: enterworld.SkillAttack{Present: true}}
	return areaQuery{selects: areaSelectHostile, division: testDivision, caster: attacker, skill: skill,
		center: center, reach: reach, now: now}
}

/*
================
TestAreaBroadPhaseHoldsEveryPlayerInReach

Every present player but the caster (whom the judge always refuses)
whose live position lies within reach plus the pad of a centre is
handed to the judge, at every victim's position and at
reaches from a melee swing to past one region.
================
*/
func TestAreaBroadPhaseHoldsEveryPlayerInReach(t *testing.T) {
	rt, attacker, victims, now := broadPhaseRuntime(t, broadPhaseCrowd, broadPhaseNear)
	for _, reach := range []float64{broadPhaseReach, 600, 2500} {
		for _, victim := range victims {
			center := rt.liveSpawn(simulation.WorldKey(testDivision, victim.Name), victim, now)
			q := broadPhaseQuery(rt, attacker, center, reach, now)
			assertBroadPhaseHolds(t, rt, q)
		}
	}
}

/*
================
assertBroadPhaseHolds
================
*/
func assertBroadPhaseHolds(t *testing.T, rt *Runtime, q areaQuery) {
	t.Helper()
	held := map[uint32]bool{}
	for _, present := range rt.areaPresentPlayers(q) {
		held[present.GID] = true
	}
	caster := enterworld.ObjectIDForCharacter(q.caster)
	for _, present := range rt.PopulationPlayers(q.division, q.now) {
		if present.GID == caster || !worldgeom.SamePlane(present.Spawn.RegionID, q.center.RegionID) ||
			areaDistance(q.center, present.Spawn) > q.reach+areaBroadPhasePad {
			continue
		}
		if !held[present.GID] {
			t.Fatalf("player %d at %+v within %.0f of %+v is missing from the broad phase", present.GID, present.Spawn, q.reach, q.center)
		}
	}
}

/*
================
TestAreaBroadPhaseAdmitsWhatTheFullWalkAdmitted

The candidates of every probe equal the full walk's.
================
*/
func TestAreaBroadPhaseAdmitsWhatTheFullWalkAdmitted(t *testing.T) {
	rt, attacker, victims, now := broadPhaseRuntime(t, broadPhaseCrowd, broadPhaseNear)
	admitted := 0
	for _, victim := range victims {
		center := rt.liveSpawn(simulation.WorldKey(testDivision, victim.Name), victim, now)
		q := broadPhaseQuery(rt, attacker, center, broadPhaseReach, now)
		got, want := candidateGIDs(rt.areaPlayerCandidates(q)), candidateGIDs(areaFullWalk(rt, q))
		if len(got) != len(want) {
			t.Fatalf("at %+v the broad phase admitted %v, the full walk %v", center, got, want)
		}
		for i := range got {
			if got[i] != want[i] {
				t.Fatalf("at %+v the broad phase admitted %v, the full walk %v", center, got, want)
			}
		}
		admitted += len(want)
	}
	if admitted == 0 {
		t.Fatal("no probe admitted anyone: the test proves nothing")
	}
}

/*
================
TestEmptyAreaSkipsPlayerRead

The caster alone cannot be a victim. No player read should be needed.
================
*/
func TestEmptyAreaSkipsPlayerRead(t *testing.T) {
	rt, attacker, _, now := broadPhaseRuntime(t, 0, 0)
	center := rt.liveSpawn(simulation.WorldKey(testDivision, attacker.Name), attacker, now)
	q := broadPhaseQuery(rt, attacker, center, broadPhaseReach, now)
	rt.deps.(*enterworld.Deps).ReadCharacter = func(_ string, _ func()) {
		t.Fatal("empty area entered the character read door")
	}
	if got := rt.areaCandidates(q); len(got) != 0 {
		t.Fatalf("empty area selected %d targets", len(got))
	}
}

/*
================
rosterOnly

The fixture's dependencies without their index by name, so the scan takes
the stored roster.
================
*/
type rosterOnly struct{ Dependencies }

/*
================
placeAreaMonster

One monster in the caster's region, for the crowd to share a world with.
================
*/
func placeAreaMonster(rt *Runtime) {
	ref := monster.MonsterRef{RefObjID: 1933, TidWord: 0x00c6, Codename: "MOB_CH_MANGNYANG", Level: 1, MaxHP: 1000, BodyRadius: 6}
	nest := monster.NestRow{SpawnPoint: monster.SpawnPoint{RefObjID: ref.RefObjID, RegionID: pvpRegion, X: 960, Y: 20, Z: 458},
		RetailEvidence: true, MaxCount: 1}
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{ref.RefObjID: ref}, []monster.NestRow{nest}))
	rt.Monsters.StartDivision(testDivision)
	rt.Monsters.AdvancePopulation(rt.Monsters.CurrentTimeMillis())
}

/*
================
monsterAreaGIDs

The object IDs of the candidates that stand within reach of the centre, in
the order the scan gave them.
================
*/
func monsterAreaGIDs(rt *Runtime, center simulation.Spawn, reach float64, now int64) []uint32 {
	in := monsterStrikeInput{division: testDivision, now: now, instance: rt.Monsters.InstancesInRegions(testDivision, []uint16{pvpRegion})[0]}
	var gids []uint32
	for _, victim := range rt.monsterAreaCandidates(in, center, reach) {
		if worldgeom.SamePlane(victim.pose.RegionID, center.RegionID) && areaDistance(center, victim.pose) <= reach+victim.radius {
			gids = append(gids, victim.gid)
		}
	}
	return gids
}

/*
================
TestMonsterAreaBroadPhaseAdmitsWhatTheFullWalkAdmitted

A monster's area holds the same players in the same order whether the
index or the stored roster supplies them.
================
*/
func TestMonsterAreaBroadPhaseAdmitsWhatTheFullWalkAdmitted(t *testing.T) {
	rt, _, victims, now := broadPhaseRuntime(t, broadPhaseCrowd, broadPhaseNear)
	placeAreaMonster(rt)
	deps, admitted := rt.deps, 0
	for _, victim := range victims {
		center := rt.liveSpawn(simulation.WorldKey(testDivision, victim.Name), victim, now)
		for _, reach := range []float64{broadPhaseReach, 600} {
			got := monsterAreaGIDs(rt, center, reach, now)
			rt.deps = rosterOnly{deps}
			want := monsterAreaGIDs(rt, center, reach, now)
			rt.deps = deps
			if !slices.Equal(got, want) {
				t.Fatalf("within %.0f of %+v the index admitted %v, the roster %v", reach, center, got, want)
			}
			admitted += len(want)
		}
	}
	if admitted == 0 {
		t.Fatal("no probe admitted anyone: the test proves nothing")
	}
}

/*
================
TestMonsterAreaLeavesTheLoggedOutAlone

A character that logged out beside a monster keeps its saved place there.
It is no victim, with the index or without.
================
*/
func TestMonsterAreaLeavesTheLoggedOutAlone(t *testing.T) {
	rt, _, victims, now := broadPhaseRuntime(t, broadPhaseNear, broadPhaseNear)
	placeAreaMonster(rt)
	gone := victims[0]
	center := rt.liveSpawn(simulation.WorldKey(testDivision, gone.Name), gone, now)
	deps := rt.deps
	online := func(string, string) bool { return true }
	loggedOut := func(_, name string) bool { return name != gone.Name }
	for _, c := range []struct {
		name    string
		deps    Dependencies
		present func(string, string) bool
		want    bool
	}{{"online, indexed", deps, online, true}, {"logged out, indexed", deps, loggedOut, false},
		{"online, roster", rosterOnly{deps}, online, true}, {"logged out, roster", rosterOnly{deps}, loggedOut, false}} {
		rt.deps, rt.RewardActorPresent = c.deps, c.present
		got := slices.Contains(monsterAreaGIDs(rt, center, broadPhaseReach, now), enterworld.ObjectIDForCharacter(gone))
		if got != c.want {
			t.Fatalf("%s: victim %t, want %t", c.name, got, c.want)
		}
	}
}

/*
================
TestAreaBroadPhaseFollowsAMove

A player who walks away leaves the caster's broad phase, and one who
walks in joins it: the store's commits keep the index.
================
*/
func TestAreaBroadPhaseFollowsAMove(t *testing.T) {
	rt, attacker, victims, now := targetSnapshotBenchRuntime(t, 2, 100)
	center := rt.liveSpawn(simulation.WorldKey(testDivision, attacker.Name), attacker, now)
	q := broadPhaseQuery(rt, attacker, center, broadPhaseReach, now)
	far := simulation.Spawn{RegionID: pvpRegion + broadPhaseRegionSpread, X: 960, Y: 20, Z: 458}
	moveVictim(rt, victims[0], func(w *simulation.WorldState) { w.Spawn = far })
	if got := len(rt.areaPresentPlayers(q)); got != 1 {
		t.Fatalf("after one victim left, the broad phase holds %d players, want the other victim", got)
	}
	moveVictim(rt, victims[0], func(w *simulation.WorldState) { w.Spawn = center })
	if got := len(rt.areaPresentPlayers(q)); got != 2 {
		t.Fatalf("after the victim came back, the broad phase holds %d players, want both victims", got)
	}
}

/*
================
moveVictim
================
*/
func moveVictim(rt *Runtime, victim *enterworld.Character, move func(*simulation.WorldState)) {
	rt.Worlds.Update(simulation.WorldKey(testDivision, victim.Name), func() simulation.WorldState { return simulation.SeedWorldState(victim) }, move)
}

/*
================
crowdCompanions

One walking companion for each of the crowd, on its own path: the owner's
place says nothing about the companion's.
================
*/
func crowdCompanions(rt *Runtime, victims []*enterworld.Character, now int64) {
	r := broadPhaseRandom(broadPhaseSeed)
	open := func(_, to simulation.Spawn) (simulation.Spawn, *simulation.MoveError) { return to, nil }
	rt.petSessions = make(map[petOwnerKey]*petSession, len(victims))
	for i, victim := range victims {
		gid := uint32(broadPhaseFirstPet + i)
		state := &petSession{character: victim, ready: true}
		from := broadPhaseSpawn(&r, r.next(broadPhaseRegionSpread))
		follower := state.mover.Place(gid, from)
		if i%3 != 0 {
			goal := from
			goal.X += float64(r.next(2*broadPhaseStride) - broadPhaseStride)
			goal.Z += float64(r.next(2*broadPhaseStride) - broadPhaseStride)
			follower.Advance(goal, 50, now-1000, open)
		}
		rt.petSessions[petOwnerKey{division: testDivision, name: strings.ToLower(victim.Name), gid: gid}] = state
	}
}

/*
================
companionOwnersNear

The owners of every companion whose pose lies within near, each measured.
================
*/
func companionOwnersNear(rt *Runtime, near areaReach) []string {
	var keys []string
	for owner, state := range rt.petSessions {
		pose, ok := state.mover.Pose(owner.gid, near.now)
		if ok && worldgeom.SamePlane(pose.RegionID, near.center.RegionID) && areaDistance(near.center, pose) <= near.reach {
			keys = append(keys, simulation.WorldKey(near.division, owner.name))
		}
	}
	slices.Sort(keys)
	return keys
}

/*
================
TestAreaBroadPhaseHoldsEveryCompanionInReach

The owners handed over for their companions are those of a walk that measures
every companion, around each companion and at reaches up to past one region.
================
*/
func TestAreaBroadPhaseHoldsEveryCompanionInReach(t *testing.T) {
	rt, _, victims, now := broadPhaseRuntime(t, broadPhaseCrowd, broadPhaseNear)
	crowdCompanions(rt, victims, now)
	held := 0
	for owner, state := range rt.petSessions {
		center, _ := state.mover.Pose(owner.gid, now)
		for _, reach := range []float64{broadPhaseReach, 600, 2500} {
			near := areaReach{division: testDivision, center: center, reach: reach, now: now}
			got, want := rt.appendCompanionOwnerKeysNear(nil, near), companionOwnersNear(rt, near)
			slices.Sort(got)
			if !slices.Equal(got, want) {
				t.Fatalf("within %.0f of %+v: owners %v, want %v", reach, center, got, want)
			}
			held += len(got)
		}
	}
	if held <= 3*len(victims) {
		t.Fatalf("%d owners held: every probe found only its own companion", held)
	}
}

/*
================
BenchmarkAreaCompanionOwners

An area strike's walk over the crowd's companions, none of them near.
================
*/
func BenchmarkAreaCompanionOwners(b *testing.B) {
	rt, _, victims, now := broadPhaseRuntime(b, broadPhaseCrowd, broadPhaseNear)
	crowdCompanions(rt, victims, now)
	near := areaReach{division: testDivision, center: simulation.Spawn{RegionID: pvpRegion - broadPhaseRegionSpread, X: 960, Z: 960},
		reach: broadPhaseReach + areaBroadPhasePad, now: now}
	b.ReportAllocs()
	for b.Loop() {
		if got := len(rt.appendCompanionOwnerKeysNear(nil, near)); got != 0 {
			b.Fatalf("%d companions stand in an empty area", got)
		}
	}
}

/*
================
BenchmarkAreaBroadPhaseCrowd / BenchmarkAreaFullWalkCrowd

The live shape, through the broad phase and through the old walk.
================
*/
func BenchmarkAreaBroadPhaseCrowd(b *testing.B) {
	benchmarkAreaCrowd(b, broadPhaseNear, broadPhaseWalk)
}

func BenchmarkAreaFullWalkCrowd(b *testing.B) {
	benchmarkAreaCrowd(b, broadPhaseNear, areaFullWalk)
}

/*
================
BenchmarkAreaBroadPhaseAlone / BenchmarkAreaFullWalkAlone

The common live cast: an area at monsters with no player near, in the
same crowd.
================
*/
func BenchmarkAreaBroadPhaseAlone(b *testing.B) {
	benchmarkAreaCrowd(b, 0, broadPhaseWalk)
}

func BenchmarkAreaFullWalkAlone(b *testing.B) {
	benchmarkAreaCrowd(b, 0, areaFullWalk)
}

/*
================
areaPlayerPreRefusal

Exercise the same skill projection and record checks as a strike.
================
*/
func areaPlayerPreRefusal(target *enterworld.Character, skill enterworld.SkillRow) bool {
	return playerRulesForArea(&skill).refuses(target)
}

/*
================
areaPlayerCandidates

Run the player pass alone so the existing combat fixtures can inspect
its output before the selector orders it with the monsters.
================
*/
func (rt *Runtime) areaPlayerCandidates(q areaQuery) []areaCandidate {
	return rt.appendAreaPlayers(nil, q)
}

/*
================
broadPhaseWalk
================
*/
func broadPhaseWalk(rt *Runtime, q areaQuery) []areaCandidate {
	return rt.areaPlayerCandidates(q)
}

/*
================
benchmarkAreaCrowd
================
*/
func benchmarkAreaCrowd(b *testing.B, near int, walk func(*Runtime, areaQuery) []areaCandidate) {
	rt, attacker, _, now := broadPhaseRuntime(b, broadPhaseCrowd, near)
	center := rt.liveSpawn(simulation.WorldKey(testDivision, attacker.Name), attacker, now)
	q := broadPhaseQuery(rt, attacker, center, broadPhaseReach, now)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if got := walk(rt, q); len(got) != near {
			b.Fatalf("the crowd produced %d candidates, want %d", len(got), near)
		}
	}
}

/*
================
BenchmarkAreaSelectionCrowd

Measure the full selector including result assembly and ordering.
================
*/
func BenchmarkAreaSelectionCrowd(b *testing.B) {
	benchmarkAreaCrowd(b, broadPhaseNear, (*Runtime).areaCandidates)
}

/*
================
BenchmarkAreaSelectionAlone

Measure a strike with no eligible player nearby.
================
*/
func BenchmarkAreaSelectionAlone(b *testing.B) {
	benchmarkAreaCrowd(b, 0, (*Runtime).areaCandidates)
}

/*
================
BenchmarkMonsterAreaIndexed / BenchmarkMonsterAreaRoster

A monster's area with four of the crowd beside it, through the index and
through the stored roster.
================
*/
func BenchmarkMonsterAreaIndexed(b *testing.B) {
	benchmarkMonsterArea(b, func(deps Dependencies) Dependencies { return deps })
}

func BenchmarkMonsterAreaRoster(b *testing.B) {
	benchmarkMonsterArea(b, func(deps Dependencies) Dependencies { return rosterOnly{deps} })
}

/*
================
benchmarkMonsterArea
================
*/
func benchmarkMonsterArea(b *testing.B, wrap func(Dependencies) Dependencies) {
	rt, attacker, _, now := broadPhaseRuntime(b, broadPhaseCrowd, broadPhaseNear)
	placeAreaMonster(rt)
	center := rt.liveSpawn(simulation.WorldKey(testDivision, attacker.Name), attacker, now)
	rt.deps = wrap(rt.deps)
	b.ReportAllocs()
	for b.Loop() {
		if got := len(monsterAreaGIDs(rt, center, broadPhaseReach, now)); got < broadPhaseNear {
			b.Fatalf("the area holds %d, want at least %d", got, broadPhaseNear)
		}
	}
}
