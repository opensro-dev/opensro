/*
===========================================================================
harbour_command.go - verified harbour inputs under the division lock.
===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

func (rt *Runtime) receiveTableVoice(division string, c *enterworld.Character, gid uint32, payload []byte) {
	if len(payload) != 6+voiceSamples || gid != enterworld.ObjectIDForCharacter(c) || !enterworld.CharacterAlive(c) {
		return
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	now := rt.Now().UnixMilli()
	world := rt.liveWorld(simulation.WorldKey(division, c.Name), c, now)
	if world.Sitting && simulation.DiningSeat(world.Spawn) == int(payload[5]) {
		rt.fleet(division).voice.enqueue(patron{gid, c.ID, int(payload[5])}, payload[6:], now)
	}
}

func (rt *Runtime) harbourCommand(division string, c *enterworld.Character, gid uint32, kind byte, data uint32) OpResult {
	unlock := rt.lockDivision(division)
	defer unlock()
	now := rt.Now().UnixMilli()
	switch kind {
	case berthRequest:
		return rt.requestBerth(division, c, data)
	case serviceReport:
		world := rt.liveWorld(simulation.WorldKey(division, c.Name), c, now)
		if data == 1 || world.Sitting && enterworld.CharacterAlive(c) {
			rt.fleet(division).service.command(patron{gid, c.ID, simulation.DiningSeat(world.Spawn)}, data, now)
		}
	case plankReport:
		rt.crossPlank(division, c, data)
		if data != 0 && c.World != nil && c.World.BoatCaptain == data {
			return OpResult{Frames: []wire.Frame{goldFrame(c)}}
		}
	case deckReport:
		rt.recordDeck(division, c, data)
	default:
		if h := rt.fleet(division).hall; h != nil && enterworld.CharacterAlive(c) {
			h.command(gid, kind, data, now)
		}
	}
	return OpResult{}
}
