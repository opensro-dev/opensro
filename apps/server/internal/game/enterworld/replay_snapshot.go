/*
===========================================================================

replay_snapshot.go - the entry half of a replay snapshot

Port-only, custom (SRO_REPLAY_SNAPSHOT): the developer replay recorder's
Record press asks for the frames a fresh world entry would receive now.
This half is the entry itself and the game-ready answers, built the way a
prepared re-entry is (PrepareReentry): from a detached snapshot of the
live record, with every hook that writes switched off. The live session
sees nothing; the tick wraps these frames, with the peers, companions,
monsters and NPCs it owns, into one OpReplaySnapshot frame.

Left out on purpose, because they write or only fill windows a visual
replay does not need: the login seeds (CommunitySeedFramesFor), the entry
event frames (EntryEventFrames pays pending job-war rewards) and the
world-bind lanes (OnWorldBound: party, guild, commerce sessions).

===========================================================================
*/
package enterworld

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/transport"
)

/*
================
ReplayObjectRows

The object-list rows a snapshot's entry carries: what the game plane owns
and the client holds (ground drops, skill objects). The tick spawns the
rest after the entry.
================
*/
type ReplayObjectRows = func(divisionID string, character *Character, entry *LocalPlayerEntry) []Packet

/*
================
ReplayPackets

A snapshot's two halves, as a fresh entry receives them: Entry answers
the client's ENTER_WORLD (the OpEnterWorldResult and the native entry
sequence), Ready its GAME_READY (the game-ready answers).
================
*/
type ReplayPackets struct {
	Entry []Packet
	Ready []Packet
}

/*
================
ReplaySnapshotPackets

The entry and game-ready packets for a character already in the world.
False when the character is gone or the entry cannot be built; nothing
is written either way.
================
*/
func (d *Deps) ReplaySnapshotPackets(divisionID, characterName string, objectRows ReplayObjectRows) (ReplayPackets, bool) {
	character := d.liveCharacter(divisionID, characterName)
	if character == nil || character.DeletePending || character.MissionInventory == nil {
		return ReplayPackets{}, false
	}
	snapshot := readCharacterSnapshot(d, divisionID, character)
	if d.NormalizeEntryQuests != nil && d.NormalizeEntryQuests(snapshot) != nil {
		return ReplayPackets{}, false
	}
	snapshot.PresentInventoryExpansion()
	if d.InventoryPages {
		snapshot.RaiseInventoryFloor(domain.InventoryPagesBase)
	}
	projection := d.replayProjection(objectRows)
	result := buildCharacterProjection(projection, divisionID, snapshot, nil, "")
	if result == nil || result.NativeResult != nativeResultSuccess {
		return ReplayPackets{}, false
	}
	payload, err := projection.entryPayload(result)
	if err != nil {
		return ReplayPackets{}, false
	}
	entry := make([]Packet, 0, len(result.Packets)+1)
	entry = append(entry, NewPacket(transport.OpEnterWorldResult, payload))
	entry = append(entry, result.Packets...)
	return ReplayPackets{Entry: entry, Ready: d.replayGameReady(divisionID, snapshot)}, true
}

/*
================
liveCharacter
================
*/
func (d *Deps) liveCharacter(divisionID, characterName string) *Character {
	if d.Characters == nil {
		return nil
	}
	for _, candidate := range d.Characters.CharactersForDivision(divisionID) {
		if candidate != nil && candidate.Name == characterName {
			return candidate
		}
	}
	return nil
}

/*
================
replayProjection

The deps with every writing hook off: the live actor is already restored,
placed and tracked, and the snapshot's object list is the caller's.
================
*/
func (d *Deps) replayProjection(objectRows ReplayObjectRows) *Deps {
	projection := *d
	projection.RestoreEntryEffects = nil
	projection.PrepareEntry = nil
	projection.AdoptEntrySpawn = nil
	projection.TrackTimedWindows = nil
	projection.TrackMostWanted = nil
	projection.ObjectListRows = objectRows
	return &projection
}

/*
================
replayGameReady

What RegisterGameReady sends a scene that just loaded: the runtime push,
the commerce seed (unconditionally: the replayed client has none) and the
weather. A stats owner that fails leaves the push out, as game-ready
refuses the scene.
================
*/
func (d *Deps) replayGameReady(divisionID string, snapshot *Character) []Packet {
	var packets []Packet
	stats, ok := d.replayBaseStats(snapshot)
	if ok {
		packets = append(packets, HandleGameReady(snapshot, stats)...)
	}
	if d.SceneReferenceFrames != nil {
		for _, frame := range d.SceneReferenceFrames() {
			packets = append(packets, NewPacket(frame.Opcode, frame.Payload))
		}
	}
	if d.SceneWeatherFrames != nil {
		for _, frame := range d.SceneWeatherFrames(divisionID, snapshot) {
			packets = append(packets, NewPacket(frame.Opcode, frame.Payload))
		}
	}
	return packets
}

/*
================
replayBaseStats
================
*/
func (d *Deps) replayBaseStats(snapshot *Character) (wire.BaseStats, bool) {
	if d.PlayerBaseStats == nil {
		return wire.BaseStats{}, true
	}
	stats, err := d.PlayerBaseStats(snapshot)
	return stats, err == nil
}
