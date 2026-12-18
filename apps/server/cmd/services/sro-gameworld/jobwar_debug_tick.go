// Keep a compact moving formation. Each pair takes opposite sides of its
// station. Normal action clocks resolve imbues, strikes and delayed hits.
package main

import (
	"math"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	debugColumns      = 10
	debugSpacing      = 36
	debugHalfReach    = 7
	debugRefreshSteps = 10
	debugLogSteps     = 100
)

func debugActorGID(gid uint32) bool {
	first := simulation.PlayerObjectID(debugFirstID)
	return gid >= first && gid < first+debugPopulation
}

func (b *jobWarDebug) hide(t *simulation.Ticker) {
	if !b.visible {
		return
	}
	for _, view := range sessionViews(t.Source) {
		if view.DivisionID == b.game.divisionID {
			b.hideFrom(t, view)
		}
	}
	b.visible = false
	b.game.caravanMotion = nil
}

func (b *jobWarDebug) hideFrom(t *simulation.Ticker, v simulation.SessionView) {
	var frames []simulation.Frame
	for _, gid := range v.PublishedObjects {
		if !debugActorGID(gid) {
			continue
		}
		frames = append(frames, simulation.Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: gid}).Encode(), ScopeGID: gid})
	}
	if len(frames) > 0 {
		t.Push.PushToSession(v.SessionID, frames)
	}
}

func (b *jobWarDebug) advance(t *simulation.Ticker, at simulation.Spawn, nowMs int64) []simulation.DivisionFrames {
	b.now = time.UnixMilli(nowMs)
	views := sessionViews(t.Source)
	b.game.pruneCaravanMotion(views, nowMs)
	viewers := b.game.caravanViewerSet(views, nowMs)
	for i, c := range b.game.caravanActors {
		b.move(t, viewers, i, c, at, nowMs)
	}
	b.visible = true
	for i := b.step % debugCastBuckets; i < debugPopulation; i += debugCastBuckets {
		b.fight(i, nowMs)
	}
	b.step++
	if b.step%debugLogSteps == 0 {
		simulation.JobWarLog.Infof("jobwar: debug 50v50 tick %d: %d casts, %d imbues, %d hits", b.step, b.casts, b.imbues, b.hits)
	}
	out := b.tick(nowMs)
	// Route only public, observed effects; no private inventory or session work.
	public := out[:0]
	for _, batch := range out {
		if debugActorGID(batch.SourceGID) && batch.OnlyCharacterID == 0 && batch.Deliver == nil {
			public = append(public, batch)
		}
	}
	return public
}

func (b *jobWarDebug) move(t *simulation.Ticker, viewers []caravanViewer, i int, c *enterworld.Character, at simulation.Spawn, nowMs int64) {
	u := &b.units[i]
	prev := *u
	pair := i / debugPairSize
	dx := (float64(pair%debugColumns)-float64(debugColumns-1)/2)*debugSpacing + float64(2*(i%debugPairSize)-1)*debugHalfReach
	dz := (float64(pair/debugColumns) - math.Floor(float64(debugPairs/debugColumns)/2)) * debugSpacing
	goal := worldgeom.NormalizeOutdoor(worldgeom.RegionXZ{RegionID: at.RegionID, X: at.X + dx, Z: at.Z + dz})
	pos := b.station(at, goal)
	u.RegionID, u.X, u.Y, u.Z = pos.RegionID, float32(pos.X), float32(pos.Y), float32(pos.Z)
	if !b.visible {
		prev = *u
	}
	if i%debugRefreshSteps == b.step%debugRefreshSteps {
		*c.CurrentHP, *c.CurrentMP = enterworld.DerivedMaxHP(c), enterworld.DerivedMaxMP(c)
	}
	b.game.publishCaravanActor(t, viewers, &prev, u, c, nowMs)
}

// Clip each station against the road and resolve its actual ground height.
// A narrow bridge folds the formation back towards the animal.
func (b *jobWarDebug) station(at simulation.Spawn, goal worldgeom.RegionXZ) monster.Pose {
	from := monster.Pose{RegionID: at.RegionID, X: at.X, Y: at.Y, Z: at.Z}
	to := monster.Pose{RegionID: goal.RegionID, X: goal.X, Y: at.Y, Z: goal.Z}
	path := b.game.water.PlanMonsterPathFrom(from, simulation.NavOwner{}, to)
	if path == nil || path.Result()&monster.NavResultBlocked != 0 {
		return from
	}
	return path.Rest()
}

func (b *jobWarDebug) fight(i int, nowMs int64) {
	game := b.game
	c := game.caravanActors[i]
	target := enterworld.ObjectIDForCharacter(game.caravanActors[i^1])
	was := game.items.ServerActorImbued(game.divisionID, c.Name, nowMs)
	result := game.caravanCast(c, target, nowMs)
	if !was && game.items.ServerActorImbued(game.divisionID, c.Name, nowMs) {
		b.imbues++
	}
	for _, frame := range result.Broadcast {
		if frame.Opcode == wire.OpSkillCastResult && len(frame.Payload) > 2 && frame.Payload[0] == 1 {
			b.casts++
		}
	}
	game.publishCaravanAction(c, result)
}
