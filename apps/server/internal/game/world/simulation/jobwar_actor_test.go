/*
===========================================================================

jobwar_actor_test.go - the job war Behemoth's lifecycle and debit rules

Port-only, not native (SRO_JOB_WAR). Ported from the caravan proof of
concept; the account grouping and the contribution floor are new.

===========================================================================
*/
package simulation

import (
	"bytes"
	"math"
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

// jobWarTestSpeed is the speed the tests spawn the Behemoth with.
const jobWarTestSpeed = 35

/*
================
jobWarState

A GM monster state holding every caravan animal's reference as
AppendJobWarActor builds them from the state's Mangnyang.
================
*/
func jobWarState(t *testing.T) *MonsterState {
	t.Helper()
	s, _ := gmMonsterState(t, 0)
	template, err := monster.AppendJobWarActor(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1933: s.template.Refs[1],
	}, nil), true)
	if err != nil {
		t.Fatal(err)
	}
	for _, actor := range monster.JobWarActors {
		s.template.Refs[actor.Ref] = template.Refs[actor.Ref]
	}
	return s
}

/*
================
TestJobWarSpawnsEachAnimal

Every caravan animal spawns as an event actor of its own reference and
name on the Behemoth's numbers (the event's balance); a reference that
is no caravan animal is refused.
================
*/
func TestJobWarSpawnsEachAnimal(t *testing.T) {
	s := jobWarState(t)
	behemoth := spawnJobWar(t, s, Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449})
	for i, actor := range monster.JobWarActors {
		gid, ok := s.SpawnJobWarAs("gm", actor.Ref, Spawn{RegionID: 0x655e, X: 260 + float64(i)*10, Y: 85, Z: 449}, jobWarTestSpeed)
		if !ok {
			t.Fatalf("%s: spawn refused", actor.Name)
		}
		got, _ := s.Get("gm", gid)
		if got.Ref.RefObjID != actor.Ref || !got.Ref.EventActor || got.Ref.Codename != actor.Codename || got.Ref.Name != actor.Name {
			t.Fatalf("%s: reference %+v", actor.Name, got.Ref)
		}
		if got.Ref.Level != behemoth.Ref.Level || got.EffectiveMaxHP() != behemoth.EffectiveMaxHP() || got.Ref.PhysicalDefense != behemoth.Ref.PhysicalDefense {
			t.Fatalf("%s: not on the Behemoth's numbers: level %d hp %d", actor.Name, got.Ref.Level, got.EffectiveMaxHP())
		}
		if monster.JobWarActorName(actor.Ref) != actor.Name {
			t.Fatalf("%s: notice name %q", actor.Name, monster.JobWarActorName(actor.Ref))
		}
	}
	if _, ok := s.SpawnJobWarAs("gm", 3914, Spawn{RegionID: 0x655e, X: 300, Y: 85, Z: 449}, jobWarTestSpeed); ok {
		t.Fatal("a transport that is no caravan animal spawned")
	}
}

/*
================
spawnJobWar
================
*/
func spawnJobWar(t *testing.T, s *MonsterState, at Spawn) monster.Instance {
	t.Helper()
	gid, ok := s.SpawnJobWar("gm", at, jobWarTestSpeed)
	if !ok {
		t.Fatal("job war spawn refused")
	}
	behemoth, ok := s.Get("gm", gid)
	if !ok {
		t.Fatal("job war Behemoth absent after its spawn")
	}
	return behemoth
}

/*
================
strikeJobWar

One debit at the switches with a 100,000 HP bar.
================
*/
func strikeJobWar(c *jobWarSwitches, credit, hp, damage uint32, nowMs int64) uint32 {
	return c.debit(jobWarDebit{kind: "hit", gid: 1, credit: credit, hp: hp, maxHP: 100000, damage: damage, nowMs: nowMs})
}

