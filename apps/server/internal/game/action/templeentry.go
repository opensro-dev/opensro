/*
===========================================================================

templeentry.go - Forgotten World Holes and their layer-bound entry gates

Native values: forgotten-world-entry-v1188.md claims 4-7. The item clock
belongs to ItemGroupCooldowns; entry starts a separate persisted world-group
clock. Port-only to v1.150, behind SRO_FORGOTTEN_WORLD_ENTRY.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
)

// templeHoleTypeIDs is the Dimension Hole's TID1..TID4, 3/3/12/7: the
// expendable use switch's TID3 12 case, TID4 7 entry (finding claim 4.1).
var templeHoleTypeIDs = [4]int64{3, 3, 12, 7}

// The existing item/portal replies carry the low byte of their native
// 0x18xx/0x1Cxx result word: the Hole handler's (claim 4.3) and the world
// entry check's, as the reference server maps them to the wire (claim 5).
// The town-only result below is a
// separate owner decision (port choice), not a native refusal.
const (
	templeUseInInstance uint8 = 0x4b // 0x184b
	templeUseWorld      uint8 = 0x3e // 0x183e
	templeUseLevel      uint8 = 0x51 // 0x1851
	templeUseFull       uint8 = 0x52 // 0x1852
	// Owner decision (port choice): a Hole opens only in town. The later
	// client's own text for it (UIIT_MGS_ERR_GOD_TELEPORT_HOLE_NOT_TOWN) is
	// result word 0x1C37 on its instance-world replies, which the item-use
	// reply cannot carry; until those replies are ported (party recall
	// slice), the refusal is the native category-01 "cannot be used" byte.
	templeUseNotTown    uint8 = 0x3e
	templeUnknownGate   uint8 = 0x02 // Existing unknown-gid portal response.
	templeEnterFull     uint8 = 0x25 // 0x1C25
	templeEnterOutfit   uint8 = 0x2b // 0x1C2B: job or PvP cape
	templeEnterLevel    uint8 = 0x2c // 0x1C2C
	templeEnterRide     uint8 = 0x30 // 0x1C30
	templeEnterTrade    uint8 = 0x10 // 0x1C10
	templeEnterCooldown uint8 = 0x32 // 0x1C32
)

/*
================
useTempleHole

Claim 4.3 (the reference server's Hole handler) supplies the native checks. Owner decision (port
choice): require town after these checks, with no party requirement. Only
successful allocation and gate creation consume the Hole and its cooldown.
================
*/
func (rt *Runtime) useTempleHole(division string, c *enterworld.Character, ref *enterworld.ItemRef, rowIndex int, request wire.ItemUseRequest, nowMs int64, result *OpResult) bool {
	if !monster.ForgottenWorldEntryEnabled() {
		return false
	}
	current, known := instance.Lookup(instance.ID(domain.CharacterWorldInstance(c)).Definition())
	if known && current.NativeType == 1 {
		*result = itemUseFailure(templeUseInInstance)
		return false
	}
	world, known := temple.WorldByName(ref.ParamDescriptions[1])
	definition, registered := instance.Lookup(instance.DefinitionID(world.ID))
	_, start, placed := temple.Entry(world.ID)
	if !known || !registered || !placed || definition.CodeName != world.CodeName {
		*result = itemUseFailure(templeUseWorld)
		return false
	}
	level := rewardLevel(c)
	minimum, _ := ref.NativeFields.Lookup("itemParam3_2a4")
	maximum, _ := ref.NativeFields.Lookup("itemParam4_2a8")
	if float64(level) < minimum || float64(level) > maximum {
		*result = itemUseFailure(templeUseLevel)
		return false
	}
	if temple.IsFlame(world) {
		// Port-only: docs/features/GOD.md (Flame interior, formerly lines
		// 62-64). Remove this refusal with the Flame interior slice.
		*result = itemUseFailure(templeUseWorld)
		result.DiagnosticRefusal = "port-only: Flame Mountain interior is not available"
		return false
	}
	// Owner decision (port choice): use the existing live-position town
	// predicate (_RefRegion.IsBattleField), shared with party summon/stalls.
	if !rt.inTown(division, c) {
		*result = itemUseFailure(templeUseNotTown)
		return false
	}
	group, cooltimeMs, hasCooltime := itemCooltime(ref)
	if hasCooltime && c.ItemGroupCooldowns[group] > nowMs {
		*result = itemUseFailure(wire.ErrCodeItemReuseDelay)
		return false
	}
	if rt.portals == nil || rt.portals.questGate == nil {
		*result = itemUseFailure(templeUseWorld)
		return false
	}
	lease, status := rt.OpenInstanceWorld(InstanceOpenRequest{
		Division: division, Definition: definition.ID, DeadlineMs: nowMs + temple.DurationMs, EmptyRemainMs: temple.EmptyRemainMs,
	})
	if status != instance.Success {
		code := templeUseWorld
		if status == instance.AllocationFull {
			code = templeUseFull
		}
		*result = itemUseFailure(code)
		return false
	}
	to := travelPoint{world: lease.ID, spawn: simulation.Spawn{RegionID: start.RegionID, X: start.X, Y: start.Y, Z: start.Z}}
	// Claim 4.5: the layer request spawns INS_QUEST_TELEPORT, registered to
	// the layer. Port choice: existing 20..100 gate placement; owner
	// remains server state because the v1.150 select row has no name field.
	_, raised := rt.spawnOffsetGate(questGate{
		world:    instance.ID(domain.CharacterWorldInstance(c)),
		spawn:    rt.liveSpawn(simulation.WorldKey(division, c.Name), c, nowMs),
		to:       &to,
		division: division,
		layer:    lease,
		owner:    c.Name,
		ownerID:  c.ID,
	})
	if !raised {
		rt.Monsters.ReleasePopulation(division, lease)
		rt.untrackInstanceWorld(division, lease)
		*result = itemUseFailure(templeUseWorld)
		return false
	}
	if hasCooltime {
		if c.ItemGroupCooldowns == nil {
			c.ItemGroupCooldowns = map[uint32]int64{}
		}
		c.ItemGroupCooldowns[group] = nowMs + cooltimeMs
	}
	remaining := rt.consumeItemUseRow(c, rowIndex)
	*result = OpResult{Frames: []wire.Frame{{
		Opcode:  wire.OpItemUseResponse,
		Payload: wire.EncodeItemUseSuccess(request.Slot, remaining, request.TypeWord),
	}}}
	return true
}

