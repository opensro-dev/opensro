/*
===========================================================================

monsterwander_due_test.go - a walking, spawning or dead monster sleeps to
the first time its step may act

The scheduler arms a wandering monster at the end of its undisturbed walk
instead of stepping it every tick, a spawned one at the end of its hold,
and a corpse at a slow re-check (monsteractivity_schedule.go, #4587). The
proof is monsteridle_due_test.go's: two seeded worlds on one random
stream, one scheduled by the production rule, one whose walkers, spawns
and corpses are woken before every leg, which is what the scheduler did
before. Both must publish the same frames and hold the same movers leg
for leg, and the production world must step far fewer actors.

===========================================================================
*/

package simulation

import (
	"math/rand"
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// wanderDueActors and wanderDueLegs size the paired run: a minute and
	// a half of ten legs a second.
	wanderDueActors = 160
	wanderDueLegs   = 900
	// wanderDueLegMs is one leg.
	wanderDueLegMs = int64(100)
	// wanderDueSeamX puts a monster within one walk of its region's east
	// seam (the region is 1920 units wide).
	wanderDueSeamX = 1905.0
	// wanderDueHomeRadius is smaller than two walks, so a monster of a
	// nest with controls soon walks out of its home and is called back.
	wanderDueHomeRadius = 45.0
	// wanderDueHitter is the player whose blows and slows the run applies.
	wanderDueHitter = uint32(9)
	// wanderDueStrollX and wanderDueStroll walk the viewer through the
	// field, 1.5 units a leg from its west edge, so aggressive walkers
	// come into sight of it one after another.
	wanderDueStrollX = 250.0
	wanderDueStroll  = 1.5
	// clockRestart is the instant the timers' uint32 clock starts again
	// from zero. clockRestartScanMs is the scan's interval and
	// clockRestartSight its range in TestWalkerSightsAcrossTheClockRestart.
	clockRestart       = int64(1) << 32
	clockRestartScanMs = int64(1100)
	clockRestartSight  = 115.0
)

/*
================
wanderDueWorld

idleDueWorld's population with every kind of walk the rule weighs: nests
with a small home radius under each homing type, monsters beside a region
seam whose walks cross it, and monsters still in their spawn hold. A third
is aggressive (idleDueWorld), so the acquisition timer runs in a walk too.
================
*/
func wanderDueWorld(t *testing.T) (*MonsterMoverOps, []SessionSnapshot, *int64, []uint32) {
	t.Helper()
	ops, sessions, now, gids := idleDueWorld(t, wanderDueActors, false)
	ops.Monsters.SetAbnormalContext(testAbnormalContext{})
	// The scan intervals are drawn from the state's own source.
	ops.Monsters.SetRandomSource(rand.New(rand.NewSource(4587)).Float64)
	state := ops.Monsters.division(monsterTestDivision)
	for index, gid := range gids {
		instance := state.instances.get(gid)
		mover, _ := ops.Monsters.Mover(monsterTestDivision, gid)
		if index%4 == 1 {
			instance.Nest.HasControls = true
			instance.Nest.Controls.HomingType = uint8(index / 4 % 3)
			instance.Nest.Radius = wanderDueHomeRadius
		}
		if index%5 == 2 {
			instance.Nest.X, mover.Pose.X = wanderDueSeamX, wanderDueSeamX
		}
		if index%7 == 3 {
			mover = monster.NewSpawnMover(instance, *now)
			mover.Pose.Heading = 0
			mover.Activity = monster.ActivityCadence{Interval: uint16(1000 + index), LastCheck: uint32(*now)}
		}
		state.instances.set(gid, instance)
		ops.Monsters.CommitMover(monsterTestDivision, gid, mover)
	}
	return ops, sessions, now, gids
}

/*
================
wakeEveryTick

The rule before this one: every walking or spawning monster and every
corpse is due at the next leg, whatever the scheduler armed.
================
*/
func wakeEveryTick(ops *MonsterMoverOps, gids []uint32) {
	state := ops.Monsters.division(monsterTestDivision)
	for _, gid := range gids {
		mover, ok := ops.Monsters.Mover(monsterTestDivision, gid)
		if !ok {
			continue
		}
		if mover.Mode() == monster.MoverWandering || mover.Mode() == monster.MoverSpawning || state.instances.isDead(gid) {
			state.behavior.set(gid, 0)
		}
	}
}

