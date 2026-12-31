/*
===========================================================================

jobwar_actor.go - the Job War controller's adapters: simulation, world

Port-only, not native (SRO_JOB_WAR). The controller drives two seams it
does not own, each behind a small interface so the tests can stand a
fake in its place:

  - jobWarActor: the Behemoth in the monster simulation (simulation/
    jobwar_actor.go), the game/jobwar Run's Actor plus the live position,
    the movement frames and the shard's load switches;
  - jobWarWorld: the action runtime and the presence directory (sample,
    goods, notices, payment, the GM's position).

Actor rules (task 1 / task 5 rulings): a departure Spawn resets the
attackers, a ferry Spawn keeps them (same run, same thieves); a leg's
frames are published even when the leg is blocked.

===========================================================================
*/
package main

import (
	"time"

	"math/rand/v2"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/jobwar"
	livepresence "opensro.online/server/internal/game/social"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
)

// jobWarPermillePerPercent turns the config's contribution percent into
// the simulation's permille.
const jobWarPermillePerPercent = 10

/*
================
jobWarActor

The simulation as the controller drives it. Where is the live position
of gid at nowMs; TakeFrames hands over (and forgets) the movement frames
the legs produced; the setters are the shard-wide load switches.
================
*/
type jobWarActor interface {
	jobwar.Actor
	Where(gid uint32, nowMs int64) (simulation.Spawn, bool)
	TakeFrames() []simulation.DivisionFrames
	SetDamagePercent(pct int)
	SetAttackerWindow(seconds int)
	SetMinContribution(pct int)
	SetArea(on bool)
	SetAccountOf(fn func(gid uint32) (string, bool))
	// Animal is the notice name of the caravan's animal on the road
	// (the last one drawn).
	Animal() string
	// SetAnimal forces the next departures' animal (a monster.JobWarActors
	// ref); 0 draws it again.
	SetAnimal(ref uint32)
}

/*
================
jobWarDrop

One tick's heaps for the same Behemoth, position and run.
================
*/
type jobWarDrop struct {
	gid   uint32
	at    simulation.Spawn
	names []string
	qty   uint16
	runID string
	nowMs int64
}

/*
================
jobWarWorld

The world as the controller sees it. Pay takes the division lock
(action.Runtime.PayJobWar): only the store goroutine calls it.
================
*/
type jobWarWorld interface {
	Sample(at simulation.Spawn) []jobwar.Sample
	Ambush(at simulation.Spawn, tier uint8, nowMs int64, wave *simulation.CaravanRaid) (int, error)
	Raid(at simulation.Spawn, wave *simulation.CaravanRaid, nowMs int64) []simulation.DivisionFrames
	DropGoods(d jobWarDrop) []wire.Frame
	Announce(text string, nowMs int64)
	Online(charID int64) (*enterworld.Character, bool)
	Pay(c *enterworld.Character, p jobwar.Payout) []wire.Frame
	Locate(name string) (charID int64, at simulation.Spawn, ok bool)
	Name(charID int64) string
	// SetGoodsLifetime is how long the caravan's goods lie on the ground
	// (load.goodsLifetimeS; action SetJobWarGoodsLifetime).
	SetGoodsLifetime(life time.Duration)
}

//============================================================================

/*
================
simulationJobWarActor

The Behemoth in the division's monster population. current is the
live Behemoth, which tells a ferry spawn (one already walks) from a
departure.
================
*/
type simulationJobWarActor struct {
	ops      *simulation.MonsterMoverOps
	division string
	current  uint32
	frames   []simulation.DivisionFrames
	// ref is the animal this run's caravan is (monster.JobWarActors),
	// drawn at each departure and kept across the ferry; draw picks it
	// (rand.IntN; tests pin it).
	ref  uint32
	draw func(n int) int
	// forced, when set (/jobwar animal), is every next departure's
	// animal instead of a draw.
	forced uint32
}

/*
================
simulationJobWarActor.Spawn
================
*/
func (a *simulationJobWarActor) Spawn(at jobwar.Waypoint, speed float64) (uint32, bool) {
	ferry := a.current != 0
	if !ferry || a.ref == 0 {
		// Each run draws its animal at departure (owner, 2026-12-01); the
		// ferry's respawn keeps it.
		draw := a.draw
		if draw == nil {
			draw = rand.IntN
		}
		a.ref = monster.JobWarActors[draw(len(monster.JobWarActors))].Ref
		if a.forced != 0 {
			a.ref = a.forced
		}
	}
	gid, ok := a.ops.Monsters.SpawnJobWarAs(a.division, a.ref, jobWarSpawnOf(at), speed)
	if !ok {
		return 0, false
	}
	if !ferry {
		a.ops.Monsters.ResetJobWarAttackers()
	}
	a.current = gid
	return gid, true
}

