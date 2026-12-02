/*
===========================================================================

npc_world_bench_test.go - what a gate in the field world costs a tick

The live shape of 2026-12-02: 205 settled sessions in one world, a
roster of about 360 NPCs, and one quest gate standing in that world.
Every NPC is already admitted, so a tick owes no NPC frame at all; the
benchmark measures what proving that costs.

===========================================================================
*/

package simulation

import (
	"strconv"
	"testing"
)

const (
	benchWorldSessions = 205
	benchWorldRoster   = 360
)

/*
================
BenchmarkTickWithWorldGate

One whole tick. The sessions stand together beside every NPC, without
an appearance, so no peer is published and the NPC scope pass is what
the tick does.
================
*/
func BenchmarkTickWithWorldGate(b *testing.B) {
	roster := worldNpcTestRoster(benchWorldRoster)
	for i := range roster {
		roster[i].Spawn = worldNpcNear
	}
	gate := worldNpcTestGate(worldNpcGateObjectID, worldNpcNear, 0)
	published := objectIDs(roster, []NpcDef{gate})
	sessions := make([]SessionSnapshot, benchWorldSessions)
	for i := range sessions {
		id := "bench" + strconv.Itoa(i) + ":1"
		sessions[i] = worldNpcTestSession(id, int64(i+1), worldNpcTestWorld, worldNpcNear, published)
	}
	ticker := NewTicker(&fakeSource{sessions: sessions}, &countingCrowdPusher{})
	ticker.Roster = roster
	ticker.WorldNpcs = func(string, uint32) []NpcDef { return []NpcDef{gate} }
	ticker.RunTick(worldNpcTickMs)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		ticker.RunTick(worldNpcTickMs * int64(i+2))
	}
}