/*
================
wanderDueEvents

What reaches the monsters from outside the leg, the same in both worlds:
a blow that turns a walker on its attacker, a slow that retimes walks and
its end, and a death.
================
*/
func wanderDueEvents(t *testing.T, ops *MonsterMoverOps, gids []uint32, leg int, now int64) {
	t.Helper()
	monsters := ops.Monsters
	switch leg {
	case 60, 700:
		for index := 0; index < len(gids); index += 9 {
			monsters.ArmRetaliation(monsterTestDivision, gids[index], PlayerObjectID(1))
		}
	case 90, 640:
		record := abnormal.Record{Status: abnormal.Frostbite, Level: 1, DurationMs: 2000, SourceGID: wanderDueHitter}
		for index := 1; index < len(gids); index += 3 {
			if target, _ := monsters.Get(monsterTestDivision, gids[index]); target.CurrentHP != 0 {
				applyRecords(t, monsters, monsterTestDivision, gids[index], wanderDueHitter, 0, record)
			}
		}
	case 150, 760:
		for index := 2; index < len(gids); index += 11 {
			if target, _ := monsters.Get(monsterTestDivision, gids[index]); target.CurrentHP != 0 {
				applyRecords(t, monsters, monsterTestDivision, gids[index], wanderDueHitter, target.CurrentHP)
			}
		}
	}
	for _, gid := range gids {
		if plan, due := monsters.PlanAbnormalUpdate(monsterTestDivision, gid, now); due {
			monsters.CommitAbnormalUpdate(plan, now)
		}
	}
}

/*
================
TestWanderDueMatchesTheEveryTickWake

A minute and a half of the seeded world, the viewer walking away and back
so walks are suspended and resumed. The production rule and the
every-tick wake must tell the same story.
================
*/
func TestWanderDueMatchesTheEveryTickWake(t *testing.T) {
	production, sessions, now, gids := wanderDueWorld(t)
	reference, _, referenceNow, _ := wanderDueWorld(t)
	viewer := sessions[0]
	productionSteps, referenceSteps := 0, 0
	seen := map[monster.MoverMode]int{}
	crossed, sighted := 0, 0
	for leg := 0; leg < wanderDueLegs; leg++ {
		viewer.World.Spawn.RegionID = monsterTestRegion
		viewer.World.Spawn.X = wanderDueStrollX + wanderDueStroll*float64(leg)
		if leg >= 300 && leg < 500 {
			viewer.World.Spawn.RegionID += 0x0404
		}
		walking := map[uint32]bool{}
		for _, gid := range gids {
			mover, _ := production.Monsters.Mover(monsterTestDivision, gid)
			walking[gid] = mover.Mode() == monster.MoverWandering
		}
		*now = seededLegBaseMs + int64(leg)*wanderDueLegMs
		*referenceNow = *now
		wanderDueEvents(t, production, gids, leg, *now)
		wanderDueEvents(t, reference, gids, leg, *now)
		wakeEveryTick(reference, gids)
		got, _ := idleDueLeg(production, []SessionSnapshot{viewer}, *now)
		want, _ := idleDueLeg(reference, []SessionSnapshot{viewer}, *now)
		productionSteps += sleeperSteps(production)
		referenceSteps += sleeperSteps(reference)
		if got != want {
			t.Fatalf("leg %d: the production due published differently from the every-tick wake\nproduction:\n%s\nreference:\n%s", leg, got, want)
		}
		if got, want := idleDueMovers(t, production, gids), idleDueMovers(t, reference, gids); got != want {
			t.Fatalf("leg %d: movers differ from the every-tick wake\nproduction:\n%s\nreference:\n%s", leg, got, want)
		}
		for _, gid := range gids {
			mover, _ := production.Monsters.Mover(monsterTestDivision, gid)
			seen[mover.Mode()]++
			if mover.InFlight(*now) && mover.From.RegionID != mover.To.RegionID {
				crossed++
			}
			if walking[gid] && mover.TargetGID() != 0 && !mover.Retaliating() {
				sighted++
			}
		}
	}
	for _, mode := range []monster.MoverMode{monster.MoverSpawning, monster.MoverIdle, monster.MoverWandering, monster.MoverPending, monster.MoverChasing, monster.MoverReturning} {
		if seen[mode] == 0 {
			t.Errorf("the run never showed a %v monster", mode)
		}
	}
	if crossed == 0 || sighted == 0 {
		t.Errorf("the run walked %d legs across a region seam and %d monsters sighted the viewer in their walk, want some of both", crossed, sighted)
	}
	if productionSteps*2 > referenceSteps {
		t.Fatalf("the production due took %d steps against the wake's %d: walking monsters are not sleeping", productionSteps, referenceSteps)
	}
	t.Logf("%d legs, %d actors: walkers, spawns and corpses took %d steps, under the every-tick wake %d; modes %v, seam walks %d, sightings %d",
		wanderDueLegs, wanderDueActors, productionSteps, referenceSteps, seen, crossed, sighted)
}