/*
================
TestJobWarWalksAcrossARegionWithNoViewer

Spawned and sent east across the 0x655e/0x655f border with no session at
all, the Behemoth walks: the live pose changes region half way and
arrives, and the monster AI never adds a frame of its own. A move while
the leg is in flight leaves it alone; one at the goal reports arrival.
================
*/
func TestJobWarWalksAcrossARegionWithNoViewer(t *testing.T) {
	s := jobWarState(t)
	clock := time.UnixMilli(1_000_000)
	s.SetTimeSource(func() time.Time { return clock })
	behemoth := spawnJobWar(t, s, Spawn{RegionID: 0x655e, X: 1800, Y: 85, Z: 449})
	if !behemoth.NestDetached || behemoth.Nest.Respawn {
		t.Fatal("the Behemoth must be detached and never respawn (dormancy needs a respawning nest)")
	}
	ops := &MonsterMoverOps{Monsters: s}
	now := s.nowMillis()
	goal := Spawn{RegionID: 0x655f, X: 200, Y: 85, Z: 449}
	move := ops.MoveJobWar(behemoth.Gid, goal)
	if move.Blocked || move.Arrived || len(move.Frames) == 0 || move.Division != "gm" {
		t.Fatalf("segment refused: %+v", move)
	}
	mover, _ := s.Mover("gm", behemoth.Gid)
	if mover.ArriveMs <= now || move.ArriveMs != mover.ArriveMs {
		t.Fatal("no walk in flight", mover.ArriveMs, move.ArriveMs, now)
	}
	half := now + (mover.ArriveMs-now)/2
	if pose := mover.LivePoseAt(half, nil); pose.RegionID != 0x655f {
		t.Fatalf("half way pose %+v, want region 0x655f", pose)
	}
	for _, at := range []int64{now + 1000, half, mover.ArriveMs + 1000} {
		live, _ := s.Get("gm", behemoth.Gid)
		if ai, private := ops.advanceInstance("gm", live, nil, at); len(ai) != 0 || len(private) != 0 {
			t.Fatal("monster AI stepped the Behemoth", ai, private)
		}
	}
	if pose := mover.LivePoseAt(mover.ArriveMs, nil); pose.RegionID != 0x655f || pose.X != 200 {
		t.Fatalf("arrival %+v", pose)
	}
	clock = time.UnixMilli(half)
	if again := ops.MoveJobWar(behemoth.Gid, goal); again.Blocked || again.Arrived || len(again.Frames) != 0 || again.ArriveMs != mover.ArriveMs {
		t.Fatalf("a move in flight restarted the leg: %+v", again)
	}
	clock = time.UnixMilli(mover.ArriveMs + 1)
	if done := ops.MoveJobWar(behemoth.Gid, goal); !done.Arrived || done.Blocked || len(done.Frames) != 0 {
		t.Fatalf("at the goal: %+v", done)
	}
	if unknown := ops.MoveJobWar(behemoth.Gid+1, goal); !unknown.Blocked {
		t.Fatalf("an unknown gid walked: %+v", unknown)
	}
}

/*
================
TestJobWarHitFloorHealDespawn

A hit far above its health leaves the Behemoth at the floor, alive. Heal
restores it; despawn removes it.
================
*/
func TestJobWarHitFloorHealDespawn(t *testing.T) {
	s := jobWarState(t)
	behemoth := spawnJobWar(t, s, Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449})
	hit := s.ApplyDamageSequence("gm", behemoth.Gid, behemoth.CurrentHP, []MonsterDamagePlan{{GID: behemoth.Gid, Damage: 1000}})
	if len(hit) != 1 || hit[0].CurrentHP != behemoth.CurrentHP-1000 || hit[0].Fatal {
		t.Fatal("ordinary hit", hit)
	}
	hit = s.ApplyDamageSequence("gm", behemoth.Gid, hit[0].CurrentHP, []MonsterDamagePlan{{GID: behemoth.Gid, Damage: 10000000}})
	if len(hit) != 1 || hit[0].CurrentHP != JobWarHPFloor || hit[0].Fatal {
		t.Fatal("overkill hit", hit)
	}
	var c jobWarSwitches
	if strikeJobWar(&c, 0, JobWarHPFloor, 50, 0) != 0 || strikeJobWar(&c, 0, 100, 30, 0) != 30 || strikeJobWar(&c, 0, 100, 500, 0) != 99 {
		t.Fatal("debit floor")
	}
	c.damagePct.Store(10)
	scaled, tiny := strikeJobWar(&c, 0, 100000, 45111, 0), strikeJobWar(&c, 0, 100000, 3, 0)
	c.damagePct.Store(0)
	if scaled != 4511 || tiny != 1 {
		t.Fatal("damage percent", scaled, tiny)
	}
	c.immune.Store(true)
	if immune := strikeJobWar(&c, 0, 100000, 45111, 0); immune != 0 {
		t.Fatal("immune Behemoth took", immune)
	}
	s.HealJobWar(behemoth.Gid)
	if hp, maxHP, ok := s.JobWarHP(behemoth.Gid); !ok || hp != behemoth.CurrentHP || maxHP != behemoth.EffectiveMaxHP() {
		t.Fatal("heal", hp, maxHP, ok)
	}
	s.DespawnJobWar(behemoth.Gid)
	if _, ok := s.Get("gm", behemoth.Gid); ok {
		t.Fatal("the Behemoth outlived its despawn")
	}
	if _, _, ok := s.JobWarHP(behemoth.Gid); ok {
		t.Fatal("a despawned Behemoth still reports HP")
	}
	if s.SetJobWarHP(behemoth.Gid, 10) {
		t.Fatal("a despawned Behemoth took an HP set")
	}
}

