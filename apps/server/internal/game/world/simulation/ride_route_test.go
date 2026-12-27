/*
===========================================================================

ride_route_test.go - a hook's 0xB4B5 ride state follows its rider

A transport killed by a released projectile puts its rider's dismount in the
attacker's batch. The client faults on a rider it does not hold, so viewers
of the attacker alone must not receive that frame, and keep the others.

===========================================================================
*/
package simulation

import (
	"slices"
	"testing"

	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestHookRideStateReachesOnlyTheRidersViewers
================
*/
func TestHookRideStateReachesOnlyTheRidersViewers(t *testing.T) {
	const div, transportGID = "A", 0x00C0001D
	attacker, rider := PlayerObjectID(1), PlayerObjectID(2)
	// One line on the ground: the far viewer sees the attacker, not the rider.
	at := func(x float64) WorldState {
		return DefaultWorldState(Spawn{RegionID: 25000, X: x, Z: 900})
	}
	src := &fakeSource{}
	for i, place := range []float64{800, 400, 1200} {
		src.sessions = append(src.sessions, SessionSnapshot{SessionID: []string{"attacker", "rider", "far"}[i], DivisionID: div,
			CharacterID: int64(i + 1), World: at(place), Appearance: &PeerAppearance{RefObjID: 1907, Name: "P"}})
	}
	push := &countingCrowdPusher{sessionFrames: map[string][]Frame{}}
	ticker := NewTicker(src, push)
	ticker.RunTick(100)
	clear(push.sessionFrames)
	ticker.Hooks = []NamedTickHook{{Name: "projectile", Hook: func(int64) []DivisionFrames {
		return []DivisionFrames{{DivisionID: div, SourceGID: attacker, Frames: []Frame{
			{Opcode: wire.OpSkillCastResult}, {Opcode: wire.OpCosRideState, Payload: wire.EncodeCosRideState(rider, false, transportGID)},
			{Opcode: wire.OpSkillEffectControl}}}}
	}}}
	ticker.RunTick(200)
	got := func(session string, opcode uint16) bool {
		return slices.ContainsFunc(push.sessionFrames[session], func(f Frame) bool { return f.Opcode == opcode })
	}
	for _, session := range []string{"attacker", "rider", "far"} {
		if want := session != "far"; got(session, wire.OpCosRideState) != want {
			t.Errorf("%s got the dismount: %v, want %v", session, !want, want)
		}
		if !got(session, wire.OpSkillCastResult) || !got(session, wire.OpSkillEffectControl) {
			t.Errorf("%s misses the attacker's own frames", session)
		}
	}
}