/*
================
sleeperSteps

The last leg's steps over the monsters this rule lets sleep: walkers, and
the spawns and corpses its census counts together as other.
================
*/
func sleeperSteps(ops *MonsterMoverOps) int {
	return ops.lastLeg.modeSteps[stepModeWandering] + ops.lastLeg.modeSteps[stepModeOther]
}

/*
================
walkingMonster

A fixture monster on a straight ten-second walk of 80 units that started
at start, its wander state ending long after it, its cadence 1.5 s.
================
*/
func walkingMonster(t *testing.T, start int64) (*MonsterMoverOps, uint32) {
	t.Helper()
	ops, instance := monsterLegFixture(t, passiveTactics())
	ops.TacticsFor = nil
	ops.Monsters.SetTimeSource(func() time.Time { return time.UnixMilli(start) })
	mover, _ := ops.Monsters.Mover(monsterTestDivision, instance.Gid)
	mustMoverTransition(&mover, monster.MoverEventStartWander, 0)
	mover.From = monster.Pose{RegionID: monsterTestRegion, X: 1000, Y: 20, Z: 1000}
	mover.To = monster.Pose{RegionID: monsterTestRegion, X: 1080, Y: 20, Z: 1000}
	mover.Pose = mover.From
	mover.DepartMs, mover.ArriveMs = start, start+10000
	mover.BehaviorDeadlineMs = start + 60000
	mover.Activity = monster.ActivityCadence{Interval: 1500, LastCheck: uint32(start)}
	ops.Monsters.CommitMover(monsterTestDivision, instance.Gid, mover)
	return ops, instance.Gid
}

