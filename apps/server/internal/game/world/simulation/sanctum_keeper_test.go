/*
===========================================================================

sanctum_keeper_test.go - a Pharaoh Temple keeper's nest parks while its
sanctum is closed, hatches through the ordinary nest path when its
window opens, and leaves silently with its summons when the window ends

===========================================================================
*/
package simulation

import (
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/game/world/monster"
)

const (
	sanctumKeeperTestDivision = "d"
	sanctumKeeperTestRegion   = uint16(0x800A)
	sanctumKeeperTestCodename = "MOB_SD_SELKIS"
	sanctumKeeperTestOrdinary = "MOB_SD_PRIEST_GUARD"
	sanctumKeeperTestSummon   = "MOB_SD_HAROERIS_SUMMON1"
)

/*
================
sanctumKeeperTestTemplate

One authored keeper nest (grade 3, radius 1000, controls and its own
initial heading) beside an ordinary sibling nest.
================
*/
func sanctumKeeperTestTemplate() (monster.Template, monster.NestRow) {
	keeperRef := monster.MonsterRef{
		TidWord: 0x00C6, RefObjID: 1, Codename: sanctumKeeperTestCodename, MaxHP: 100,
		MonsterType: 3, ScaleDenom: 100, WalkSpeed: 8, RunSpeed: 22, BodyRadius: 6,
	}
	summonRef := monster.MonsterRef{
		TidWord: 0x00C6, RefObjID: 2, Codename: sanctumKeeperTestSummon, MaxHP: 100,
		MonsterType: 0, ScaleDenom: 100,
	}
	ordinaryRef := monster.MonsterRef{
		TidWord: 0x00C6, RefObjID: 3, Codename: sanctumKeeperTestOrdinary, MaxHP: 100,
		MonsterType: 0, ScaleDenom: 100,
	}
	keeper := monster.NestRow{
		SpawnPoint: monster.SpawnPoint{RefObjID: 1, RegionID: sanctumKeeperTestRegion, X: -8055.81, Y: 32.08, Z: 3410.32},
		WorldCode:  "INS_DEFAULT", PolicyPinned: true, MaxCount: 1, Respawn: true,
		RespawnDelayMinSec: 10800, RespawnDelayMaxSec: 10800,
		GenerateRadius: 150, Radius: 1000, InitialDir: 16384, SanctumKeeper: true,
		HasControls: true,
		Controls:    monster.TacticsControls{ChangeTarget: 2, SightRange: 130, HomingType: 0, TraceBoundary: 1, TraceData: 500},
	}
	ordinary := monster.NestRow{
		SpawnPoint: monster.SpawnPoint{RefObjID: 3, RegionID: 25000, X: 100, Y: 10, Z: 100},
		WorldCode:  "INS_DEFAULT", PolicyPinned: true, MaxCount: 1, Respawn: true,
		RespawnDelayMinSec: 1, RespawnDelayMaxSec: 1,
	}
	template := monster.TemplateFromParts(
		map[uint32]monster.MonsterRef{1: keeperRef, 2: summonRef, 3: ordinaryRef},
		[]monster.NestRow{keeper, ordinary})
	return template, keeper
}

/*
================
sanctumKeeperTestPopulation

The test division's one open population.
================
*/
func sanctumKeeperTestPopulation(t *testing.T, state *MonsterState) WorldPopulation {
	t.Helper()
	populations := state.OpenWorldPopulations()
	if len(populations) != 1 {
		t.Fatalf("%d open populations, want 1", len(populations))
	}
	return populations[0]
}

/*
================
sanctumKeeperTestNotices

The division's unique notices queued so far, drained for the assertion.
================
*/
func sanctumKeeperTestNotices(state *MonsterState, division string) []Frame {
	state.mu.Lock()
	defer state.mu.Unlock()
	entry := state.division(division)
	out := append([]Frame(nil), entry.uniqueNotices...)
	entry.uniqueNotices = nil
	return out
}

/*
================
sanctumKeeperTestNoticeKind
================
*/
func sanctumKeeperTestNoticeKind(frame Frame) (uint8, uint32) {
	payload := frame.Payload
	return payload[0], binary.LittleEndian.Uint32(payload[1:5])
}

/*
================
sanctumKeeperTestOnlyActor

The one materialized actor of a codename.
================
*/
func sanctumKeeperTestOnlyActor(t *testing.T, state *MonsterState, division, codename string) monster.Instance {
	t.Helper()
	var found monster.Instance
	count := 0
	for _, actor := range state.MaterializedInstances(division) {
		if actor.Ref.Codename != codename {
			continue
		}
		found = actor
		count++
	}
	if count != 1 {
		t.Fatalf("%d actors named %s, want 1", count, codename)
	}
	return found
}