/*
================
TestJobWarScaledHitReachesTheFloor

The damage percent scales the strike's own damage, not the HP it could
take: a strike worth more than the HP left still takes the Behemoth to
the floor (live, 2026-11-23: scaling the clamped debit took 5 percent of
the HP left each time, so it never got there and dropped no goods).
================
*/
func TestJobWarScaledHitReachesTheFloor(t *testing.T) {
	s := jobWarState(t)
	behemoth := spawnJobWar(t, s, Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449})
	s.SetJobWarDamagePercent(5)
	if !s.SetJobWarHP(behemoth.Gid, 300) {
		t.Fatal("set hp refused")
	}
	if hp, _, _ := s.JobWarHP(behemoth.Gid); hp != 300 {
		t.Fatal("set hp", hp)
	}
	hit := s.ApplyDamageSequence("gm", behemoth.Gid, 300, []MonsterDamagePlan{{GID: behemoth.Gid, Damage: 6000}})
	if len(hit) != 1 || hit[0].CurrentHP != JobWarHPFloor || hit[0].Fatal {
		t.Fatal("a 6000 strike at 5 percent from 300 HP", hit)
	}
	if !s.SetJobWarHP(behemoth.Gid, 0) {
		t.Fatal("set hp 0 refused")
	}
	if hp, _, _ := s.JobWarHP(behemoth.Gid); hp != JobWarHPFloor {
		t.Fatal("an HP set went below the floor", hp)
	}
}

/*
================
TestJobWarTakesNoStatus

A strike's stun never lands on the Behemoth: a status would stall its
route walk (live, 2026-11-23: a stunned Behemoth skipped waypoints).
================
*/
func TestJobWarTakesNoStatus(t *testing.T) {
	s := jobWarState(t)
	s.SetAbnormalContext(testAbnormalContext{})
	behemoth := spawnJobWar(t, s, Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449})
	stun := abnormal.Record{Status: abnormal.Stun, Grade: 3, DurationMs: 3000, SourceGID: 9, SourceName: "caster"}
	r := applyRecords(t, s, "gm", behemoth.Gid, 9, 1, stun)
	if r.Instance.AbnormalMask() != 0 || r.Abnormal.MaskChanged || r.Instance.Motion.StateAt(math.MaxInt64-1) != 0 {
		t.Fatalf("stun landed: mask %#x motion %+v", r.Instance.AbnormalMask(), r.Instance.Motion)
	}
}

/*
================
TestJobWarGroupScale

Four attackers within the window take n^-2/3 of the debit each; one
whose last hit is past the window no longer counts.
================
*/
func TestJobWarGroupScale(t *testing.T) {
	var c jobWarSwitches
	c.damagePct.Store(100)
	now := int64(1_000_000)
	if got := strikeJobWar(&c, 11, 100000, 1000, now); got != 1000 {
		t.Fatal("alone", got)
	}
	for _, source := range []uint32{12, 13} {
		strikeJobWar(&c, source, 100000, 1000, now)
	}
	if got := strikeJobWar(&c, 14, 100000, 1000, now); got != 396 || c.attackers(now) != 4 {
		t.Fatal("four attackers", got, c.attackers(now))
	}
	now += jobWarAttackerWindowMs + 1
	if got := strikeJobWar(&c, 11, 100000, 1000, now); got != 1000 {
		t.Fatal("the others left the window", got)
	}
	c.windowMs.Store(10)
	strikeJobWar(&c, 12, 100000, 1000, now)
	if c.attackers(now+11) != 1 {
		t.Fatal("a shorter window kept the group")
	}
}

