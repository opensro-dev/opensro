/*
===========================================================================

wiring_replay.go - the game plane's half of a replay snapshot

Port-only, custom (SRO_REPLAY_SNAPSHOT). The tick asks for the entry
half of a Record press (worldsession.ReplayEntry): the bootstrap's
side-effect-free entry (enterworld.ReplaySnapshotPackets) whose object
list carries the ground drops and skill objects the session already
holds. The tick adds the peers, companions, monsters and NPCs.

===========================================================================
*/
package main

import (
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport/worldsession"
)

/*
================
replaySnapshotEntry
================
*/
func replaySnapshotEntry(deps *enterworld.Deps, items *action.Runtime) worldsession.ReplayEntry {
	return func(scene simulation.ReplaySnapshotScene) (worldsession.ReplayFrames, bool) {
		held := make(map[uint32]bool, len(scene.Session.PublishedObjects))
		for _, gid := range scene.Session.PublishedObjects {
			held[gid] = true
		}
		rows := func(divisionID string, character *enterworld.Character, entry *enterworld.LocalPlayerEntry) []enterworld.Packet {
			rows := items.GroundObjectRows(divisionID, character, entry)
			rows = append(rows, items.SkillObjectRows(divisionID, character, entry)...)
			return heldObjectRows(rows, held)
		}
		halves, ok := deps.ReplaySnapshotPackets(scene.Session.DivisionID, scene.Request.CharacterName, rows)
		if !ok {
			return worldsession.ReplayFrames{}, false
		}
		return worldsession.ReplayFrames{Entry: replayFrames(halves.Entry), Ready: replayFrames(halves.Ready)}, true
	}
}

/*
================
replayFrames
================
*/
func replayFrames(packets []enterworld.Packet) []simulation.Frame {
	frames := make([]simulation.Frame, len(packets))
	for i, packet := range packets {
		frames[i] = simulation.Frame{Opcode: packet.NativeOpcode, Payload: packet.Payload}
	}
	return frames
}

/*
================
heldObjectRows

Keeps the rows whose object the session holds now: the entry pose's
neighbourhood is where a fresh login would stand, the held set is what
the live client actually shows.
================
*/
func heldObjectRows(rows []enterworld.Packet, held map[uint32]bool) []enterworld.Packet {
	kept := rows[:0]
	for _, row := range rows {
		if len(row.Scope) == 1 && held[row.Scope[0].GID] {
			kept = append(kept, row)
		}
	}
	return kept
}
