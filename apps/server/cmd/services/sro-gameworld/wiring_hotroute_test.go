/*
===========================================================================

wiring_hotroute_test.go - the hot route is announced once per character
and hour

===========================================================================
*/
package main

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/world/simulation"
)

// hotRouteSessions is a session source the test rewrites between ticks.
type hotRouteSessions struct{ views []simulation.SessionView }

func (s *hotRouteSessions) SnapshotSessions() []simulation.SessionSnapshot { return nil }
func (s *hotRouteSessions) SnapshotSessionViews() []simulation.SessionView { return s.views }

// hotRoutePushes counts the frames pushed to each session.
type hotRoutePushes struct{ sent map[string]int }

func (p *hotRoutePushes) PushToSession(sessionID string, frames []simulation.Frame) {
	p.sent[sessionID] += len(frames)
}
func (p *hotRoutePushes) PushToDivision(string, []simulation.Frame, string) {}

/*
================
TestHotRouteAnnouncedOncePerCharacterAndHour

Login hears the route; a teleport (the same character on a new session,
after a tick with no session at all) does not; the next hour does
(owner, 2026-12-06: the line came on every teleport).
================
*/
func TestHotRouteAnnouncedOncePerCharacterAndHour(t *testing.T) {
	game := &gameplayPlane{divisionID: "d"}
	sessions := &hotRouteSessions{}
	pushes := &hotRoutePushes{sent: map[string]int{}}
	ticker := &simulation.Ticker{Source: sessions, Push: pushes}
	hour := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	tick := func(at time.Time) { game.hotRouteTick(ticker, at.UnixMilli()) }

	sessions.views = []simulation.SessionView{{SessionID: "login", DivisionID: "d", CharacterID: 7}}
	tick(hour.Add(time.Minute))
	tick(hour.Add(2 * time.Minute))
	if pushes.sent["login"] != 1 {
		t.Fatalf("login heard %d notices, want 1", pushes.sent["login"])
	}
	sessions.views = nil
	tick(hour.Add(3 * time.Minute))
	sessions.views = []simulation.SessionView{{SessionID: "teleport", DivisionID: "d", CharacterID: 7}}
	tick(hour.Add(4 * time.Minute))
	if pushes.sent["teleport"] != 0 {
		t.Fatalf("a teleport in the same hour heard %d notices", pushes.sent["teleport"])
	}
	tick(hour.Add(61 * time.Minute))
	if pushes.sent["teleport"] != 1 {
		t.Fatalf("the next hour heard %d notices, want 1", pushes.sent["teleport"])
	}
}