/*
================
TestJobWarGroupCountsAccounts

Two characters of one account count once: gids 11 and 12 belong to
account "a", 13 to "b", and each hits within the window. An unknown gid
keys by itself.
================
*/
func TestJobWarGroupCountsAccounts(t *testing.T) {
	s := jobWarState(t)
	accounts := map[uint32]string{11: "a", 12: "a", 13: "b"}
	s.SetJobWarAccountOf(func(gid uint32) (string, bool) {
		account, ok := accounts[gid]
		return account, ok
	})
	behemoth := spawnJobWar(t, s, Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449})
	hp := behemoth.CurrentHP
	for _, credit := range []uint32{11, 12, 13} {
		hit := s.ApplyDamageSequence("gm", behemoth.Gid, hp, []MonsterDamagePlan{{GID: behemoth.Gid, CreditGID: credit, Damage: 1000}})
		if len(hit) != 1 {
			t.Fatal("hit refused", credit)
		}
		hp = hit[0].CurrentHP
	}
	if n := s.JobWarAttackers(); n != 2 {
		t.Fatalf("attackers %d, want 2 accounts", n)
	}
	hit := s.ApplyDamageSequence("gm", behemoth.Gid, hp, []MonsterDamagePlan{{GID: behemoth.Gid, CreditGID: 99, Damage: 1000}})
	if len(hit) != 1 || s.JobWarAttackers() != 3 {
		t.Fatalf("an unknown gid did not count by itself: %d", s.JobWarAttackers())
	}
	s.ResetJobWarAttackers()
	if n := s.JobWarAttackers(); n != 1 {
		t.Fatalf("after the reset %d, want the floor of 1", n)
	}
}

/*
================
TestJobWarGroupNeedsContribution

At a 5 percent contribution floor, an account whose window damage is
4 percent of the bar does not count; one at 6 percent does.
================
*/
func TestJobWarGroupNeedsContribution(t *testing.T) {
	s := jobWarState(t)
	s.SetJobWarAccountOf(func(gid uint32) (string, bool) {
		return map[uint32]string{21: "a", 22: "b"}[gid], gid == 21 || gid == 22
	})
	s.SetJobWarMinContribution(50)
	behemoth := spawnJobWar(t, s, Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449})
	_, maxHP, _ := s.JobWarHP(behemoth.Gid)
	hp := behemoth.CurrentHP
	for _, strike := range []struct{ credit, percent uint32 }{{21, 6}, {22, 4}} {
		hit := s.ApplyDamageSequence("gm", behemoth.Gid, hp, []MonsterDamagePlan{{GID: behemoth.Gid, CreditGID: strike.credit, Damage: maxHP * strike.percent / 100}})
		if len(hit) != 1 {
			t.Fatal("hit refused", strike.credit)
		}
		hp = hit[0].CurrentHP
	}
	if n := s.JobWarAttackers(); n != 1 {
		t.Fatalf("attackers %d, want 1 (one contributor, one below the floor)", n)
	}
	hit := s.ApplyDamageSequence("gm", behemoth.Gid, hp, []MonsterDamagePlan{{GID: behemoth.Gid, CreditGID: 22, Damage: maxHP * 2 / 100}})
	if len(hit) != 1 || s.JobWarAttackers() != 2 {
		t.Fatalf("the window sum did not reach the floor: %d", s.JobWarAttackers())
	}
}

