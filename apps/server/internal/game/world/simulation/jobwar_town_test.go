/*
===========================================================================

jobwar_town_test.go - the job war Behemoth walks into a town and stays

Port-only, not native (SRO_JOB_WAR). The Donwhang - Hotan road ends in
Hotan (region 23688, _RefRegion.IsBattleField 0). The ordinary monster
leg makes any monster standing in a town vanish (vanishInSafeZone); the
event actor alone is spared, so the run arrives instead of being
interrupted at the town border. A training dummy and every native
monster keep the native vanish.

===========================================================================
*/
package simulation

import (
	"testing"
	"time"
)

const (
	// hotanApproachRegion holds the shipped road's waypoint 85, the
	// last one outside Hotan; hotanTownRegion holds waypoint 86, the
	// first inside it.
	hotanApproachRegion = 23689
	hotanTownRegion     = 23688
	// jobWarTownTestStartMs is the injected clock's start (Unix ms).
	jobWarTownTestStartMs = 1_784_000_000_000
	// jobWarTownTestTickMs spaces the monster legs, about the
	// simulation's cadence as the job war tick sees it.
	jobWarTownTestTickMs = 1000
)

var (
	// hotanApproach is waypoint 85's neighbourhood on the road: the
	// leg into Hotan starts here, inside 23689.
	hotanApproach = Spawn{RegionID: hotanApproachRegion, X: 81, Y: 11, Z: 481}
	// hotanEntry is the shipped road's waypoint 86, inside Hotan.
	hotanEntry = Spawn{RegionID: hotanTownRegion, X: 1541, Y: 11, Z: 481}
)

/*
================
walkBehemothIntoHotan

Spawns the Behemoth at waypoint 85, lets mark adjust its reference,
starts one MoveJobWar leg to waypoint 86 inside Hotan, advances the
clock one second past the leg's end and runs one production monster
leg (RunMonsterLeg) there. Reports whether the actor is still
registered and the region the leg left it in.
================
*/
func walkBehemothIntoHotan(t *testing.T, mark func(s *MonsterState, gid uint32)) (alive bool, region uint16) {
	t.Helper()
	s := jobWarState(t)
	clock := time.UnixMilli(jobWarTownTestStartMs)
	s.SetTimeSource(func() time.Time { return clock })
	behemoth := spawnJobWar(t, s, hotanApproach)
	ops := &MonsterMoverOps{Monsters: s}
	move := ops.MoveJobWar(behemoth.Gid, hotanEntry)
	if move.Blocked || move.Arrived {
		t.Fatalf("leg refused: %+v", move)
	}
	// The mark changes after the leg starts: MoveJobWar walks only the
	// event actor.
	if mark != nil {
		mark(s, behemoth.Gid)
	}
	mover, _ := s.Mover("gm", behemoth.Gid)
	region = mover.LiveRegionAt(move.ArriveMs)
	clock = time.UnixMilli(move.ArriveMs + jobWarTownTestTickMs)
	ops.RunMonsterLeg(clock.UnixMilli(), nil, &fakePusher{})
	_, alive = s.Get("gm", behemoth.Gid)
	return alive, region
}

/*
================
jobWarSetTrainingDummy

Turns the Behemoth into a training dummy in place: scripted, but not
the event actor.
================
*/
func jobWarSetTrainingDummy(s *MonsterState, gid uint32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject("gm", gid)
	row, _ := state.instances.lookup(gid)
	row.Ref.EventActor, row.Ref.TrainingDummy = false, true
	state.instances.set(gid, row)
}

/*
================
TestJobWarBehemothSurvivesEnteringATown

The leg from waypoint 85 into waypoint 86 (Hotan, a town) keeps the
event actor alive. The same leg with the event-actor mark taken away,
or turned into a training dummy, vanishes as natively: the exemption
is the event actor's alone, not every scripted actor's.
================
*/
func TestJobWarBehemothSurvivesEnteringATown(t *testing.T) {
	if !SafeZoneRegion(hotanTownRegion) || SafeZoneRegion(hotanApproachRegion) {
		t.Fatalf("premise: %d safe=%v %d safe=%v", hotanTownRegion, SafeZoneRegion(hotanTownRegion),
			hotanApproachRegion, SafeZoneRegion(hotanApproachRegion))
	}
	alive, region := walkBehemothIntoHotan(t, nil)
	if region != hotanTownRegion {
		t.Fatalf("the leg ended in region %d, want %d", region, hotanTownRegion)
	}
	if !alive {
		t.Fatal("the Behemoth vanished on entering Hotan: the run would be interrupted instead of arriving")
	}
	if alive, _ := walkBehemothIntoHotan(t, func(s *MonsterState, gid uint32) { jobWarSetEventActor(s, gid, false) }); alive {
		t.Fatal("an ordinary monster stayed in Hotan: the native town vanish no longer applies")
	}
	if alive, _ := walkBehemothIntoHotan(t, jobWarSetTrainingDummy); alive {
		t.Fatal("a training dummy stayed in Hotan: only the event actor is exempt")
	}
}

/*
================
TestJobWarBehemothCrossesTheTownBorder

The same leg with a monster leg every second: the live pose crosses
from 23689 into 23688 mid-leg (about 2.3 s after waypoint 85), which is
where vanishInSafeZone would weigh it, and the Behemoth stays through
the whole leg.
================
*/
func TestJobWarBehemothCrossesTheTownBorder(t *testing.T) {
	s := jobWarState(t)
	start := int64(jobWarTownTestStartMs)
	clock := time.UnixMilli(start)
	s.SetTimeSource(func() time.Time { return clock })
	behemoth := spawnJobWar(t, s, hotanApproach)
	ops := &MonsterMoverOps{Monsters: s}
	move := ops.MoveJobWar(behemoth.Gid, hotanEntry)
	if move.Blocked || move.Arrived {
		t.Fatalf("leg refused: %+v", move)
	}
	mover, _ := s.Mover("gm", behemoth.Gid)
	crossed := false
	for now := start + jobWarTownTestTickMs; now <= move.ArriveMs+jobWarTownTestTickMs; now += jobWarTownTestTickMs {
		clock = time.UnixMilli(now)
		region := mover.LiveRegionAt(now)
		crossed = crossed || region == hotanTownRegion
		ops.RunMonsterLeg(now, nil, &fakePusher{})
		if _, _, alive := s.JobWarHP(behemoth.Gid); !alive {
			t.Fatalf("lost at +%d ms in region %d", now-start, region)
		}
	}
	if !crossed {
		t.Fatal("premise: the leg never entered the town")
	}
}