/*
================
sanctumKeeperTestAddSummon

Inserts a living child whose SummonerGID names parent, the shape a
keeper's or Haroeris's summon carries.
================
*/
func sanctumKeeperTestAddSummon(t *testing.T, state *MonsterState, division string, parent uint32, codename string, region uint16) uint32 {
	t.Helper()
	ref, ok := state.ReferenceByCodename(codename)
	if !ok {
		t.Fatalf("no reference %s", codename)
	}
	spawn := monster.SpawnPoint{RefObjID: ref.RefObjID, RegionID: region, X: 100, Y: 10, Z: 100}
	state.mu.Lock()
	defer state.mu.Unlock()
	state.counter++
	gid := monster.GidBase + state.counter
	actor := monster.Instance{
		Gid: gid, Ref: ref, Spawn: spawn, NestDetached: true,
		Nest: monster.NestRow{SpawnPoint: spawn, PolicyPinned: true}, SummonerGID: parent, CurrentHP: 100,
	}
	entry := state.division(division)
	entry.instances.set(gid, actor)
	entry.listRegionGid(region, gid)
	return gid
}

/*
================
TestSanctumKeeperNestStartsDisabled

A keeper nest is marked SanctumKeeper, so the normal population pass
never stands a keeper while its sanctum is closed; its ordinary sibling
still spawns. Activating the nest hatches it through the ordinary nest
path, keeping its authored nest row, heading, home radius and controls,
so homing and unique notices use the authored nest rather than a
detached quest point.
================
*/
func TestSanctumKeeperNestStartsDisabled(t *testing.T) {
	template, nest := sanctumKeeperTestTemplate()
	state := NewMonsterState(template)
	state.SetRandomSource(func() float64 { return 0.5 })
	now := int64(1_000_000)
	state.SetTimeSource(func() time.Time { return time.UnixMilli(now) })
	state.StartDivision(sanctumKeeperTestDivision)
	state.AdvancePopulation(now + 1000)
	if got := state.CountByCodename(sanctumKeeperTestDivision, sanctumKeeperTestCodename); got != 0 {
		t.Fatalf("%d keepers stood before their sanctum opened", got)
	}
	if got := state.CountByCodename(sanctumKeeperTestDivision, sanctumKeeperTestOrdinary); got != 1 {
		t.Fatalf("ordinary sibling count = %d, want 1", got)
	}
	population := sanctumKeeperTestPopulation(t, state)
	if !state.ActivateSanctumKeeper(population, sanctumKeeperTestCodename, sanctumKeeperTestRegion, now+2000) {
		t.Fatal("keeper nest did not activate")
	}
	keeper := sanctumKeeperTestOnlyActor(t, state, sanctumKeeperTestDivision, sanctumKeeperTestCodename)
	if keeper.Spawn.RegionID != nest.RegionID || keeper.Nest.RegionID != nest.RegionID {
		t.Fatalf("keeper region = %#x / %#x, want %#x", keeper.Spawn.RegionID, keeper.Nest.RegionID, nest.RegionID)
	}
	if keeper.NestDetached {
		t.Fatal("keeper spawned as a detached quest monster")
	}
	if !keeper.NaturalUnique || !keeper.Announces() || keeper.Rarity() != 3 {
		t.Fatalf("keeper unique flags: natural %v announces %v rarity %d", keeper.NaturalUnique, keeper.Announces(), keeper.Rarity())
	}
	if keeper.Nest.Radius != nest.Radius || keeper.Nest.InitialDir != nest.InitialDir || !keeper.Nest.HasControls {
		t.Fatalf("keeper nest = %+v, want authored radius %v, heading %d and controls", keeper.Nest, nest.Radius, nest.InitialDir)
	}
	if keeper.Nest.Controls != nest.Controls {
		t.Fatalf("keeper controls = %+v, want authored row %+v", keeper.Nest.Controls, nest.Controls)
	}
	if want := HeadingWordFromRadians(float64(monster.InitialDirRadians(nest.InitialDir))); keeper.SpawnHeading != want {
		t.Fatalf("keeper heading = %d, want authored initial heading %d", keeper.SpawnHeading, want)
	}
	if keeper.Spawn.X == nest.X && keeper.Spawn.Z == nest.Z {
		t.Fatal("keeper landed exactly on the nest centre; the authored scatter was not applied")
	}
	home := monster.Pose{RegionID: nest.RegionID, X: nest.X, Y: nest.Y, Z: nest.Z}
	inside := home
	inside.X += float64(nest.Radius) - 10
	outside := home
	outside.X += float64(nest.Radius) + 10
	if needsHoming(&keeper, inside) {
		t.Fatal("keeper left its authored home radius inside the boundary")
	}
	if !needsHoming(&keeper, outside) {
		t.Fatal("keeper outside its authored radius was not called home")
	}
	ops := &MonsterMoverOps{Monsters: state}
	mover, ok := state.Mover(sanctumKeeperTestDivision, keeper.Gid)
	if !ok {
		t.Fatal("keeper has no mover")
	}
	if err := mover.Transition(monster.MoverEventSpawnHoldElapsed, 0); err != nil {
		t.Fatalf("seed keeper mover: %v", err)
	}
	if err := mover.Transition(monster.MoverEventAggroAcquired, 1); err != nil {
		t.Fatalf("seed keeper chase: %v", err)
	}
	mover.Pose = outside
	mover.From, mover.To = monster.Pose{}, monster.Pose{}
	if !state.CommitMover(sanctumKeeperTestDivision, keeper.Gid, mover) {
		t.Fatal("outside pose did not commit")
	}
	mover, _ = state.Mover(sanctumKeeperTestDivision, keeper.Gid)
	ops.startReturnLeg(sanctumKeeperTestDivision, &keeper, monster.ResolveTactics(&keeper), mover, monster.MoverEventTargetLost, now+2000)
	after, _ := state.Mover(sanctumKeeperTestDivision, keeper.Gid)
	if after.Mode() != monster.MoverReturning {
		t.Fatalf("keeper outside its nest is in mode %d, want returning home", after.Mode())
	}
	goal, ok := after.HomingGoal()
	if !ok || tacticsHomeDistance(goal, home) >= float32(nest.Radius) {
		t.Fatalf("keeper homing goal = %+v (ok %v), want a point inside its authored radius %v", goal, ok, nest.Radius)
	}
	notices := sanctumKeeperTestNotices(state, sanctumKeeperTestDivision)
	if len(notices) != 1 {
		t.Fatalf("%d unique notices at activation, want 1 appear notice", len(notices))
	}
	if kind, ref := sanctumKeeperTestNoticeKind(notices[0]); kind != uniqueNoticeAppear || ref != keeper.Ref.RefObjID {
		t.Fatalf("activation notice = kind %d ref %d, want appear %d", kind, ref, keeper.Ref.RefObjID)
	}
	if state.ActivateSanctumKeeper(population, sanctumKeeperTestCodename, sanctumKeeperTestRegion, now+3000) {
		t.Fatal("an already open keeper nest activated twice")
	}
	if got := state.CountByCodename(sanctumKeeperTestDivision, sanctumKeeperTestCodename); got != 1 {
		t.Fatalf("second activation left %d keepers, want 1", got)
	}
}