/*
================
TestJobWarSubFloorCrowdIsScaled

The contribution floor gates the heaps count, never the group scale: ten
accounts each striking 1 percent of the bar under a 5 percent floor are
scaled as a group of ten (scaling is not a reward, alts cannot farm it)
while the heaps count stays 1. An account above the floor counts for
both: the scale as eleven, the heaps as one, then two with a second.
================
*/
func TestJobWarSubFloorCrowdIsScaled(t *testing.T) {
	const maxHP, strike, contributor = 100000, 1000, 6000
	var c jobWarSwitches
	c.damagePct.Store(100)
	c.minContribution.Store(50)
	now := int64(1_000_000)
	var last uint32
	for source := uint32(31); source <= 40; source++ {
		last = strikeJobWar(&c, source, maxHP, strike, now)
	}
	if want := uint32(strike * jobWarGroupScale(10)); last != want {
		t.Fatalf("the tenth sub-floor strike took %d, want %d (scaled as ten)", last, want)
	}
	if n := c.attackers(now); n != 1 {
		t.Fatalf("heaps count %d, want 1 (no account reached the floor)", n)
	}
	if got, want := strikeJobWar(&c, 41, maxHP, contributor, now), uint32(contributor*jobWarGroupScale(11)); got != want {
		t.Fatalf("a contributor's strike took %d, want %d (scaled as eleven)", got, want)
	}
	if n := c.attackers(now); n != 1 {
		t.Fatalf("heaps count %d, want 1 (one contributor)", n)
	}
	strikeJobWar(&c, 42, maxHP, contributor, now)
	if n := c.attackers(now); n != 2 {
		t.Fatalf("heaps count %d, want 2 (two contributors)", n)
	}
}

/*
================
TestJobWarDebitOnlyTouchesEventActor

An ordinary monster under the same switches (damage 10 percent, immune
on) loses the full hit.
================
*/
func TestJobWarDebitOnlyTouchesEventActor(t *testing.T) {
	s := jobWarState(t)
	lease, ok := s.PopulationLease("gm", instance.Pack(1, 1))
	if !ok {
		t.Fatal("ordinary population absent")
	}
	gids := s.SpawnGMMonstersTracked(GMMonsterSpawn{Division: "gm", Population: lease, RefObjID: 1, Count: 1,
		Position: Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449}, NowMs: s.nowMillis()})
	if len(gids) != 1 {
		t.Fatal("control monster absent")
	}
	for _, immune := range []bool{false, true} {
		s.SetJobWarDamagePercent(10)
		s.SetJobWarImmune(immune)
		control, _ := s.Get("gm", gids[0])
		hit := s.ApplyDamageSequence("gm", control.Gid, control.CurrentHP, []MonsterDamagePlan{{GID: control.Gid, Damage: 30}})
		if len(hit) != 1 || hit[0].CurrentHP != control.CurrentHP-30 {
			t.Fatalf("immune %v: the control monster took %+v", immune, hit)
		}
	}
}

/*
================
TestJobWarIgnoresItsAttackers

A hit must not arm a retaliation: the monster AI never steps the
Behemoth, so a chasing mode would refuse every later route segment
(live, 2026-11-23: a thief's hits froze it for good).
================
*/
func TestJobWarIgnoresItsAttackers(t *testing.T) {
	s := jobWarState(t)
	behemoth := spawnJobWar(t, s, Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449})
	const attacker = 0x0100_0001
	if s.ArmRetaliation("gm", behemoth.Gid, attacker) {
		t.Fatal("retaliation armed")
	}
	if s.RecordHostility("gm", behemoth.Gid, attacker, 500, 100, [3]monster.OpponentCandidate{{GID: attacker}}, s.nowMillis()) {
		t.Fatal("hostility recorded")
	}
	ops := &MonsterMoverOps{Monsters: s}
	if move := ops.MoveJobWar(behemoth.Gid, Spawn{RegionID: 0x655e, X: 400, Y: 85, Z: 449}); move.Blocked || len(move.Frames) == 0 {
		t.Fatalf("route segment refused after the hits: %+v", move)
	}
}