/*
================
simulationJobWarActor.Animal
================
*/
func (a *simulationJobWarActor) Animal() string {
	return monster.JobWarActorName(a.ref)
}

/*
================
simulationJobWarActor.SetAnimal
================
*/
func (a *simulationJobWarActor) SetAnimal(ref uint32) {
	a.forced = ref
}

/*
================
simulationJobWarActor.Stun
================
*/
func (a *simulationJobWarActor) Stun(gid uint32, ms uint32) {
	move := a.ops.StunJobWar(gid, ms)
	if len(move.Frames) > 0 {
		a.frames = append(a.frames, simulation.DivisionFrames{SourceGID: gid, DivisionID: move.Division, Frames: move.Frames})
	}
}

/*
================
simulationJobWarActor.Move
================
*/
func (a *simulationJobWarActor) Move(gid uint32, to jobwar.Waypoint) (bool, bool) {
	move := a.ops.MoveJobWar(gid, jobWarSpawnOf(to))
	if len(move.Frames) > 0 {
		a.frames = append(a.frames, simulation.DivisionFrames{SourceGID: gid, DivisionID: move.Division, Frames: move.Frames})
	}
	return move.Arrived, move.Blocked
}

/*
================
simulationJobWarActor.HP
================
*/
func (a *simulationJobWarActor) HP(gid uint32) (uint32, uint32, bool) {
	return a.ops.Monsters.JobWarHP(gid)
}

/*
================
simulationJobWarActor.SetHP
================
*/
func (a *simulationJobWarActor) SetHP(gid uint32, hp uint32) bool {
	return a.ops.Monsters.SetJobWarHP(gid, hp)
}

/*
================
simulationJobWarActor.Heal
================
*/
func (a *simulationJobWarActor) Heal(gid uint32) {
	a.ops.Monsters.HealJobWar(gid)
}

/*
================
simulationJobWarActor.SetImmune
================
*/
func (a *simulationJobWarActor) SetImmune(on bool) {
	a.ops.Monsters.SetJobWarImmune(on)
}

/*
================
simulationJobWarActor.Attackers
================
*/
func (a *simulationJobWarActor) Attackers() int {
	return a.ops.Monsters.JobWarAttackers()
}

/*
================
simulationJobWarActor.Despawn
================
*/
func (a *simulationJobWarActor) Despawn(gid uint32) {
	a.ops.Monsters.DespawnJobWar(gid)
	if a.current == gid {
		a.current = 0
	}
}

/*
================
simulationJobWarActor.Where

The mover's live pose at nowMs on the plane's ground, as the POC's tick
read it.
================
*/
func (a *simulationJobWarActor) Where(gid uint32, nowMs int64) (simulation.Spawn, bool) {
	mover, ok := a.ops.Monsters.Mover(a.division, gid)
	if !ok {
		return simulation.Spawn{}, false
	}
	pose := mover.LivePoseAt(nowMs, a.ops.GroundHeight)
	return simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}, true
}

/*
================
simulationJobWarActor.TakeFrames
================
*/
func (a *simulationJobWarActor) TakeFrames() []simulation.DivisionFrames {
	out := a.frames
	a.frames = nil
	return out
}

/*
================
simulationJobWarActor.SetDamagePercent
================
*/
func (a *simulationJobWarActor) SetDamagePercent(pct int) {
	a.ops.Monsters.SetJobWarDamagePercent(uint32(max(pct, 0)))
}

/*
================
simulationJobWarActor.SetAttackerWindow
================
*/
func (a *simulationJobWarActor) SetAttackerWindow(seconds int) {
	a.ops.Monsters.SetJobWarAttackerWindow(int64(seconds) * msPerSecondJobWar)
}

/*
================
simulationJobWarActor.SetMinContribution
================
*/
func (a *simulationJobWarActor) SetMinContribution(pct int) {
	a.ops.Monsters.SetJobWarMinContribution(uint32(max(pct, 0) * jobWarPermillePerPercent))
}

/*
================
simulationJobWarActor.SetArea
================
*/
func (a *simulationJobWarActor) SetArea(on bool) {
	a.ops.Monsters.SetJobWarArea(on)
}

