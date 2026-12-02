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
	spawn := Spawn{RegionID: 25163, X: 1000, Z: 99}
	roster := make([]NpcDef, benchWorldRoster)
	published := make([]uint32, 0, benchWorldRoster+1)
	for i := range roster {
		roster[i] = NpcDef{ObjectID: 200001 + uint32(i), RefObjID: 7524, AuthoredSpawn: true, Spawn: spawn}
		published = append(published, roster[i].ObjectID)
	}
	gate := NpcDef{ObjectID: 252094, RefObjID: 2094, AuthoredSpawn: true, Spawn: spawn, Teleport: &TeleportGateBounds{Radius: 100, Height: 200}}
	published = append(published, gate.ObjectID)
	sessions := make([]SessionSnapshot, benchWorldSessions)
	for i := range sessions {
		sessions[i] = SessionSnapshot{
			SessionID: "bench" + strconv.Itoa(i) + ":1", DivisionID: "A", CharacterID: int64(i + 1),
			NpcsEnabled: true, PublishedObjects: published,
			World: WorldState{Spawn: spawn},
		}
	}
	ticker := NewTicker(&fakeSource{sessions: sessions}, &countingCrowdPusher{})
	ticker.Roster = roster
	ticker.WorldNpcs = func(string, uint32) []NpcDef { return []NpcDef{gate} }
	ticker.RunTick(100)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		ticker.RunTick(int64(200 + 100*i))
	}
}