/*
================
TestSanctumKeeperHatchesItsAuthoredCount

Anubis's authored nest carries two keepers; activation hatches both
through the nest, and closing the window removes both silently.
================
*/
func TestSanctumKeeperHatchesItsAuthoredCount(t *testing.T) {
	template, _ := sanctumKeeperTestTemplate()
	template.Nests[0].MaxCount = 2
	state := NewMonsterState(template)
	state.SetRandomSource(func() float64 { return 0.5 })
	now := int64(2_000_000)
	state.SetTimeSource(func() time.Time { return time.UnixMilli(now) })
	state.StartDivision(sanctumKeeperTestDivision)
	population := sanctumKeeperTestPopulation(t, state)
	if !state.ActivateSanctumKeeper(population, sanctumKeeperTestCodename, sanctumKeeperTestRegion, now) {
		t.Fatal("keeper nest did not activate")
	}
	if got := state.CountByCodename(sanctumKeeperTestDivision, sanctumKeeperTestCodename); got != 2 {
		t.Fatalf("%d keepers hatched, want the authored count 2", got)
	}
	for _, actor := range state.MaterializedInstances(sanctumKeeperTestDivision) {
		if actor.Ref.Codename == sanctumKeeperTestCodename && actor.NestDetached {
			t.Fatalf("keeper %d is detached", actor.Gid)
		}
	}
	_ = sanctumKeeperTestNotices(state, sanctumKeeperTestDivision)
	if !state.CloseSanctumKeeper(population, sanctumKeeperTestCodename, sanctumKeeperTestRegion, now+1000) {
		t.Fatal("keeper nest did not close")
	}
	if got := state.CountByCodename(sanctumKeeperTestDivision, sanctumKeeperTestCodename); got != 0 {
		t.Fatalf("%d keepers stood after the close, want 0", got)
	}
	if notices := sanctumKeeperTestNotices(state, sanctumKeeperTestDivision); len(notices) != 0 {
		t.Fatalf("close announced %v, want nothing", notices)
	}
}

