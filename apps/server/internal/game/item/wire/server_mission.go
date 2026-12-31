/*
===========================================================================

server_mission.go - the Server Mission Engine's client sync frame

Port-only, custom (SRO_SERVER_MISSIONS). One server-to-client frame
carries the engine's view to the gauge and panel (the client's
server-mission.ts): a UTF-8 JSON body whose "kind" says a whole state
or a progress count (game/servermission view.go owns its fields). It
is its own opcode: the native Christmas gauge's 0x34F2 holds a single
mission and is never reused (spec §6, §10). Additive and shard-gated:
an older client drops an opcode it does not know.

===========================================================================
*/

package wire

// OpServerMission is the sync frame's port-only opcode (free beside
// 0x3FE2, the Fellow loadout answer, when chosen on 2026-12-12).
const OpServerMission uint16 = 0x3FE3

// ServerMissionFrame wraps a sync body built by game/servermission.
func ServerMissionFrame(body []byte) Frame {
	return Frame{Opcode: OpServerMission, Payload: body}
}
