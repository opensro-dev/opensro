/*
===========================================================================

reentry.go - the teleport re-entry rebuild

A teleport-style move (return scroll, portal, relocation) sends the
client the same reset/character/object-list sequence a retail region
reset does, rebuilt here from the live record after the caller's world
mutation. The rebuild runs under the caller's publication-gate hold, so
a slow one names its parts (#2802).

===========================================================================
*/
package enterworld

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

// The refusals encodeReentry names (#6103): a teleport whose re-entry is
// refused rolls back silently, so each refusal is logged with its cause.
const (
	reentryRefusedBuild   = "build"
	reentryRefusedReset   = "no-reset-head"
	reentryRefusedPayload = "entry-payload"
)

// ReentryPackets rebuilds the native reset/character/object-list
// sequence for an already-bound mission session. Teleport-style operations
// use this after their authoritative world mutation so the client enters the
// same loading transition as a retail region reset instead of receiving only
// an in-world position correction.
/*
================
ReentryPackets
================
*/
func (d *Deps) ReentryPackets(divisionID, characterName string) ([]Packet, bool) {
	projection := *d
	projection.RestoreEntryEffects = nil // Caller already owns the live actor transaction.
	projection.PrepareEntry = nil
	projection.AdoptEntrySpawn = nil
	// The bootstrap's own writes (the seed, the starter kit, the encoded
	// inventory adoption below) ride the deferred door (#1820): a
	// re-entry built on the tick joins the tick's one batched commit
	// instead of committing per door under the division lock. A deferred
	// door called with no batch open commits at once (store
	// tickbatch.go), so a re-entry built by a handler behaves exactly as
	// before. Login never passes through here and keeps its doors.
	if d.MutateCharacterDeferred != nil {
		projection.MutateCharacter = d.MutateCharacterDeferred
	}
	// A re-entry runs under its caller's publication-gate hold (the
	// return-scroll arrival's returnArrival.reentry part, #2802): a slow one
	// names its own parts as reentry.<part> beside it.
	hold := simulation.NewHoldBreakdown("reentry", d.clock)
	result := Build(&projection, BootstrapRequest{
		DivisionID:    divisionID,
		CharacterName: characterName,
		hold:          &hold,
	})
	packets, refused := projection.encodeTimedReentry(result, &hold)
	hold.Mark("adopt")
	hold.Report(d.PublicationHold)
	if refused != "" {
		logReentryRefused(characterName, refused, result)
		return nil, false
	}
	return packets, true
}

// PreparedReentry couples the packets to the resolved placement they encode.
// The action owner commits this placement only after preparation succeeds.
/*
================
PreparedReentry
================
*/
type PreparedReentry struct {
	Packets []Packet
	Spawn   simulation.Spawn
	// InventorySize is the capacity the packets present; the committing
	// owner adopts it on the live record (domain.AdoptInventorySize).
	InventorySize uint8
	// InventoryBase is the inventory-pages floor the packets present
	// (zero native); the committing owner raises the live record to it.
	InventoryBase uint8
}

/*
================
PrepareReentry
================
*/
func (d *Deps) PrepareReentry(divisionID string, character *Character) (PreparedReentry, bool) {
	if character == nil || character.DeletePending || character.MissionInventory == nil {
		return PreparedReentry{}, false
	}
	snapshot := character.Snapshot()
	if d.NormalizeEntryQuests != nil {
		if err := d.NormalizeEntryQuests(snapshot); err != nil {
			return PreparedReentry{}, false
		}
	}
	projection := *d
	// The caller holds the division lock and commits the returned stand only
	// after preparation succeeds. Login adoption would re-enter that lock.
	projection.AdoptEntrySpawn = nil
	snapshot.PresentInventoryExpansion()
	var inventoryBase uint8
	if d.InventoryPages {
		snapshot.RaiseInventoryFloor(domain.InventoryPagesBase)
		inventoryBase = domain.InventoryPagesBase
	}
	result := buildCharacterProjection(&projection, divisionID, snapshot, nil, "")
	packets, refused := d.encodeReentry(result)
	if refused != "" {
		logReentryRefused(character.Name, refused, result)
		return PreparedReentry{}, false
	}
	spawn := result.LocalPlayerEntry.StartProfile
	return PreparedReentry{Packets: packets, Spawn: simulation.Spawn{
		RegionID: uint16(spawn.RegionID), X: spawn.X, Y: spawn.Y, Z: spawn.Z, Angle: uint16(spawn.Angle),
	}, InventorySize: snapshot.InventoryCapacity(), InventoryBase: inventoryBase}, true
}

/*
================
encodeReentry

The re-entry packets, or the name of the step that refused them.
================
*/
func (d *Deps) encodeReentry(result *BootstrapResult) ([]Packet, string) {
	return d.encodeTimedReentry(result, nil)
}

/*
================
Deps.encodeTimedReentry
================
*/
func (d *Deps) encodeTimedReentry(result *BootstrapResult, hold *simulation.HoldBreakdown) ([]Packet, string) {
	if result == nil || result.NativeResult != nativeResultSuccess {
		return nil, reentryRefusedBuild
	}
	if len(result.Packets) == 0 || result.Packets[0].NativeOpcode != OpcodeResetClient {
		return nil, reentryRefusedReset
	}
	payload, err := d.entryPayload(result)
	hold.Mark("encode")
	if err != nil {
		return nil, reentryRefusedPayload
	}
	// Reset opens the existing session's re-entry admission. Replace the browser
	// projection before its GID latch: retaining the login DTO here resurrects
	// stale HP and coordinates even though the native stream is already fresh.
	packets := make([]Packet, 0, len(result.Packets)+1)
	packets = append(packets, result.Packets[0], NewPacket(transport.OpEnterWorldResult, payload))
	packets = append(packets, result.Packets[1:]...)
	d.adoptEncodedInventory(result)
	return packets, ""
}

/*
================
logReentryRefused

One warning per refused re-entry: the step and the build's own result,
error code and reason. The caller's teleport rolls back on it.
================
*/
func logReentryRefused(characterName, step string, result *BootstrapResult) {
	fields := log.Fields{"character": characterName, "step": step}
	if result != nil {
		fields["nativeResult"], fields["errorCode"], fields["reason"] = result.NativeResult, result.NativeErrorCode, result.Reason
		fields["packets"] = len(result.Packets)
	}
	log.WithFields(fields).Warn("enterworld: re-entry refused")
}
