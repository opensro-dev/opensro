/*
===========================================================================

wiring_caravanpublish_test.go - the caravan publication pass reads each
viewer once and binary-searches the published set

The roster's publication loop asks about every session for every actor:
the viewer's live pose and whether the session's published set holds the
actor. The pose is read once per pass (caravanViewerSet) and the set
lookup is a binary search over the session's sorted set (publishedGID).

===========================================================================
*/
package main

import (
	"fmt"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestCaravanViewerSetReadsTheDivisionWithItsPose

Only the division's sessions become viewers; a default-world viewer
carries the pose its world stands in at the pass's time (an in-flight
segment interpolated, not its goal); a viewer in another world instance
carries no pose and never sees a caravan.
================
*/
func TestCaravanViewerSetReadsTheDivisionWithItsPose(t *testing.T) {
	const division = "publish-division"
	game := &gameplayPlane{divisionID: division}
	start := simulation.Spawn{RegionID: 1, X: 100, Z: 50}
	goal := simulation.Spawn{RegionID: 1, X: 300, Z: 50}
	moving := simulation.DefaultWorldState(goal)
	moving.MoveSegment = &simulation.MoveSegment{From: start, StartedAtMs: 1000, ArrivesAtMs: 2000}
	views := []simulation.SessionView{
		{SessionID: "walker", DivisionID: division, WorldInstance: domain.DefaultWorldInstance, World: moving},
		{SessionID: "elsewhere", DivisionID: "other", WorldInstance: domain.DefaultWorldInstance, World: simulation.DefaultWorldState(start)},
		{SessionID: "instance", DivisionID: division, WorldInstance: 7, World: simulation.DefaultWorldState(start)},
	}
	viewers := game.caravanViewerSet(views, 1500)
	if len(viewers) != 2 || viewers[0].view.SessionID != "walker" || viewers[1].view.SessionID != "instance" {
		t.Fatalf("viewers = %+v, want the division's two sessions", viewers)
	}
	want := moving.LiveSpawnAt(1500)
	wantXZ := worldgeom.RegionXZ{RegionID: want.RegionID, X: want.X, Z: want.Z}
	if got := viewers[0]; !got.instance || got.at != wantXZ {
		t.Fatalf("default-world viewer = %+v, want pose %+v", got, wantXZ)
	}
	if got := viewers[1]; got.instance || caravanVisible(got, start) {
		t.Fatalf("another instance's viewer = %+v, want no pose and never visible", got)
	}
	if !caravanVisible(viewers[0], want) {
		t.Fatal("a viewer standing at the actor's pose does not see it")
	}
}

/*
================
TestPublishedGIDIsTheSortedSet

The session's published set is sorted (transport/session_scene.go); the
binary search finds its first, middle and last gid and no absent one.
================
*/
func TestPublishedGIDIsTheSortedSet(t *testing.T) {
	published := []uint32{3, 9, 17, 40, 512, 9000}
	for _, gid := range published {
		if !publishedGID(published, gid) {
			t.Fatalf("publishedGID(%v, %d) = false, want true", published, gid)
		}
	}
	for _, gid := range []uint32{0, 1, 10, 41, 901, 9001} {
		if publishedGID(published, gid) {
			t.Fatalf("publishedGID(%v, %d) = true, want false", published, gid)
		}
	}
	if publishedGID(nil, 1) {
		t.Fatal("an empty published set holds a gid")
	}
}

/*
================
TestCaravanViewerPosesRereadAfterAnAgentActs

A cast can move a player within the pass, so an agent that acted marks
the pass's viewer poses stale and the next actor reads them again: a
viewer who moved out of sight is no longer seen. Without the re-read
the pass keeps the pose it read before the act.
================
*/
func TestCaravanViewerPosesRereadAfterAnAgentActs(t *testing.T) {
	const division = "publish-division"
	game := &gameplayPlane{divisionID: division}
	at := simulation.Spawn{RegionID: 1, X: 100, Z: 50}
	far := simulation.Spawn{RegionID: 1, X: 40_000, Z: 40_000}
	views := []simulation.SessionView{{
		SessionID: "walker", DivisionID: division, WorldInstance: domain.DefaultWorldInstance,
		World: simulation.DefaultWorldState(at),
	}}
	viewers := game.caravanViewerSet(views, 1000)
	if !caravanVisible(viewers[0], at) {
		t.Fatal("viewer standing at the actor's pose does not see it")
	}

	// The agent acts and the player moves out of sight in the same pass.
	views[0].World = simulation.DefaultWorldState(far)
	game.publishCaravanAction(nil, action.OpResult{})
	viewers = game.caravanViewersFresh(views, viewers, 1000)
	if caravanVisible(viewers[0], at) {
		t.Fatal("viewer that moved away is still seen by the stale pose")
	}
}

/*
================
caravanViewerSessionSource

A tick source whose sessions are the given views, for the viewer
benchmark (no snapshots: the light walk serves the hook).
================
*/
type caravanViewerSessionSource struct {
	views []simulation.SessionView
}

func (s caravanViewerSessionSource) SnapshotSessions() []simulation.SessionSnapshot { return nil }

func (s caravanViewerSessionSource) SnapshotSessionViews() []simulation.SessionView {
	return s.views
}

/*
================
caravanViewerViews

The roster's real viewer load: 64 walking sessions in the division, each
with 200 published gids that do not include the actor, so every actor
weighs the set and the viewer's pose and leaves (the common case for a
viewer out of sight).
================
*/
func caravanViewerViews(division string) []simulation.SessionView {
	published := make([]uint32, 0, 200)
	for i := uint32(1); i <= 200; i++ {
		published = append(published, i*2)
	}
	views := make([]simulation.SessionView, 0, 64)
	for i := 0; i < 64; i++ {
		from := simulation.Spawn{RegionID: uint16(1 + i%8), X: float64(i) * 10, Z: 10}
		goal := simulation.Spawn{RegionID: from.RegionID, X: from.X + 3600, Z: from.Z}
		world := simulation.DefaultWorldState(goal)
		world.MoveSegment = &simulation.MoveSegment{From: from, StartedAtMs: 10_000, ArrivesAtMs: 14_000}
		views = append(views, simulation.SessionView{
			SessionID: fmt.Sprintf("viewer-%d", i), DivisionID: division,
			WorldInstance: domain.DefaultWorldInstance, PublishedObjects: published, World: world,
		})
	}
	return views
}

/*
================
BenchmarkCaravanAgentsTickWithViewers

caravanAgentsTick with 64 walking viewers: the publication pass weighs
each actor against each viewer's published set and live pose.
================
*/
func BenchmarkCaravanAgentsTickWithViewers(b *testing.B) {
	game, ticker := newCaravanBenchPlane(b)
	ticker.Source = caravanViewerSessionSource{views: caravanViewerViews(game.divisionID)}
	nowMs := int64(10_000)
	for range caravanWiringWarmupTicks {
		nowMs += 100
		game.caravanAgentsTick(ticker, nowMs)
	}
	restore := enterworld.SuspendRefusalAudit(b)
	defer restore()
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		nowMs += 100
		game.caravanAgentsTick(ticker, nowMs)
	}
}