/*
================
TestJobWarAreaSwitch

Only the area selection holds the Behemoth, and only while its switch is
on; the plain selection (pets, mercenaries, monster AI) never does. The
ordinary monster beside it is the control.
================
*/
func TestJobWarAreaSwitch(t *testing.T) {
	template, err := monster.AppendJobWarActor(monster.TemplateFromParts(
		map[uint32]monster.MonsterRef{1933: {RefObjID: 1933, MaxHP: 54, WalkSpeed: 8, RunSpeed: 22, ScaleDenom: 100}},
		[]monster.NestRow{{SpawnPoint: monster.SpawnPoint{RefObjID: 1933, RegionID: 0x62AA, X: 100, Y: 20, Z: 100}}},
	), true)
	if err != nil {
		t.Fatal(err)
	}
	s := NewMonsterState(template)
	s.StartDivision("area")
	s.AdvancePopulation(s.CurrentTimeMillis())
	gid, ok := s.SpawnJobWar("area", Spawn{RegionID: 0x62AA, X: 104, Y: 20, Z: 100}, jobWarTestSpeed)
	if !ok {
		t.Fatal("job war spawn refused")
	}
	lease, ok := s.PopulationLease("area", instance.Pack(1, 1))
	if !ok {
		t.Fatal("no population lease")
	}
	center := Spawn{RegionID: 0x62AA, X: 102, Y: 20, Z: 100}
	holds := func(list []monster.Instance) (behemoth, control bool) {
		for _, candidate := range list {
			behemoth = behemoth || candidate.Gid == gid
			control = control || candidate.Ref.RefObjID == 1933
		}
		return behemoth, control
	}
	for _, area := range []bool{false, true} {
		s.SetJobWarArea(area)
		if behemoth, control := holds(s.CombatCandidatesInPopulation("area", lease, center, 20, s.CurrentTimeMillis(), false)); behemoth || !control {
			t.Fatalf("area switch %v: plain selection Behemoth %v control %v", area, behemoth, control)
		}
		if behemoth, control := holds(s.AreaCandidatesInPopulation("area", lease, center, 20, s.CurrentTimeMillis(), false)); behemoth != area || !control {
			t.Fatalf("area switch %v: area selection Behemoth %v control %v", area, behemoth, control)
		}
	}
}

/*
================
TestJobWarSpawnPayload

The first sight is a transport row owned by nobody, and the object-list
row is that row without its trailing state byte.
================
*/
func TestJobWarSpawnPayload(t *testing.T) {
	s := jobWarState(t)
	at := Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449}
	behemoth := spawnJobWar(t, s, at)
	payload := jobWarSpawnPayload(behemoth, at)
	if len(payload) == 0 {
		t.Fatal("empty first-sight row")
	}
	row := JobWarCreateRow(behemoth, at)
	if !bytes.Equal(row, payload[:len(payload)-1]) {
		t.Fatal("the list row is not the spawn without its state byte")
	}
}

/*
================
TestJobWarSpawnSpeedIsPerInstance

Each spawn carries its own speed, clamped: a second Behemoth at another
speed changes neither the first instance nor the reference table.
================
*/
func TestJobWarSpawnSpeedIsPerInstance(t *testing.T) {
	s := jobWarState(t)
	refSpeed := s.template.Refs[monster.JobWarActorRef].RunSpeed
	first, ok := s.SpawnJobWar("gm", Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449}, 50)
	if !ok {
		t.Fatal("first spawn refused")
	}
	second, ok := s.SpawnJobWar("gm", Spawn{RegionID: 0x655e, X: 300, Y: 85, Z: 449}, 5000)
	if !ok {
		t.Fatal("second spawn refused")
	}
	a, _ := s.Get("gm", first)
	b, _ := s.Get("gm", second)
	if a.RunSpeed() != 50 || b.RunSpeed() != jobWarSpeedMax {
		t.Fatalf("speeds %v and %v, want 50 and %v", a.RunSpeed(), b.RunSpeed(), float64(jobWarSpeedMax))
	}
	if got := s.template.Refs[monster.JobWarActorRef].RunSpeed; got != refSpeed {
		t.Fatalf("the reference table's run speed moved %v -> %v", refSpeed, got)
	}
	if low, ok := s.SpawnJobWar("gm", Spawn{RegionID: 0x655e, X: 350, Y: 85, Z: 449}, 1); !ok {
		t.Fatal("third spawn refused")
	} else if c, _ := s.Get("gm", low); c.RunSpeed() != jobWarSpeedMin {
		t.Fatalf("speed %v, want the minimum", c.RunSpeed())
	}
}

/*
================
TestJobWarRefusesGMSpawns

A GM spawn of the Behemoth's reference (/ZOE, /LOADMONSTER past the
controller) is refused: only the controller spawns the event's Behemoth.
================
*/
func TestJobWarRefusesGMSpawns(t *testing.T) {
	s := jobWarState(t)
	lease, ok := s.PopulationLease("gm", instance.Pack(1, 1))
	if !ok {
		t.Fatal("ordinary population absent")
	}
	at := Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449}
	spawn := func(ref uint32) int {
		return s.SpawnGMMonsters(GMMonsterSpawn{Division: "gm", Population: lease, RefObjID: ref, Count: 1, Position: at, NowMs: s.nowMillis()})
	}
	if n := spawn(monster.JobWarActorRef); n != 0 {
		t.Fatalf("a GM spawned %d event Behemoth(s)", n)
	}
	if n := spawn(1); n != 1 {
		t.Fatalf("the control monster spawned %d", n)
	}
}