/*
================
templeGateVisibleTo

Owner decision (port choice): private gates behave as unknown gids to
other characters, for both selection and entry. Shared gates have no owner.
================
*/
func templeGateVisibleTo(gate questGate, c *enterworld.Character) bool {
	return gate.ownerID == 0 || gate.ownerID == c.ID
}

/*
================
templeGateRefusal

Claim 5.2 (the world entry check and its wire mapping): checks in native order after the
owner decision (port choice): only the Hole user can see or enter its gate.
================
*/
func (rt *Runtime) templeGateRefusal(division string, c *enterworld.Character, gate questGate, nowMs int64) uint8 {
	if !templeGateVisibleTo(gate, c) {
		return templeUnknownGate
	}
	if !monster.ForgottenWorldEntryEnabled() || rt.Monsters == nil {
		return errCodeGateMoveFailed
	}
	live, open := rt.Monsters.PopulationLease(division, gate.layer.ID)
	if !open || live != gate.layer {
		return errCodeGateMoveFailed
	}
	if rt.Monsters.CheckPopulationTransfer(division, gate.layer.ID, false) == instance.PlayerLimitReached {
		return templeEnterFull
	}
	if enterworld.DressedJob(c) != 0 {
		return templeEnterOutfit
	}
	minimum, maximum, banded := temple.Band(int(gate.layer.ID.Definition()))
	if !banded {
		return errCodeGateMoveFailed
	}
	level := rewardLevel(c)
	if level < int64(minimum) || level > int64(maximum) {
		return templeEnterLevel
	}
	if ridingCOS(c) != 0 {
		return templeEnterRide
	}
	if rt.transportSummoned(c) {
		return templeEnterTrade
	}
	if rt.inFreeBattle(c) {
		return templeEnterOutfit
	}
	cooldown := c.InstanceGroupCooldowns[temple.Group]
	if cooldown.ExpiryUnixMs > nowMs && (cooldown.Layer != uint32(gate.layer.ID) ||
		cooldown.Allocation != rt.instanceAllocation(division, gate.layer)) {
		return templeEnterCooldown
	}
	return 0
}