/*
================
TestSanctumKeeperCloseIsSilentAndTakesItsSummons

The window's end takes a living keeper and its living summon out of the
world with no death notice, and reopening the nest in the next window
hatches a fresh keeper. A close while parked changes nothing.
================
*/
func TestSanctumKeeperCloseIsSilentAndTakesItsSummons(t *testing.T) {
	template, _ := sanctumKeeperTestTemplate()
	state := NewMonsterState(template)
	state.SetRandomSource(func() float64 { return 0.5 })
	now := int64(3_000_000)
	state.SetTimeSource(func() time.Time { return time.UnixMilli(now) })
	state.StartDivision(sanctumKeeperTestDivision)
	population := sanctumKeeperTestPopulation(t, state)
	if state.CloseSanctumKeeper(population, sanctumKeeperTestCodename, sanctumKeeperTestRegion, now) {
		t.Fatal("a closed keeper nest closed again")
	}
	if !state.ActivateSanctumKeeper(population, sanctumKeeperTestCodename, sanctumKeeperTestRegion, now) {
		t.Fatal("keeper nest did not activate")
	}
	keeper := sanctumKeeperTestOnlyActor(t, state, sanctumKeeperTestDivision, sanctumKeeperTestCodename)
	child := sanctumKeeperTestAddSummon(t, state, sanctumKeeperTestDivision, keeper.Gid, sanctumKeeperTestSummon, sanctumKeeperTestRegion)
	linked := sanctumKeeperTestAddSummon(t, state, sanctumKeeperTestDivision, keeper.Gid, sanctumKeeperTestSummon, sanctumKeeperTestRegion)
	state.mu.Lock()
	state.division(sanctumKeeperTestDivision).linkSummonedPair(keeper.Gid, linked)
	state.mu.Unlock()
	_ = sanctumKeeperTestNotices(state, sanctumKeeperTestDivision)
	if !state.CloseSanctumKeeper(population, sanctumKeeperTestCodename, sanctumKeeperTestRegion, now+1000) {
		t.Fatal("keeper nest did not close")
	}
	if _, ok := state.Get(sanctumKeeperTestDivision, keeper.Gid); ok {
		t.Fatal("the keeper survived its window close")
	}
	if _, ok := state.Get(sanctumKeeperTestDivision, child); ok {
		t.Fatal("the keeper's summon survived its window close")
	}
	if _, ok := state.Get(sanctumKeeperTestDivision, linked); ok {
		t.Fatal("the keeper's linked body survived its window close")
	}
	state.mu.Lock()
	_, stillLinked := state.division(sanctumKeeperTestDivision).linkedSummons[keeper.Gid]
	state.mu.Unlock()
	if stillLinked {
		t.Fatal("the linked body bond survived the window close")
	}
	if notices := sanctumKeeperTestNotices(state, sanctumKeeperTestDivision); len(notices) != 0 {
		t.Fatalf("close announced %v, want nothing", notices)
	}
	state.AdvancePopulation(now + 9_000_000)
	if got := state.CountByCodename(sanctumKeeperTestDivision, sanctumKeeperTestCodename); got != 0 {
		t.Fatalf("closed keeper nest hatched %d keepers", got)
	}
	if !state.ActivateSanctumKeeper(population, sanctumKeeperTestCodename, sanctumKeeperTestRegion, now+9_000_000) {
		t.Fatal("keeper nest did not activate in the next window")
	}
	next := sanctumKeeperTestOnlyActor(t, state, sanctumKeeperTestDivision, sanctumKeeperTestCodename)
	if next.Gid == keeper.Gid {
		t.Fatalf("next window reused keeper gid %d", next.Gid)
	}
}

