/*
===========================================================================

enraged_test.go - the Enraged uniques in the population

Port-only, custom (SRO_SERVER_MISSIONS). An Enraged unique is placed at
an exact point and announced under its base; a removal is silent and
refuses a corpse, so a death that landed first stays a kill; the leash
walks it home untouchable, keeping its HP and its contributions; a walk
that cannot arrive ends in the emergency teleport, unless the lifetime
ran out first. Native uniques have no leash record and take damage as
they always did.

===========================================================================
*/
package simulation

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// enragedTestDivision is the division these tests run in.
	enragedTestDivision = "enraged"
	// enragedTestBase is the native unique; enragedTestVariant its STR
	// variant; enragedTestOrdinary the nest's monster.
	enragedTestBase     = 1954
	enragedTestVariant  = 5002000
	enragedTestOrdinary = 1933
	// enragedTestLeash is the leash radius in world units (10 m).
	enragedTestLeash = 100
	// enragedTestPlayer is the attacker's gid.
	enragedTestPlayer = 0x0010_0001
	// enragedTestZone is the region name the spawn notice carries.
	enragedTestZone = "Test Plains"
)

/*
================
TestEnragedAreaIndexOnlyTracksEnabledCasts

The disabled tick never visits the index to retire a dead spawn.
================
*/
func TestEnragedAreaIndexOnlyTracksEnabledCasts(t *testing.T) {
	var state divisionMonsterState
	actor := monster.Instance{Gid: enragedTestVariant, Ref: monster.MonsterRef{EnragedOf: enragedTestBase}}
	state.noteEnragedLive(actor, nil)
	state.noteEnragedLive(actor, &monster.EnragedScaling{})
	if state.enragedLive != nil {
		t.Fatal("disabled area retained spawn IDs")
	}
	state.noteEnragedLive(actor, &monster.EnragedScaling{DebuffArea: &monster.EnragedDebuffArea{}})
	if _, ok := state.enragedLive[actor.Gid]; !ok {
		t.Fatal("enabled area missed an Enraged spawn")
	}
}

/*
================
enragedTestState

A population with a native unique, its STR variant and an ordinary
monster's nest, on a fixed clock.
================
*/
func enragedTestState(t *testing.T, runSpeed float64) (*MonsterState, instance.Lease) {
	t.Helper()
	base := monster.MonsterRef{RefObjID: enragedTestBase, Codename: "MOB_CH_TIGERWOMAN", TidWord: 0xc6, MonsterType: 3,
		MaxHP: 1000, WalkSpeed: 8, RunSpeed: runSpeed, BodyRadius: 6}
	variant := base
	variant.RefObjID, variant.Codename, variant.Name = enragedTestVariant, "MOB_CH_TIGERWOMAN_ENRAGED_STR", "[STR] Enraged Tiger Girl"
	variant.VariantOf, variant.EnragedOf, variant.UniqueBuild, variant.MaxHP = base.Codename, base.RefObjID, monster.UniqueBuildSTR, 3000
	if runSpeed == 0 {
		variant.WalkSpeed = 0
	}
	state := NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		enragedTestBase:     base,
		enragedTestVariant:  variant,
		enragedTestOrdinary: {RefObjID: enragedTestOrdinary, Codename: "MOB_CH_MANGNYANG", TidWord: 0xc6, MaxHP: 54, WalkSpeed: 8, RunSpeed: 22},
	}, []monster.NestRow{{SpawnPoint: monster.SpawnPoint{RefObjID: enragedTestOrdinary, RegionID: monsterTestRegion, X: 500, Y: 20, Z: 500}, MaxCount: 1}}))
	state.SetRandomSource(func() float64 { return 0.5 })
	state.SetTimeSource(func() time.Time { return time.UnixMilli(10000) })
	state.StartDivision(enragedTestDivision)
	state.AdvancePopulation(10000)
	lease, ok := state.PopulationLease(enragedTestDivision, instance.ID(domain.DefaultWorldInstance))
	if !ok {
		t.Fatal("the default population is absent")
	}
	return state, lease
}

/*
================
spawnEnragedForTest
================
*/
func spawnEnragedForTest(t *testing.T, state *MonsterState, lease instance.Lease, forbidden func(monster.Pose) bool) uint32 {
	t.Helper()
	return spawnEnragedAt(t, state, lease, 1000, forbidden)
}