/*
================
enterTempleGate

Claim 6.2: entry writes the per-character group keeper.
The relocation commit owns both the destination and the cooldown, so a
failed transfer cannot charge the keeper. Same-layer re-entry is allowed.
================
*/
func (rt *Runtime) enterTempleGate(division string, c *enterworld.Character, gate questGate) OpResult {
	nowMs := rt.Now().UnixMilli()
	if refusal := rt.templeGateRefusal(division, c, gate, nowMs); refusal != 0 {
		return portalFailure(refusal)
	}
	previous, existed := c.InstanceGroupCooldowns[temple.Group]
	wasNil := c.InstanceGroupCooldowns == nil
	status := rt.transferCharacterToInstanceAdmitted(division, c, gate.layer, gate.to.spawn, func() bool {
		// Claim 6.2: a live keeper for this
		// allocation is kept without extending its expiry.
		if previous.ExpiryUnixMs > nowMs {
			return true
		}
		if c.InstanceGroupCooldowns == nil {
			c.InstanceGroupCooldowns = map[string]domain.InstanceGroupCooldown{}
		}
		c.InstanceGroupCooldowns[temple.Group] = domain.InstanceGroupCooldown{
			Layer: uint32(gate.layer.ID), Allocation: rt.instanceAllocation(division, gate.layer), ExpiryUnixMs: nowMs + temple.CooldownMs,
		}
		return true
	})
	if status != instance.Success {
		rt.deps.Update(c, "temple-entry-rollback", func() bool {
			if wasNil {
				c.InstanceGroupCooldowns = nil
			} else if existed {
				c.InstanceGroupCooldowns[temple.Group] = previous
			} else {
				delete(c.InstanceGroupCooldowns, temple.Group)
			}
			return true
		})
		return portalFailure(errCodeGateMoveFailed)
	}
	frames := rt.questTeleportFrames(c, gateInstanceTravel, gate.gid)
	frames = append(frames, rt.triggerTempleEntrance(division, c, gate.layer, nowMs)...)
	return OpResult{Frames: frames}
}

/*
================
removeTempleEntryGates

Port choice (claim 4.6): the gate stands for its destination layer's
lifetime, including when that layer is released by another programme.
Only gates raised for this lease go: a packed layer id is reused, and a
stale close must not take down the gate of the layer now in the slot.

The gate stands in the persistent world, where its owner may still be
watching, and the NPC scope pass only despawns objects still in its
roster. The owner (the only session it was published to) therefore gets
an explicit object despawn carrying the scope change, as a picked-up
arena power-up does.
================
*/
func (rt *Runtime) removeTempleEntryGates(division string, lease instance.Lease) {
	var removed []questGate
	rt.questGates.mu.Lock()
	for gid, gate := range rt.questGates.byGID {
		if gate.division == division && gate.layer == lease {
			delete(rt.questGates.byGID, gid)
			removed = append(removed, gate)
		}
	}
	rt.questGates.mu.Unlock()
	var batches []simulation.DivisionFrames
	for _, gate := range removed {
		if gate.ownerID == 0 {
			continue
		}
		batches = append(batches, simulation.DivisionFrames{DivisionID: division, OnlyCharacterID: gate.ownerID,
			Frames: simFrames([]wire.Frame{groundDespawn(gate.gid)})})
	}
	rt.queueMonsterLegFrames(batches)
}