/*
================
TestSanctumKeeperCloseTakesAKilledKeepersSummons

A keeper killed during the window is recorded by the native unique
kill path; Defeat announces its death once. Its living summons still
carry the keeper's gid, so the close finds them through the roots the
activation recorded.
================
*/
func TestSanctumKeeperCloseTakesAKilledKeepersSummons(t *testing.T) {
	template, _ := sanctumKeeperTestTemplate()
	state := NewMonsterState(template)
	state.SetRandomSource(func() float64 { return 0.5 })
	now := int64(4_000_000)
	state.SetTimeSource(func() time.Time { return time.UnixMilli(now) })
	state.StartDivision(sanctumKeeperTestDivision)
	population := sanctumKeeperTestPopulation(t, state)
	if !state.ActivateSanctumKeeper(population, sanctumKeeperTestCodename, sanctumKeeperTestRegion, now) {
		t.Fatal("keeper nest did not activate")
	}
	keeper := sanctumKeeperTestOnlyActor(t, state, sanctumKeeperTestDivision, sanctumKeeperTestCodename)
	child := sanctumKeeperTestAddSummon(t, state, sanctumKeeperTestDivision, keeper.Gid, sanctumKeeperTestSummon, sanctumKeeperTestRegion)
	_ = sanctumKeeperTestNotices(state, sanctumKeeperTestDivision)
	hit, ok := state.ApplyDamage(sanctumKeeperTestDivision, keeper.Gid, 10_000)
	if !ok || !hit.Fatal {
		t.Fatalf("keeper fatal hit = %v (ok %v), want fatal", hit.Fatal, ok)
	}
	if ref, recorded := state.RecordUniqueKiller(sanctumKeeperTestDivision, keeper.Gid, "hunter", "hunter"); !recorded || ref != keeper.Ref.RefObjID {
		t.Fatalf("keeper unique kill recorded = %v (ref %d), want true (ref %d)", recorded, ref, keeper.Ref.RefObjID)
	}
	notices := sanctumKeeperTestNotices(state, sanctumKeeperTestDivision)
	if len(notices) != 1 || notices[0].Payload[0] != uniqueNoticeDeath {
		t.Fatalf("keeper death notices = %v, want one native death notice", notices)
	}
	if !state.Defeat(sanctumKeeperTestDivision, keeper.Gid, time.UnixMilli(now+1000)) {
		t.Fatal("keeper could not be defeated")
	}
	if _, ok := state.Get(sanctumKeeperTestDivision, child); !ok {
		t.Fatal("a summon left with its keeper's normal death")
	}
	if notices := sanctumKeeperTestNotices(state, sanctumKeeperTestDivision); len(notices) != 0 {
		t.Fatalf("Defeat after RecordUniqueKiller announced %v, want no duplicate", notices)
	}
	if !state.CloseSanctumKeeper(population, sanctumKeeperTestCodename, sanctumKeeperTestRegion, now+2000) {
		t.Fatal("keeper nest did not close after its keeper died")
	}
	if _, ok := state.Get(sanctumKeeperTestDivision, child); ok {
		t.Fatal("a dead keeper's summon survived its window close")
	}
	if notices := sanctumKeeperTestNotices(state, sanctumKeeperTestDivision); len(notices) != 0 {
		t.Fatalf("close after a death announced %v, want nothing", notices)
	}
}

/*
================
TestRetireTempleActorTakesDeadParentsSummons

Haroeris is a window spawn, not a nest: at the close his own gid is
already gone if he died, but RetireTempleActor removes the living
summons still carrying it.
================
*/
func TestRetireTempleActorTakesDeadParentsSummons(t *testing.T) {
	template, _ := sanctumKeeperTestTemplate()
	state := NewMonsterState(template)
	now := int64(5_000_000)
	state.SetTimeSource(func() time.Time { return time.UnixMilli(now) })
	state.StartDivision(sanctumKeeperTestDivision)
	population := sanctumKeeperTestPopulation(t, state)
	root, ok := state.SpawnQuestMonsterGID(QuestMonsterSpawn{
		Division: sanctumKeeperTestDivision, Population: population.Lease, Codename: sanctumKeeperTestCodename,
		Position: Spawn{RegionID: 0x800E, X: 9919, Y: 100, Z: 24}, FixedPosition: true, NowMs: now,
	})
	if !ok {
		t.Fatal("window spawn failed")
	}
	child := sanctumKeeperTestAddSummon(t, state, sanctumKeeperTestDivision, root, sanctumKeeperTestSummon, 0x800E)
	if !state.Defeat(sanctumKeeperTestDivision, root, time.UnixMilli(now+1000)) {
		t.Fatal("window spawn could not be defeated")
	}
	_ = sanctumKeeperTestNotices(state, sanctumKeeperTestDivision)
	if _, ok := state.Get(sanctumKeeperTestDivision, child); !ok {
		t.Fatal("summon left before the window close")
	}
	if !state.RetireTempleActor(population, root) {
		t.Fatal("retire did not find the dead parent's summons")
	}
	if _, ok := state.Get(sanctumKeeperTestDivision, child); ok {
		t.Fatal("summon outlived the retired window spawn")
	}
	if notices := sanctumKeeperTestNotices(state, sanctumKeeperTestDivision); len(notices) != 0 {
		t.Fatalf("retire announced %v, want nothing", notices)
	}
}