/*
================
spawnEnragedAt

The STR variant placed at (x, 1000) in the test zone.
================
*/
func spawnEnragedAt(t *testing.T, state *MonsterState, lease instance.Lease, x float64, forbidden func(monster.Pose) bool) uint32 {
	t.Helper()
	gid, ok := state.SpawnEnraged(EnragedSpawn{Division: enragedTestDivision, Population: lease, RefObjID: enragedTestVariant,
		At: Spawn{RegionID: monsterTestRegion, X: x, Y: 20, Z: 1000}, LeashUnits: enragedTestLeash, ReturnMs: 1000,
		ReturnAttempts: 2, Aura: monster.AttachedSkill{SkillID: 133, Token: 7}, Forbidden: forbidden, NowMs: 10000,
		ZoneName: enragedTestZone})
	if !ok {
		t.Fatal("the Enraged spawn was refused")
	}
	return gid
}

/*
================
enragedLeashOps

A mover owner for the population, its leg planner the direct segment.
================
*/
func enragedLeashOps(state *MonsterState) *MonsterMoverOps {
	return &MonsterMoverOps{Monsters: state, TacticsFor: fixedTactics(aggressiveTactics()), Rand: func() float64 { return 0.5 }}
}

/*
================
pushEnraged

Puts the unique at x, idle (as if a chase had carried it there).
================
*/
func pushEnraged(t *testing.T, state *MonsterState, gid uint32, x float64) {
	t.Helper()
	mover, ok := state.Mover(enragedTestDivision, gid)
	if !ok {
		t.Fatal("no mover")
	}
	if mover.Mode() == monster.MoverSpawning {
		mustMoverTransition(&mover, monster.MoverEventSpawnHoldElapsed, 0)
	}
	mover.Pose.X = x
	mover.From, mover.To = monster.Pose{}, monster.Pose{}
	mover.DepartMs, mover.ArriveMs = 0, 0
	mover.BehaviorDeadlineMs = 0
	state.CommitMover(enragedTestDivision, gid, mover)
}

/*
================
stepEnraged
================
*/
func stepEnraged(t *testing.T, ops *MonsterMoverOps, gid uint32, nowMs int64) {
	t.Helper()
	actor, ok := ops.Monsters.Get(enragedTestDivision, gid)
	if !ok {
		t.Fatal("the unique is gone")
	}
	ops.advanceInstance(enragedTestDivision, actor, nil, nowMs)
}

/*
================
TestEnragedSpawnStandsAtThePointAnnouncedUnderItsBase

The unique stands at the exact point with full HP, wears its aura in the
spawn row, is never GM-made, is announced once by the native kind-5
notice with its build and its zone (F37) and no coordinate, and is
marked on the Unique Tracker under its own reference, not its base's
(F39).
================
*/
func TestEnragedSpawnStandsAtThePointAnnouncedUnderItsBase(t *testing.T) {
	state, lease := enragedTestState(t, 22)
	gid := spawnEnragedForTest(t, state, lease, nil)
	actor, ok := state.Get(enragedTestDivision, gid)
	if !ok || actor.CurrentHP != 3000 || actor.Spawn.X != 1000 || actor.Spawn.Z != 1000 || actor.GMSpawned || !actor.NestDetached {
		t.Fatalf("spawned actor = %+v", actor)
	}
	if actor.LinkedEffects.Len() != 1 {
		t.Fatal("the spawn row does not carry the aura")
	}
	fate := state.EnragedFate(enragedTestDivision, gid)
	if !fate.Known || !fate.Alive || fate.Killed || fate.Removed || fate.SpawnedAtMs != 10000 {
		t.Fatalf("fate = %+v", fate)
	}
	state.mu.Lock()
	notices := append([]Frame(nil), state.division(enragedTestDivision).uniqueNotices...)
	own, base := enragedTrackerMarked(state, enragedTestVariant, gid), enragedTrackerMarked(state, enragedTestBase, gid)
	state.mu.Unlock()
	if !own || base {
		t.Fatalf("tracker marked under its own reference %v, under the base %v", own, base)
	}
	zone := []byte(enragedTestZone)
	want := append([]byte{uniqueNoticeAppear, 0x10, 0x53, 0x4c, 0x00, enragedNoticeSTR, byte(len(zone)), 0}, zone...)
	if len(notices) != 1 || notices[0].Opcode != 0x3058 || string(notices[0].Payload) != string(want) {
		t.Fatalf("appearance notices %+v, want one 0x3058 % x", notices, want)
	}
	if _, ok := state.SpawnEnraged(EnragedSpawn{Division: enragedTestDivision, Population: lease, RefObjID: enragedTestBase,
		At: Spawn{RegionID: monsterTestRegion, X: 1000, Y: 20, Z: 1000}, NowMs: 10000}); ok {
		t.Fatal("a native unique was placed as an Enraged one")
	}
}