/*
================
TestWanderDueIsTheFirstTimeTheWalkCanAct

Each row changes one fact of a walking monster and names the due the
scheduler must arm: the earliest time its step may act, or the next tick
where the fact cannot be proven ahead. The last rows set the walk beside
the restart of the timers' uint32 clock (acquisitionTimerDue).
================
*/
func TestWanderDueIsTheFirstTimeTheWalkCanAct(t *testing.T) {
	const start, walked = int64(100000), int64(200)
	const now = start + walked
	const nextTick, cadence = now + 1, start + 1501
	type facts struct {
		mover    *monster.MoverState
		instance *monster.Instance
		state    *divisionMonsterState
	}
	scans := func(f facts, last int64, interval uint32) {
		f.instance.Nest.PolicyPinned, f.instance.Nest.Aggressive = true, true
		timers := monster.NewAITimeManager()
		timers.SetTimer(monster.TimerIDAcquisition, interval, 0, 0, false, func() uint32 { return 0 })
		timers.CheckTimer(monster.TimerIDAcquisition, uint32(last))
		f.state.aiTimers = map[uint32]*monster.AITimeManager{f.instance.Gid: timers}
	}
	controlled := func(f facts, homing uint8, radius float64) {
		f.instance.Nest.HasControls = true
		f.instance.Nest.Controls.HomingType, f.instance.Nest.Radius = homing, radius
	}
	cases := []struct {
		name   string
		change func(facts)
		want   int64
	}{
		{"an undisturbed walk waits for its cadence", func(facts) {}, cadence},
		{"a lapsed cadence is due at once", func(f facts) { f.mover.Activity.LastCheck -= 5000 }, nextTick},
		{"a row the gate never suspends waits for its arrival", func(f facts) { f.instance.Nest.NativeTacticsFlags = 0x80 }, start + 10000},
		{"the wander state may end before both", func(f facts) { f.mover.BehaviorDeadlineMs = start + 900 }, start + 901},
		{"the arrival may come first", func(f facts) { f.mover.ArriveMs = start + 700 }, start + 700},
		{"a landed walk is due at once", func(f facts) { f.mover.ArriveMs = now }, nextTick},
		{"a walk inside its home waits", func(f facts) { controlled(f, 0, 82) }, cadence},
		{"a walk that ends outside its home cannot be proven", func(f facts) { controlled(f, 0, 80) }, nextTick},
		{"the wider home of type 1 holds the same walk", func(f facts) { controlled(f, 1, 60) }, cadence},
		{"a type 2 home has no edge", func(f facts) { controlled(f, 2, 1) }, cadence},
		{"a walk into another region cannot be proven", func(f facts) { f.mover.To.RegionID++ }, nextTick},
		{"a nest on the other plane detaches the monster", func(f facts) { f.instance.Nest.RegionID |= 0x8000 }, nextTick},
		{"a detached monster has no nest to lose", func(f facts) { f.instance.Nest.RegionID |= 0x8000; f.instance.NestDetached = true }, cadence},
		{"an Enraged unique answers to its own leash", func(f facts) { f.instance.Ref.EnragedOf = 1 }, nextTick},
		{"a stunned monster is stepped", func(f facts) { f.instance.Motion = monster.MotionHold{State: 9, UntilMs: now + 5000} }, nextTick},
		{"a status keeps the step", func(f facts) { f.instance.Abnormal = &abnormal.Block{Mask: 1} }, nextTick},
		{"an aggressive monster waits for its scan", func(f facts) { scans(f, now-1000, 1100) }, now + 100},
		{"a lapsed scan is due at once", func(f facts) { scans(f, now-3000, 1100) }, nextTick},
		{"an aggressive monster without a timer yet is stepped", func(f facts) { f.instance.Nest.PolicyPinned, f.instance.Nest.Aggressive = true, true }, nextTick},
	}
	due := func(now int64, change func(facts)) int64 {
		ops, gid := walkingMonster(t, now-walked)
		monsters := ops.Monsters
		state := monsters.division(monsterTestDivision)
		instance := state.instances.get(gid)
		mover, _ := monsters.Mover(monsterTestDivision, gid)
		change(facts{&mover, &instance, state})
		state.instances.set(gid, instance)
		state.movers.set(gid, mover)
		schedule, _ := state.movers.schedule(gid)
		resident, _ := state.instances.hotRowPtr(gid)
		return monsters.nextBehaviorDue(state, gid, schedule, resident, now)
	}
	for _, c := range cases {
		if got := due(now, c.change); got != c.want {
			t.Errorf("%s: due at +%d ms, want +%d", c.name, got-start, c.want-start)
		}
	}
	for _, c := range []struct {
		name            string
		now, scan, want int64
	}{
		{"before the restart the next scan is known, even behind it", clockRestart - 100, clockRestart - 1000, clockRestart + 100},
		{"for one interval behind the restart the timer decides", clockRestart + 200, clockRestart + 10, clockRestart + 201},
		{"after that the next scan is known again", clockRestart + 1100, clockRestart + 1000, clockRestart + 2100},
	} {
		if got := due(c.now, func(f facts) { scans(f, c.scan, 1100) }); got != c.want {
			t.Errorf("%s: due at %+d ms, want %+d", c.name, got-clockRestart, c.want-clockRestart)
		}
	}
}

/*
================
TestWalkerSightsAcrossTheClockRestart

The scan's timer runs on a uint32 clock that starts again from zero
every 49.7 days, and for one interval after that its fire test wraps
and fires early (fireAITimer). A walker that has just scanned an empty
field takes the player who comes into sight one leg later at the same
leg as one stepped every tick: a whole interval after its scan on
either side of the restart, at once in the interval behind it.
================
*/
func TestWalkerSightsAcrossTheClockRestart(t *testing.T) {
	const wholeInterval = int(clockRestartScanMs / wanderDueLegMs)
	for _, c := range []struct {
		name  string
		start int64
		want  int
	}{
		{"an ordinary clock", 100000, wholeInterval},
		{"scan and next scan before the restart", clockRestart - 2*clockRestartScanMs, wholeInterval},
		{"the restart between scan and next scan", clockRestart - clockRestartScanMs/2, wholeInterval},
		{"a scan just after the restart", clockRestart + 10, 1},
		{"a scan one interval after the restart", clockRestart + clockRestartScanMs, wholeInterval},
	} {
		if got := sightingLeg(t, c.start, false); got != c.want {
			t.Errorf("%s: the walker sighted the player at leg %d, want %d", c.name, got, c.want)
		}
		if got := sightingLeg(t, c.start, true); got != c.want {
			t.Errorf("%s: stepped every tick it sighted the player at leg %d, want %d", c.name, got, c.want)
		}
	}
}

