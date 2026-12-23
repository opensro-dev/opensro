/*
===========================================================================

quest_player_kill_test.go - the action lane's player-kill quest hook (#5994)

The fatal player kill carries the victim's worn job suit, pre-death level
and current region into the quest updater inside the killer's door.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/pharaohtemple"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestPlayerKillHookReceivesVictimFactsInDoor

A fatal hit hands the hook the victim's job suit, level and region as
they stood at the blow, even after death relief clears the victim's suit
and lowers its level; the hook's frames join the killer's private actor
frames.
================
*/
func TestPlayerKillHookReceivesVictimFactsInDoor(t *testing.T) {
	rt, clock, killer, victim := newPvpPair(t)
	level := int64(105)
	killer.Level, victim.Level = &level, &level
	dressForJob(rt, victim, 9401, "ITEM_CH_M_TRADE_THIEF_04", 2)
	rt.Worlds.Update(simulation.WorldKey(testDivision, victim.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(victim) },
		func(w *simulation.WorldState) { w.Spawn.RegionID = pharaohtemple.TempleRegionID })
	hookFrame := wire.Frame{Opcode: wire.OpAttendanceSnapshot, Payload: []byte{1}}
	var calls []struct {
		character *enterworld.Character
		job       uint8
		level     int64
		region    uint16
	}
	rt.UpdateQuestPlayerKill = func(character *enterworld.Character, job uint8, level int64, region uint16) ([]wire.Frame, bool) {
		calls = append(calls, struct {
			character *enterworld.Character
			job       uint8
			level     int64
			region    uint16
		}{character, job, level, region})
		return []wire.Frame{hookFrame}, true
	}
	kill := rt.classifyPlayerKill(testDivision, killer, victim)
	victim.MissionInventory = nil
	low := int64(1)
	victim.Level = &low
	actor, _, _ := rt.payPlayerKillInDoor(testDivision, killer, victim, kill, clock.NowMs())
	if len(calls) != 1 || calls[0].character != killer || calls[0].job != domain.JobThief ||
		calls[0].level != 105 || calls[0].region != pharaohtemple.TempleRegionID {
		t.Fatalf("player-kill hook calls = %+v, want killer with thief/105/temple", calls)
	}
	found := false
	for _, frame := range actor {
		found = found || frame.Opcode == hookFrame.Opcode
	}
	if !found {
		t.Fatalf("the hook's frame did not join the killer's actor frames: %+v", actor)
	}
}