/*
================
TestEnragedRemovalIsSilentAndRefusesACorpse

A living unique leaves with no death and no notice; a dead one is
refused, so its kill stands; the fate says which came first.
================
*/
func TestEnragedRemovalIsSilentAndRefusesACorpse(t *testing.T) {
	state, lease := enragedTestState(t, 22)
	gid := spawnEnragedForTest(t, state, lease, nil)
	state.mu.Lock()
	state.division(enragedTestDivision).uniqueNotices = nil
	state.mu.Unlock()
	if !state.RemoveEnraged(enragedTestDivision, gid) {
		t.Fatal("a living unique was not removed")
	}
	if _, ok := state.Get(enragedTestDivision, gid); ok {
		t.Fatal("the removed unique is still in the population")
	}
	fate := state.EnragedFate(enragedTestDivision, gid)
	state.mu.Lock()
	notices := len(state.division(enragedTestDivision).uniqueNotices)
	state.mu.Unlock()
	if !fate.Removed || fate.Killed || notices != 0 {
		t.Fatalf("fate %+v, %d notices after a silent removal", fate, notices)
	}
	state.mu.Lock()
	marked := enragedTrackerMarked(state, enragedTestVariant, gid)
	state.mu.Unlock()
	if marked {
		t.Fatal("the Unique Tracker still shows the removed unique")
	}

	dead := spawnEnragedForTest(t, state, lease, nil)
	results, ok := state.ApplyDamageBatch(enragedTestDivision, []MonsterDamagePlan{{GID: dead, ExpectedHP: 3000, Damage: 5000, CreditGID: enragedTestPlayer}})
	if !ok || !results[0].Fatal {
		t.Fatal("the fatal hit did not land")
	}
	if state.RemoveEnraged(enragedTestDivision, dead) {
		t.Fatal("an expiry removed a corpse whose death landed first")
	}
	if fate := state.EnragedFate(enragedTestDivision, dead); !fate.Killed || fate.Removed || fate.EndedAtMs == 0 {
		t.Fatalf("fate after death then removal = %+v", fate)
	}
	state.ForgetEnraged(enragedTestDivision, dead)
	if fate := state.EnragedFate(enragedTestDivision, dead); fate.Known {
		t.Fatal("a forgotten unique still has a fate")
	}
}

/*
================
TestEnragedLeashWalksHomeUntouchable

Out of its radius, the unique turns home. On the way it takes no damage,
no status and no new target; its HP and its contributions stand. Home,
it takes damage again.
================
*/
func TestEnragedLeashWalksHomeUntouchable(t *testing.T) {
	state, lease := enragedTestState(t, 22)
	gid := spawnEnragedForTest(t, state, lease, nil)
	if _, ok := state.ApplyDamageBatch(enragedTestDivision, []MonsterDamagePlan{{GID: gid, ExpectedHP: 3000, Damage: 500, CreditGID: enragedTestPlayer}}); !ok {
		t.Fatal("the first hit did not land")
	}
	ops := enragedLeashOps(state)
	pushEnraged(t, state, gid, 1000+enragedTestLeash+50)
	stepEnraged(t, ops, gid, 11000)
	if !state.EnragedReturning(enragedTestDivision, gid) {
		t.Fatal("the unique did not turn home outside its leash")
	}
	if mover, _ := state.Mover(enragedTestDivision, gid); mover.Mode() != monster.MoverReturning {
		t.Fatalf("mover mode %v, want returning", mover.Mode())
	}
	results, ok := state.ApplyDamageBatch(enragedTestDivision, []MonsterDamagePlan{{GID: gid, ExpectedHP: 2500, Damage: 500, CreditGID: enragedTestPlayer + 1}})
	if !ok || results[0].Applied != 0 || results[0].CurrentHP != 2500 {
		t.Fatalf("a returning unique took damage: %+v", results)
	}
	if state.ArmRetaliation(enragedTestDivision, gid, enragedTestPlayer) {
		t.Fatal("a returning unique took a new target")
	}
	state.mu.Lock()
	contributions := state.division(enragedTestDivision).contributionSnapshot(gid)
	state.mu.Unlock()
	if len(contributions) != 1 || contributions[0].CreditGID != enragedTestPlayer || contributions[0].Damage != 500 {
		t.Fatalf("contributions during the return = %+v", contributions)
	}
	now := int64(11000)
	for i := 0; i < 100 && state.EnragedReturning(enragedTestDivision, gid); i++ {
		now += 500
		stepEnraged(t, ops, gid, now)
	}
	if state.EnragedReturning(enragedTestDivision, gid) {
		t.Fatal("the walk home never ended")
	}
	mover, _ := state.Mover(enragedTestDivision, gid)
	if d := planarDistance(mover.Pose, monster.Pose{RegionID: monsterTestRegion, X: 1000, Z: 1000}); d > 10 {
		t.Fatalf("settled %.0f units from home", d)
	}
	if actor, _ := state.Get(enragedTestDivision, gid); actor.CurrentHP != 2500 {
		t.Fatalf("HP after the return = %d, want 2500 (no regeneration, no reset)", actor.CurrentHP)
	}
	if results, ok := state.ApplyDamageBatch(enragedTestDivision, []MonsterDamagePlan{{GID: gid, ExpectedHP: 2500, Damage: 100, CreditGID: enragedTestPlayer}}); !ok || results[0].Applied != 100 {
		t.Fatal("the unique at home refused damage")
	}
}