/*
================
simulationJobWarActor.SetAccountOf
================
*/
func (a *simulationJobWarActor) SetAccountOf(fn func(gid uint32) (string, bool)) {
	a.ops.Monsters.SetJobWarAccountOf(fn)
}

/*
================
jobWarLegCheck

The route load's leg check: the monster planner the route tool lays
routes with (movement.WaterValidator.MonsterLegWalkable). nil without a
validator (every leg accepted).
================
*/
func jobWarLegCheck(v *movement.WaterValidator) jobwar.LegCheck {
	if v == nil {
		return nil
	}
	return func(from, to jobwar.Waypoint) bool {
		return v.MonsterLegWalkable(jobWarPose(from), jobWarPose(to))
	}
}

/*
================
jobWarPose

A waypoint as the monster planner's pose.
================
*/
func jobWarPose(w jobwar.Waypoint) monster.Pose {
	return monster.Pose{RegionID: w.Region, X: float64(w.X), Y: float64(w.Y), Z: float64(w.Z)}
}

//============================================================================

/*
================
runtimeJobWarWorld

The action runtime and the presence directory of one division.
================
*/
type runtimeJobWarWorld struct {
	division string
	rt       *action.Runtime
	deps     *enterworld.Deps
	presence *livepresence.Directory
}

/*
================
runtimeJobWarWorld.Ambush
================
*/
func (w *runtimeJobWarWorld) Ambush(at simulation.Spawn, tier uint8, nowMs int64, wave *simulation.CaravanRaid) (int, error) {
	return w.rt.JobWarAmbush(w.division, at, tier, nowMs, wave)
}

/*
================
runtimeJobWarWorld.Raid
================
*/
func (w *runtimeJobWarWorld) Raid(at simulation.Spawn, wave *simulation.CaravanRaid, nowMs int64) []simulation.DivisionFrames {
	return w.rt.JobWarRaid(w.division, at, wave, nowMs)
}

// Sample supplies the existing escort presence check.
func (w *runtimeJobWarWorld) Sample(at simulation.Spawn) []jobwar.Sample {
	return w.rt.JobWarSample(w.division, at)
}

/*
================
runtimeJobWarWorld.DropGoods
================
*/
func (w *runtimeJobWarWorld) DropGoods(d jobWarDrop) []wire.Frame {
	return w.rt.JobWarDropGoods(w.division, d.gid, d.at, d.names, d.qty, d.runID, d.nowMs)
}

/*
================
runtimeJobWarWorld.SetGoodsLifetime
================
*/
func (w *runtimeJobWarWorld) SetGoodsLifetime(life time.Duration) {
	w.rt.SetJobWarGoodsLifetime(life)
}

/*
================
runtimeJobWarWorld.Announce
================
*/
func (w *runtimeJobWarWorld) Announce(text string, nowMs int64) {
	if !w.rt.AnnounceJobWar(w.division, text, nowMs) {
		simulation.JobWarLog.Warnf("jobwar: notice dropped by the shard's rate: %s", text)
	}
}

/*
================
runtimeJobWarWorld.Online

The character's live record when a session drives it now.
================
*/
func (w *runtimeJobWarWorld) Online(charID int64) (*enterworld.Character, bool) {
	c := w.deps.CharacterByID(w.division, charID)
	if c == nil {
		return nil, false
	}
	if _, online := w.presence.SessionByName(w.division, c.Name); !online {
		return nil, false
	}
	return c, true
}

/*
================
runtimeJobWarWorld.Pay
================
*/
func (w *runtimeJobWarWorld) Pay(c *enterworld.Character, p jobwar.Payout) []wire.Frame {
	return w.rt.PayJobWar(w.division, c, p)
}

/*
================
runtimeJobWarWorld.Locate

A character's id and live position, by name.
================
*/
func (w *runtimeJobWarWorld) Locate(name string) (int64, simulation.Spawn, bool) {
	c := w.deps.CharacterByName(w.division, name)
	if c == nil {
		return 0, simulation.Spawn{}, false
	}
	return c.ID, w.rt.LiveSpawnFor(w.division, c), true
}

/*
================
runtimeJobWarWorld.Name
================
*/
func (w *runtimeJobWarWorld) Name(charID int64) string {
	if c := w.deps.CharacterByID(w.division, charID); c != nil {
		return c.Name
	}
	return ""
}