/*
================
sightingLeg

The first leg at which an aggressive walker holds the player who stood
one stride out of its sight when it scanned at leg zero.
================
*/
func sightingLeg(t *testing.T, start int64, everyTick bool) int {
	t.Helper()
	ops, gid := walkingMonster(t, start)
	state := ops.Monsters.division(monsterTestDivision)
	instance := state.instances.get(gid)
	instance.Nest.PolicyPinned, instance.Nest.Aggressive = true, true
	instance.Nest.SightRange = clockRestartSight
	state.instances.set(gid, instance)
	timers := monster.NewAITimeManager()
	timers.SetTimer(monster.TimerIDAcquisition, uint32(clockRestartScanMs), 0, 0, false, func() uint32 { return 0 })
	state.aiTimers = map[uint32]*monster.AITimeManager{gid: timers}
	from := 1000.0
	for leg := 0; leg <= 2*int(clockRestartScanMs/wanderDueLegMs); leg++ {
		distance := clockRestartSight + 3.0
		if leg > 0 {
			distance = clockRestartSight - 3.0
		}
		if everyTick {
			wakeEveryTick(ops, []uint32{gid})
		}
		ops.RunMonsterLeg(start+int64(leg)*wanderDueLegMs, []SessionSnapshot{playerSessionAt(1, from+distance, from)}, &fakePusher{})
		if mover, _ := ops.Monsters.Mover(monsterTestDivision, gid); mover.TargetGID() == PlayerObjectID(1) {
			return leg
		}
	}
	return -1
}

/*
================
TestStatusOnAWalkWakesItsMonster

A slow retimes the walk and a root stops it: the due armed on the old
arrival is void either way, so the monster must step at the next leg.
================
*/
func TestStatusOnAWalkWakesItsMonster(t *testing.T) {
	const start = int64(100000)
	for _, status := range []abnormal.Status{abnormal.Frostbite, abnormal.Root} {
		ops, gid := walkingMonster(t, start)
		monsters := ops.Monsters
		monsters.SetAbnormalContext(testAbnormalContext{})
		state := monsters.division(monsterTestDivision)
		state.behavior.set(gid, start+10000)
		record := abnormal.Record{Status: status, Level: 1, Grade: 1, DurationMs: 5000, SourceGID: wanderDueHitter}
		applyRecords(t, monsters, monsterTestDivision, gid, wanderDueHitter, 0, record)
		woken := false
		for _, ref := range state.behavior.takeDue(start, nil) {
			woken = woken || ref.gid == gid
		}
		if !woken {
			t.Errorf("status %d: the walker still sleeps to its old arrival", status)
		}
	}
}

/*
================
TestSpawnHoldAndCorpseSleep

A spawned monster is not stepped between its first leg and the end of its
hold, and the leg at the end of the hold steps it. A corpse is stepped
once a second.
================
*/
func TestSpawnHoldAndCorpseSleep(t *testing.T) {
	const start = int64(100000)
	ops, instance := monsterLegFixture(t, passiveTactics())
	ops.TacticsFor = nil
	clock := start
	monsters := ops.Monsters
	monsters.SetTimeSource(func() time.Time { return time.UnixMilli(clock) })
	mover := monster.NewSpawnMover(instance, start)
	mover.Activity = monster.ActivityCadence{Interval: 1000, LastCheck: uint32(start) - 5000}
	monsters.CommitMover(monsterTestDivision, instance.Gid, mover)
	viewer := playerSessionAt(1, 1050, 1000)
	steps := func(from, to int64) int {
		count := 0
		for clock = from; clock < to; clock += wanderDueLegMs {
			ops.RunMonsterLeg(clock, []SessionSnapshot{viewer}, &fakePusher{})
			count += ops.lastLeg.steps
		}
		return count
	}
	// The other fixture monster has no speed and idles; count it out.
	idle := monsterInstanceByRefIn(t, monsters, 2000, monsterTestRegion)
	monsters.Defeat(monsterTestDivision, idle.Gid, time.UnixMilli(start))
	if got := steps(start, start+monster.RetailSpawnHoldMs); got != 1 {
		t.Errorf("the hold took %d steps, want the first leg's one", got)
	}
	steps(start+monster.RetailSpawnHoldMs, start+monster.RetailSpawnHoldMs+wanderDueLegMs)
	if after, _ := monsters.Mover(monsterTestDivision, instance.Gid); after.Mode() == monster.MoverSpawning {
		t.Error("the leg at the end of the hold did not end it")
	}
	applyRecords(t, monsters, monsterTestDivision, instance.Gid, wanderDueHitter, instance.CurrentHP)
	from := clock
	const seconds = 5
	if got := steps(from, from+seconds*corpseRecheckMs); got > seconds+1 {
		t.Errorf("the corpse took %d steps in %d s", got, seconds)
	}
}
