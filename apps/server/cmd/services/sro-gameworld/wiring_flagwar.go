/*
===========================================================================
wiring_flagwar.go - Publish match actors to nearby players
===========================================================================
*/
package main

import (
	"opensro.online/server/internal/game/item/wire"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
publishFlagWarActors

Sessionless players publish through the object journal so loading, respawns
and late arrivals all see nearby teammates and opponents in their own lease.
================
*/
func (game *gameplayPlane) publishFlagWarActors(ticker *simulation.Ticker, now int64) {
	actors := game.items.FlagWarCombatants(game.divisionID)
	if len(actors) == 0 {
		return
	}
	for _, v := range sessionViews(ticker.Source) {
		if v.DivisionID != game.divisionID || v.Population != actors[0].Population {
			continue
		}
		viewer := v.World.LiveSpawnAt(now)
		var frames []simulation.Frame
		for _, a := range actors {
			gid := simulation.PlayerObjectID(a.CharacterID)
			shown := publishedGID(v.PublishedObjects, gid)
			at := a.World.LiveSpawnAt(now)
			visible := worldgeom.InterestVisible(worldgeom.RegionXZ{RegionID: viewer.RegionID, X: viewer.X, Z: viewer.Z}, worldgeom.RegionXZ{RegionID: at.RegionID, X: at.X, Z: at.Z})
			if shown == visible {
				continue
			}
			if !visible {
				frames = append(frames, simulation.Frame{Opcode: wire.OpObjectDespawn, Payload: (wire.ObjectDespawn{Gid: gid}).Encode(), ScopeGID: gid})
				continue
			}
			frames = append(frames, game.items.PeerItemReferences(a.Appearance.ItemIDs())...)
			frames = append(frames, simulation.Frame{Opcode: wire.OpSingleObjectSpawn, Payload: simulation.BuildPeerSpawnRow(*a.Appearance, gid, at), ScopeGID: gid, ScopeVisible: true})
			if !a.CombatEligible {
				frames = append(frames, simulation.Frame{Opcode: wire.OpObjectStateRefresh, Payload: (wire.ObjectStateRefresh{Gid: gid, StateType: wire.StateChannelLife, Value: wire.LifeStateDead}).Encode()})
			} else if a.World.MovingAt(now) {
				goal := a.World.Spawn
				frames = append(frames, caravanLeg(gid, at, worldgeom.RegionXZ{RegionID: goal.RegionID, X: goal.X, Z: goal.Z}))
			}
		}
		if len(frames) > 0 {
			ticker.Push.PushToSession(v.SessionID, frames)
		}
	}
}
