// Runtime actors have no socket session. Include their held spawns in
// mid-world recordings, using the same rows the viewer received on entry.
package main

import (
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

func (game *gameplayPlane) appendCaravanSpawn(frames []simulation.Frame, look caravanActorLook, gid uint32, at simulation.Spawn) []simulation.Frame {
	frames = append(frames, game.items.PeerItemReferences(look.appearance.ItemIDs())...)
	frames = append(frames, simulation.Frame{Opcode: wire.OpSingleObjectSpawn, Payload: simulation.BuildPeerSpawnRow(look.appearance, gid, at), ScopeGID: gid, ScopeVisible: true})
	if !look.alive {
		frames = append(frames, simulation.Frame{Opcode: wire.OpObjectStateRefresh, Payload: (wire.ObjectStateRefresh{Gid: gid, StateType: wire.StateChannelLife, Value: wire.LifeStateDead}).Encode()})
	}

	return frames
}
func (game *gameplayPlane) appendCaravanTransport(frames []simulation.Frame, look caravanActorLook, gid uint32, at simulation.Spawn, unit *caravanai.AgentUnit, c *enterworld.Character) []simulation.Frame {
	pet := &look.pet
	petWalk, petRun, petScale := game.caravanTransportSpeeds(pet.Codename, unit.RunSpeed)
	row := wire.CosSpawnBand2{Band: 2, RefObjID: pet.RefObjID, Gid: pet.GID, Position: wire.Position{RegionID: at.RegionID, X: unit.X, Y: unit.Y, Z: unit.Z}, Walk: petWalk, Run: petRun, Scale: petScale, Name: pet.Name, OwnerName: c.Name, OwnerGid: gid,
		// The owner's job marks the transport for the client's hostility
		// test (a Thief's plain click on a Trader's), as on the agent itself.
		HoldType: look.holdType}
	frames = append(frames, simulation.Frame{Opcode: wire.OpSingleObjectSpawn, Payload: wire.EncodeCosSpawnBand2(row), ScopeGID: pet.GID, ScopeVisible: true})

	return frames
}

func (game *gameplayPlane) replayActors(frames []simulation.Frame, held map[uint32]bool) []simulation.Frame {
	if game.caravanAgents != nil {
		roster := game.caravanAgents.SnapshotDivisionRosterInto(game.divisionID, nil)
		frames = game.appendHeldActors(frames, held, roster)
	}
	if game.jobWar != nil && game.jobWar.debugActive() && game.jobWar.debug.visible {
		b := game.jobWar.debug
		frames = b.game.appendHeldActors(frames, held, b.units[:])
	}
	return frames
}

func (game *gameplayPlane) appendHeldActors(frames []simulation.Frame, held map[uint32]bool, roster []caravanai.AgentUnit) []simulation.Frame {
	for i, c := range game.caravanActors {
		gid := enterworld.ObjectIDForCharacter(c)
		if !held[gid] || i >= len(roster) {
			continue
		}
		u := &roster[i]
		look := game.readCaravanActorLook(c, u, u.AvailableForHire && !u.RespawnPending)
		at := game.items.LiveSpawnFor(game.divisionID, c)
		frames = game.appendCaravanSpawn(frames, look, gid, at)
		if !look.hasPet || !held[look.pet.GID] {
			continue
		}
		frames = game.appendCaravanTransport(frames, look, gid, at, u, c)
		if look.pet.Mounted {
			frames = append(frames, simulation.Frame{Opcode: wire.OpCosRideState, Payload: wire.EncodeCosRideState(gid, true, look.pet.GID)})
		}
	}
	return frames
}