/*
================
TestJobWarOffAddsNoRef

With SRO_JOB_WAR unset, the reference table is unchanged: no 22476 row.
================
*/
func TestJobWarOffAddsNoRef(t *testing.T) {
	t.Setenv(monster.EnvJobWar, "")
	base := monster.TemplateFromParts(map[uint32]monster.MonsterRef{1933: {RefObjID: 1933, MaxHP: 54}}, nil)
	template, err := monster.AppendJobWarActor(base, monster.JobWarEnabled())
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := template.Refs[monster.JobWarActorRef]; ok || len(template.Refs) != len(base.Refs) {
		t.Fatalf("the switch off added a reference: %d refs", len(template.Refs))
	}
	for _, ref := range template.Refs {
		if ref.EventActor {
			t.Fatalf("reference %d is an event actor with the switch off", ref.RefObjID)
		}
	}
	t.Setenv(monster.EnvJobWar, "on")
	if !monster.JobWarEnabled() {
		t.Fatal("SRO_JOB_WAR=on reads off")
	}
}

/*
================
jobWarSetEventActor

Flips the Behemoth's event-actor mark in place: off, a status installs
on it as on any monster (the fixture a periodic slot needs, since the
Behemoth refuses every status).
================
*/
func jobWarSetEventActor(s *MonsterState, gid uint32, on bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject("gm", gid)
	row, _ := state.instances.lookup(gid)
	row.Ref.EventActor = on
	state.instances.set(gid, row)
}

/*
================
TestJobWarPeriodicPlanRecordsNoGroupHit

A periodic tick on the Behemoth is planned on a copy, then committed: the
dry run records no group hit (a plan that never commits, or one that
does, would otherwise count the tick twice toward the contribution
floor); the commit records exactly one.
================
*/
func TestJobWarPeriodicPlanRecordsNoGroupHit(t *testing.T) {
	const burnSource, planAtMs = 9, 12001
	s := jobWarState(t)
	s.SetTimeSource(func() time.Time { return time.UnixMilli(10000) })
	s.SetAbnormalContext(testAbnormalContext{})
	behemoth := spawnJobWar(t, s, Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449})
	jobWarSetEventActor(s, behemoth.Gid, false)
	burn := abnormal.Record{Status: abnormal.Burn, Level: 31, DurationMs: 31 * 750, Rate24: 9, Scale20: 1, SourceGID: burnSource, SourceName: "caster"}
	applyRecords(t, s, "gm", behemoth.Gid, burnSource, 0, burn)
	jobWarSetEventActor(s, behemoth.Gid, true)
	s.ResetJobWarAttackers()
	plan, ok := s.PlanAbnormalUpdate("gm", behemoth.Gid, planAtMs)
	if !ok || len(plan.Effects.Hits) != 1 {
		t.Fatalf("burn plan %+v", plan.Effects)
	}
	s.jobWar.mu.Lock()
	planned := len(s.jobWar.hits)
	s.jobWar.mu.Unlock()
	if planned != 0 {
		t.Fatalf("the dry run recorded %d group hit(s), want 0", planned)
	}
	if _, ok := s.CommitAbnormalUpdate(plan, planAtMs); !ok {
		t.Fatal("commit refused")
	}
	s.jobWar.mu.Lock()
	committed := len(s.jobWar.hits)
	s.jobWar.mu.Unlock()
	if committed != 1 {
		t.Fatalf("the commit recorded %d group hit(s), want 1", committed)
	}
}