/*
================
TestEnragedLeashKeepsOffForbiddenGround

Inside its radius but on forbidden ground (a town area), the unique turns
home all the same.
================
*/
func TestEnragedLeashKeepsOffForbiddenGround(t *testing.T) {
	state, lease := enragedTestState(t, 22)
	town := func(pose monster.Pose) bool { return pose.X > 1040 }
	gid := spawnEnragedForTest(t, state, lease, town)
	ops := enragedLeashOps(state)
	pushEnraged(t, state, gid, 1030)
	stepEnraged(t, ops, gid, 11000)
	if state.EnragedReturning(enragedTestDivision, gid) {
		t.Fatal("the unique turned home on allowed ground")
	}
	pushEnraged(t, state, gid, 1050)
	stepEnraged(t, ops, gid, 11100)
	if !state.EnragedReturning(enragedTestDivision, gid) {
		t.Fatal("the unique stayed on forbidden ground")
	}
}

/*
================
stuckEnragedAway

A unique that cannot move (no speed), pushed out of its leash with one
hit's contribution on it, turned home at 11000.
================
*/
func stuckEnragedAway(t *testing.T, lifetimeMs int64) (*MonsterState, *MonsterMoverOps, uint32) {
	t.Helper()
	state, lease := enragedTestState(t, 0)
	gid, ok := state.SpawnEnraged(EnragedSpawn{Division: enragedTestDivision, Population: lease, RefObjID: enragedTestVariant,
		At: Spawn{RegionID: monsterTestRegion, X: 1000, Y: 20, Z: 1000}, LeashUnits: enragedTestLeash, ReturnMs: 1000,
		ReturnAttempts: 2, LifetimeMs: lifetimeMs, NowMs: 10000})
	if !ok {
		t.Fatal("the Enraged spawn was refused")
	}
	if _, ok := state.ApplyDamageBatch(enragedTestDivision, []MonsterDamagePlan{{GID: gid, ExpectedHP: 3000, Damage: 700, CreditGID: enragedTestPlayer}}); !ok {
		t.Fatal("the hit did not land")
	}
	ops := enragedLeashOps(state)
	pushEnraged(t, state, gid, 1000+enragedTestLeash+50)
	stepEnraged(t, ops, gid, 11000)
	if !state.EnragedReturning(enragedTestDivision, gid) {
		t.Fatal("the unique did not turn home")
	}
	return state, ops, gid
}

