/*
===========================================================================

relocation.go - moving a character elsewhere, possibly into another world

The server-driven teleport (the reference server's player world teleport)
that a GM warp and the fortress war's expulsions share: settle the pose at
the destination, move the world membership, carry the returning pet, then
rebuild the scene with an ordered re-entry. Anything that fails before the
re-entry is published is rolled back; a client never sees half a move.

===========================================================================
*/
package action

import (
	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

// A teleport replaces the voyage along with the position. Gate travel can
// then install a new voyage. Keep ownership and the pre-commit world intact
// for rollback. In-place reloads and revives still use writeBackWorld.
func writeBackTeleport(c *enterworld.Character, state simulation.WorldState) {
	writeBackWorld(c, state)
	clearVoyage(c)
}

func clearVoyage(c *enterworld.Character) {
	c.World.BoatSource = 0
	c.World.BoatDock = nil
	c.World.BoatMooring = nil
	c.World.BoatCaptain = 0
	c.World.BoatVoyage = 0
}

/*
================
relocateCharacter

admit runs inside the character update and returns the destination, or
false to refuse. The caller holds the division lock; the character's own
frames go through PushCharacterFrames and its peers see the correction.
================
*/
func (rt *Runtime) relocateCharacter(division string, c *enterworld.Character, label string, admit func() (travelPoint, bool)) bool {
	if c == nil || rt.PushCharacterFrames == nil {
		return false
	}
	name, key := c.Name, simulation.WorldKey(division, c.Name)
	var previousCombatPets []combatPetModeVitals
	var previous simulation.WorldState
	var previousWorld *enterworld.CharacterWorld
	var previousTeam *domain.EventMembership
	var arrival travelPoint
	currentWorld := instance.ID(domain.CharacterWorldInstance(c))
	rt.bindResidentRegion(key, rt.Now().UnixMilli())
	if !rt.deps.Update(c, label, func() bool {
		if c.DeletePending {
			return false
		}
		previousTeam = c.EventMembership
		var admitted bool
		if arrival, admitted = admit(); !admitted {
			return false
		}
		previousWorld = c.World
		state := rt.Worlds.Update(key, func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
			previous = *w
			w.Spawn = arrival.spawn
			w.MoveSegment = nil
			w.Sitting = false
			w.PostureTransitionUntilMs = 0
			w.SpawnSet = true
			w.MovementSourceSeeded = true
		})
		writeBackTeleport(c, state)
		rt.notePlacement(c, "relocation")
		c.World.MoveSegment = nil
		previousCombatPets = rt.setCombatPetWorld(c, arrival.world)
		return true
	}) {
		log.WithFields(log.Fields{"character": name, "label": label}).Info("relocation: not admitted (the destination was refused or the character is being deleted)")
		return false
	}
	rollback := func() {
		rt.deps.Update(c, label+"-rollback", func() bool {
			rt.Worlds.Update(key, func() simulation.WorldState { return previous }, func(w *simulation.WorldState) { *w = previous })
			c.World = previousWorld
			c.EventMembership = previousTeam
			restoreCombatPetModeVitals(previousCombatPets)
			return true
		})
	}
	membership, moved := rt.moveWorldMembership(division, c, currentWorld, arrival.world)
	if !moved {
		log.WithFields(log.Fields{"character": name, "label": label, "from": uint32(currentWorld), "to": uint32(arrival.world)}).Warn("relocation: the world membership move was refused")
		rollback()
		return false
	}
	destination := arrival.spawn
	rt.endTransformForLoading(division, c)
	rt.endPartyAurasForLoading(division, c)
	rt.endBerserkForLoading(division, c)
	previousPets := rt.relocateReturningPet(division, c, destination)
	packets, ok := rt.deps.ReentryPackets(division, name)
	if !ok || len(packets) == 0 || packets[0].NativeOpcode != enterworld.OpcodeResetClient {
		log.WithFields(log.Fields{"character": name, "label": label, "region": destination.RegionID, "ok": ok, "packets": len(packets)}).Warn("relocation: the re-entry could not be built")
		if currentWorld != arrival.world {
			rt.restorePopulationSession(membership)
		}
		rt.restoreCompanionRelocation(previousPets)
		// No partial reset may escape: never leave the actor staring at an
		// unfinished loading screen.
		rollback()
		return false
	}
	if currentWorld != arrival.world {
		rt.retirePetShields(division, name)
	}
	rt.noteTeleportArrival(division, c)
	rt.bindResidentRegion(key, rt.Now().UnixMilli())
	rt.retireReturnForReentry(division, c)
	corpses, _ := rt.retireCompanionCorpses(division, c)
	frames := rt.sceneEntryFrames(division, c, packets, corpses)
	if _, _, bodyStatus := rt.characterLifeState(division, c); bodyStatus != 0 {
		frames = append(frames, bodyStatusFrame(enterworld.ObjectIDForCharacter(c), bodyStatus))
	}
	rt.PushCharacterFrames(division, name, frames)
	rt.Pending.Clear(grounditem.PendingKey(division, name))
	rt.Selected.Clear(division, name)
	rt.closeStorageSession(division, name)
	rt.NpcDialogs.Clear(division, name)
	rt.ClearCombatIntent(division, name)
	rt.clearSkillFinalizes(division, name)
	rt.clearCompoundJob(compoundKey{division, name})
	rt.AbandonExchange(division, name)
	rt.AbandonStall(division, name)
	if rt.PushDivisionPeerFrames != nil {
		rt.PushDivisionPeerFrames(division, name, []wire.Frame{{Opcode: wire.OpObjectSourceCorrection, Payload: wire.ObjectSourceCorrection{Gid: enterworld.ObjectIDForCharacter(c), Position: wire.Position{RegionID: destination.RegionID, X: float32(destination.X), Y: float32(destination.Y), Z: float32(destination.Z), Heading: destination.Angle}}.Encode()}})
	}
	return true
}

/*
================
AdoptEntrySpawn

Enter-world moved the saved spawn before publishing it (a terrain lift or a
stranded rescue, enterworld.adoptEntryPlacement). Commit that stand to the
live world and the record in one update, so the next move starts where the
client was placed and a later login does not repeat the rescue.
================
*/
func (rt *Runtime) AdoptEntrySpawn(division, name string, spawn simulation.Spawn) {
	unlock := rt.lockDivision(division)
	defer unlock()
	c := rt.findCharacter(division, name)
	if c == nil {
		return
	}
	key := simulation.WorldKey(division, c.Name)
	rt.deps.Update(c, "entry-placement", func() bool {
		if c.DeletePending {
			return false
		}
		state := rt.Worlds.Update(key, func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
			w.Spawn = spawn
			w.MoveSegment = nil
			w.SpawnSet = true
			w.MovementSourceSeeded = true
		})
		writeBackWorld(c, state)
		rt.notePlacement(c, "entry-spawn")
		c.World.MoveSegment = nil
		return true
	})
}