/*
================
TestJobWarLoadStunHaltsThenWalksOn

The load's stun (StunJobWar) is the one status the caravan takes: it
halts a leg in flight where it stands (the B2F5 settle), publishes the
stun mask, and leaves the mover script-idle, so the walk's next leg
starts once the abnormal pass has retired the stun. A gid that is no
caravan is left alone.
================
*/
func TestJobWarLoadStunHaltsThenWalksOn(t *testing.T) {
	s := jobWarState(t)
	s.SetAbnormalContext(testAbnormalContext{})
	clock := time.UnixMilli(1_000_000)
	s.SetTimeSource(func() time.Time { return clock })
	behemoth := spawnJobWar(t, s, Spawn{RegionID: 0x655e, X: 1200, Y: 85, Z: 449})
	ops := &MonsterMoverOps{Monsters: s}
	goal := Spawn{RegionID: 0x655e, X: 1800, Y: 85, Z: 449}
	if move := ops.MoveJobWar(behemoth.Gid, goal); move.Blocked || len(move.Frames) == 0 {
		t.Fatalf("leg refused: %+v", move)
	}
	clock = clock.Add(time.Second)
	stun := ops.StunJobWar(behemoth.Gid, 2000)
	opcodes := map[uint16]bool{}
	for _, frame := range stun.Frames {
		opcodes[frame.Opcode] = true
	}
	if stun.Division != "gm" || !opcodes[0xB2F5] || !opcodes[OpVitalsUpdate] {
		t.Fatalf("stun frames %+v, want the B2F5 settle and the vitals mask", stun.Frames)
	}
	stunned, _ := s.Get("gm", behemoth.Gid)
	if stunned.AbnormalMask()&abnormal.Stun.Bit() == 0 {
		t.Fatalf("mask %#x carries no stun", stunned.AbnormalMask())
	}
	if mover, _ := s.Mover("gm", behemoth.Gid); mover.InFlight(clock.UnixMilli()) {
		t.Fatal("the stunned caravan still walks its leg")
	}
	// Still stunned, the caravan waits: neither arrived nor blocked.
	if wait := ops.MoveJobWar(behemoth.Gid, goal); wait.Blocked || wait.Arrived || len(wait.Frames) != 0 {
		t.Fatalf("a stunned caravan's move: %+v, want a wait", wait)
	}
	// The abnormal pass (action advanceMonsterAbnormals) retires it once
	// its two seconds are past.
	clock = clock.Add(2*time.Second + time.Millisecond)
	plan, ok := s.PlanAbnormalUpdate("gm", behemoth.Gid, clock.UnixMilli())
	if !ok {
		t.Fatal("no abnormal update planned for the stunned caravan")
	}
	if _, ok := s.CommitAbnormalUpdate(plan, clock.UnixMilli()); !ok {
		t.Fatal("the abnormal update did not commit")
	}
	if cleared, _ := s.Get("gm", behemoth.Gid); cleared.AbnormalMask() != 0 {
		t.Fatalf("mask %#x after the stun's end", cleared.AbnormalMask())
	}
	if move := ops.MoveJobWar(behemoth.Gid, goal); move.Blocked || move.Arrived || len(move.Frames) == 0 {
		t.Fatalf("after the stun the walk did not go on: %+v", move)
	}
	if none := ops.StunJobWar(behemoth.Gid+1, 2000); len(none.Frames) != 0 {
		t.Fatalf("a gid that is no caravan was stunned: %+v", none)
	}
}

/*
================
TestJobWarProtectedHitsCorrectOneStaleHealthBar
================
*/
func TestJobWarProtectedHitsCorrectOneStaleHealthBar(t *testing.T) {
	s := jobWarState(t)
	animal := spawnJobWar(t, s, Spawn{RegionID: 0x655e, X: 253, Y: 85, Z: 449})
	s.SetJobWarImmune(true)
	s.DrainChangedVitals(nil)
	for range 3 {
		hits := s.ApplyDamageSequence("gm", animal.Gid, animal.CurrentHP, []MonsterDamagePlan{{GID: animal.Gid, Damage: 30000}})
		if len(hits) != 1 || hits[0].Applied != 0 || hits[0].CurrentHP != animal.CurrentHP {
			t.Fatal("protected strike debited HP")
		}
	}
	frames := s.DrainChangedVitals(nil)
	if len(frames) != 1 || !bytes.Equal(frames[0].Payload, MonsterVitalsPayload(animal, VitalsSourceCombatDamage)) {
		t.Fatalf("want one authoritative HP update, got %+v", frames)
	}
	if len(s.DrainChangedVitals(nil)) != 0 {
		t.Fatal("idle protected caravan generated a second update")
	}
}