/*
================
TestEnragedStuckReturnTeleportsHome

F41: a unique that cannot walk home is still away, untouchable, before
its attempts are spent (2 x 1 s here); then it stands at its spawn point
at once, keeps its HP and its contributions, and takes damage again.
================
*/
func TestEnragedStuckReturnTeleportsHome(t *testing.T) {
	state, ops, gid := stuckEnragedAway(t, 0)
	away := float64(1000 + enragedTestLeash + 50)
	for now := int64(11500); now < 13000; now += 500 {
		stepEnraged(t, ops, gid, now)
		mover, _ := state.Mover(enragedTestDivision, gid)
		if !state.EnragedReturning(enragedTestDivision, gid) || mover.Pose.X != away {
			t.Fatalf("at %d the unique left its walk early (x %v)", now, mover.Pose.X)
		}
	}
	actor, _ := state.Get(enragedTestDivision, gid)
	frames, _ := ops.advanceInstance(enragedTestDivision, actor, nil, 13000)
	if len(frames) != 1 || frames[0].Opcode != wire.OpObjectSourceCorrection {
		t.Fatalf("the teleport published %+v, want one source correction for the viewers", frames)
	}
	if state.EnragedReturning(enragedTestDivision, gid) || state.EnragedTeleports(gid) != 1 {
		t.Fatalf("no teleport after the attempts (returning %v, teleports %d)",
			state.EnragedReturning(enragedTestDivision, gid), state.EnragedTeleports(gid))
	}
	mover, _ := state.Mover(enragedTestDivision, gid)
	if mover.Pose.X != 1000 || mover.Pose.Z != 1000 || mover.InFlight(13000) || mover.Mode() != monster.MoverIdle {
		t.Fatalf("teleported to %+v (mode %v), want idle at home", mover.Pose, mover.Mode())
	}
	if actor, _ := state.Get(enragedTestDivision, gid); actor.CurrentHP != 2300 {
		t.Fatalf("HP after the teleport = %d, want 2300", actor.CurrentHP)
	}
	state.mu.Lock()
	contributions := state.division(enragedTestDivision).contributionSnapshot(gid)
	state.mu.Unlock()
	if len(contributions) != 1 || contributions[0].Damage != 700 {
		t.Fatalf("contributions after the teleport = %+v", contributions)
	}
	if results, ok := state.ApplyDamageBatch(enragedTestDivision, []MonsterDamagePlan{{GID: gid, ExpectedHP: 2300, Damage: 100, CreditGID: enragedTestPlayer}}); !ok || results[0].Applied != 100 {
		t.Fatal("the unique refused damage once home")
	}
}

/*
================
TestEnragedExpiryWinsOverTheTeleport

F41: a unique whose lifetime ran out while it was away is never
teleported; it stays untouchable where it is until the expiry removes
it.
================
*/
func TestEnragedExpiryWinsOverTheTeleport(t *testing.T) {
	state, ops, gid := stuckEnragedAway(t, 2500)
	for now := int64(11500); now <= 14000; now += 500 {
		stepEnraged(t, ops, gid, now)
	}
	mover, _ := state.Mover(enragedTestDivision, gid)
	if state.EnragedTeleports(gid) != 0 || mover.Pose.X == 1000 || !state.EnragedReturning(enragedTestDivision, gid) {
		t.Fatalf("an expired unique was teleported (x %v, teleports %d)", mover.Pose.X, state.EnragedTeleports(gid))
	}
	if !state.RemoveEnraged(enragedTestDivision, gid) || !state.EnragedFate(enragedTestDivision, gid).Removed {
		t.Fatal("the expiry's removal did not take the unique")
	}
}

/*
================
TestEnragedReturnTakesNoDamageOverTime

A burn laid before the walk home keeps its slot, but its ticks deal
nothing and credit nobody while the walk lasts (F41: invulnerable all
the way home).
================
*/
func TestEnragedReturnTakesNoDamageOverTime(t *testing.T) {
	state, lease := enragedTestState(t, 22)
	state.SetAbnormalContext(testAbnormalContext{})
	gid := spawnEnragedForTest(t, state, lease, nil)
	burn := abnormal.Record{Status: abnormal.Burn, Level: 30, DurationMs: 30 * 750, Rate24: 100, Scale20: 1,
		SourceGID: enragedTestPlayer, SourceName: "source"}
	applyRecords(t, state, enragedTestDivision, gid, enragedTestPlayer, 0, burn)
	pushEnraged(t, state, gid, 1000+enragedTestLeash+50)
	stepEnraged(t, enragedLeashOps(state), gid, 11000)
	if !state.EnragedReturning(enragedTestDivision, gid) {
		t.Fatal("the unique did not turn home")
	}
	before, _ := state.Get(enragedTestDivision, gid)
	plan, ok := state.PlanAbnormalUpdate(enragedTestDivision, gid, 14000)
	if !ok || len(plan.Effects.Hits) == 0 {
		t.Fatal("the burn planned no tick: the test proves nothing")
	}
	result, committed := state.CommitAbnormalUpdate(plan, 14000)
	if !committed || result.Applied != 0 || result.CurrentHP != before.CurrentHP {
		t.Fatalf("a returning unique took a burn tick: %+v", result)
	}
	state.mu.Lock()
	contributions := state.division(enragedTestDivision).contributionSnapshot(gid)
	state.mu.Unlock()
	for _, c := range contributions {
		if c.Damage != 0 {
			t.Fatalf("the harmless tick was credited: %+v", contributions)
		}
	}
}

/*
================
TestEnragedTrackerKeepsItsOwnRows

F39: a native unique and two Enraged copies of its STR variant stand at
once. The variant is its own tracker row, named with its build; the
native line holds only the native copy. Removing one Enraged copy leaves
the other alive and never touches the native one; the kill-history name
carries the build.
================
*/
func TestEnragedTrackerKeepsItsOwnRows(t *testing.T) {
	state, lease := enragedTestState(t, 22)
	native, ok := state.SpawnQuestMonsterGID(QuestMonsterSpawn{Division: enragedTestDivision, Population: lease,
		Codename: "MOB_CH_TIGERWOMAN", Position: Spawn{RegionID: monsterTestRegion, X: 500, Y: 20, Z: 1000},
		FixedPosition: true, NowMs: 10000, AnnounceUnique: true})
	if !ok {
		t.Fatal("the native unique did not spawn")
	}
	first := spawnEnragedAt(t, state, lease, 1000, nil)
	second := spawnEnragedAt(t, state, lease, 1500, nil)
	if !state.RemoveEnraged(enragedTestDivision, first) {
		t.Fatal("the first copy was not removed")
	}
	state.mu.Lock()
	nativeLine := enragedTrackerMarked(state, enragedTestBase, native) && !enragedTrackerMarked(state, enragedTestBase, second)
	firstGone, secondLive := !enragedTrackerMarked(state, enragedTestVariant, first), enragedTrackerMarked(state, enragedTestVariant, second)
	state.mu.Unlock()
	if !nativeLine || !firstGone || !secondLive {
		t.Fatalf("tracker lines: native alone %v, removed copy gone %v, other copy alive %v", nativeLine, firstGone, secondLive)
	}
	var row *UniqueState
	states := state.UniqueStates(enragedTestDivision)
	for i := range states {
		if states[i].RefObjID == enragedTestVariant {
			row = &states[i]
		}
	}
	if row == nil || !row.Alive || len(row.Copies) != 1 || row.Copies[0].RegionID != monsterTestRegion {
		t.Fatalf("the Enraged row = %+v", row)
	}
	if name := state.MonsterName(enragedTestVariant); name != "[STR] Enraged Tiger Girl" {
		t.Fatalf("the Enraged name %q does not carry its build", name)
	}
}

/*
================
TestNativeUniqueHasNoLeash

A native unique far from its point keeps its native AI and takes damage.
================
*/
func TestNativeUniqueHasNoLeash(t *testing.T) {
	state, lease := enragedTestState(t, 22)
	gid, ok := state.SpawnQuestMonsterGID(QuestMonsterSpawn{Division: enragedTestDivision, Population: lease,
		Codename: "MOB_CH_TIGERWOMAN", Position: Spawn{RegionID: monsterTestRegion, X: 1000, Y: 20, Z: 1000},
		FixedPosition: true, NowMs: 10000, AnnounceUnique: true})
	if !ok {
		t.Fatal("the native unique did not spawn")
	}
	pushEnraged(t, state, gid, 1500)
	stepEnraged(t, enragedLeashOps(state), gid, 11000)
	if state.EnragedReturning(enragedTestDivision, gid) || state.EnragedFate(enragedTestDivision, gid).Known {
		t.Fatal("a native unique has an Enraged record")
	}
	if state.RemoveEnraged(enragedTestDivision, gid) {
		t.Fatal("the Enraged removal took a native unique")
	}
	if results, ok := state.ApplyDamageBatch(enragedTestDivision, []MonsterDamagePlan{{GID: gid, ExpectedHP: 1000, Damage: 10}}); !ok || results[0].Applied != 10 {
		t.Fatal("a native unique refused damage")
	}
}

/*
================
enragedTrackerMarked

Whether the Unique Tracker holds gid under ref. The caller holds s.mu.
================
*/
func enragedTrackerMarked(state *MonsterState, ref, gid uint32) bool {
	line := state.division(enragedTestDivision).uniqueTimes[ref]
	if line == nil {
		return false
	}
	_, ok := line.copies[gid]
	return ok
}
