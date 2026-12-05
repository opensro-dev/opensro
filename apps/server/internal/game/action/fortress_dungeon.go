/*
===========================================================================

fortress_dungeon.go - the Cave of Discipline at the fortress manager

#5726 slice 2: the manager's dungeon query/refresh and creation. The
stock client composes no dungeon action, so the port speaks the later
dispatcher's family on its 0x71E1 wire (siege.ActionDungeonQuery /
ActionDungeonCreate) with the v1.150 answer shape ([action][1]... or
[action][2][the low byte of the native refusal], the notice category
every fortress answer uses). Admission and ordering are the later
server's handlers, read in full:

	Query:  no fortress (0x03); no guild 0x280B; neither the holder nor
	        its union 0x283D; no dungeon 0x2842. Before answering, the
	        day's creation count resets when the last creation fell on
	        another local day, and the reset is persisted.
	Create: no fortress (0x03); no guild 0x280B; not the holder 0x2806;
	        the caller's fortress role not commander, deputy or war
	        administrator 0x283E; no dungeon 0x2842; a cave already
	        standing 0x2844; the stored count at the daily limit 0x2843
	        (the raw count: only the query above restarts the day); the
	        manager's dungeon flag down for the war (thirty minutes
	        before it until its end) 0x284B; the layer would not open
	        0x2845. A creation costs nothing and charges nobody; the
	        price is the entry's (#5726 slice 3), and the union hears
	        the opening with the timer's notices (slice 5).

The answers are the later server's own shapes, with no fortress id
(the window asked about one fortress): the query answers {action, 1,
u8 creations today, u8 open, [u8 players inside], u8 free admission}
and a creation {action, 1, u8 1}. The last query byte is a standing layer's
re-entry grant, which the entry slice records - no entry exists yet,
so it is 0 for everyone (slice 3 fills it in).

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/siegedungeon"
)

// Low bytes of the dungeon doors' native refusals (the 0x28xx family
// every fortress answer shows as its low byte).
const (
	dungeonErrNoGuild     uint8 = 0x0b // 0x280B: the caller has no guild
	dungeonErrNotHolder   uint8 = 0x06 // 0x2806: not the holding guild
	dungeonErrNotAlly     uint8 = 0x3d // 0x283D: neither holder nor union
	dungeonErrRole        uint8 = 0x3e // 0x283E: no cave-creating role
	dungeonErrNoDungeon   uint8 = 0x42 // 0x2842: no dungeon row or world
	dungeonErrDailyLimit  uint8 = 0x43 // 0x2843: the day's creations are spent
	dungeonErrAlreadyOpen uint8 = 0x44 // 0x2844: a cave already stands
	dungeonErrOpenFailed  uint8 = 0x45 // 0x2845: the layer would not open
	dungeonErrWarWindow   uint8 = 0x4b // 0x284B: the dungeon flag is down
)

// dungeonCreated is the creation answer's last byte: the later server
// writes a constant 1 after the success byte.
const dungeonCreated uint8 = 1

/*
================
fortressDungeonService

The fortress manager's two dungeon doors, behind the service query's
NPC admission like its other write actions.
================
*/
func (rt *Runtime) fortressDungeonService(division string, c *enterworld.Character, request siege.Interaction) OpResult {
	if request.Action == siege.ActionDungeonQuery {
		return rt.fortressDungeonQuery(division, c, request)
	}
	return rt.fortressDungeonCreate(division, c, request)
}

/*
================
dungeonWorldServed

Whether the cave's world stands in the catalogue: registered only
while SRO_SIEGE_DUNGEON is on, it is the port's siege-dungeon row.
Without it there is no dungeon to ask about or open (0x2842), and
without the world manager there is no layer to stand in one.
================
*/
func (rt *Runtime) dungeonWorldServed() bool {
	if rt.Monsters == nil {
		return false
	}
	_, ok := instance.Lookup(instance.DefinitionID(siegedungeon.WorldID))
	return ok
}

/*
================
fortressDungeonQuery

The window's reading of one fortress's cave, with the day's creation
count restarted first when the last creation fell on another local
day (the refresh is this door's alone; a create reads the count as
stored).
================
*/
func (rt *Runtime) fortressDungeonQuery(division string, c *enterworld.Character, request siege.Interaction) OpResult {
	if rt.Fortresses == nil || rt.Guilds == nil {
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	record, ok := rt.Fortresses.Get(division, request.Fortress)
	if !ok {
		return fortressRefusal(request.Action, fortressErrInvalid)
	}
	var guildID int64
	if c.GuildID != nil {
		guildID = *c.GuildID
	}
	if guildID == 0 {
		return fortressRefusal(request.Action, dungeonErrNoGuild)
	}
	if !rt.fortressDefender(division, record, guildID) {
		return fortressRefusal(request.Action, dungeonErrNotAlly)
	}
	if !rt.dungeonWorldServed() {
		return fortressRefusal(request.Action, dungeonErrNoDungeon)
	}
	creations, _ := rt.Fortresses.RefreshDungeonCreations(division, request.Fortress, rt.Now())
	snapshot, _ := rt.Fortresses.Dungeon(division, request.Fortress)
	w := wire.NewWriter(8).U8(request.Action).U8(1).U8(uint8(creations))
	if !snapshot.Open {
		w.U8(0)
	} else {
		w.U8(1).U8(uint8(snapshot.Inside))
	}
	// Free admission is the entry slice's record (#5726 slice 3): no
	// entry exists yet, so no caller re-enters free.
	w.U8(0)
	return OpResult{Frames: []wire.Frame{{Opcode: opFortressInteractionResult, Payload: w.Payload()}}}
}

/*
================
fortressDungeonCreate

Opens the cave for the holder: a fresh layer of the dungeon world
becomes the fortress's cave and the day's creation is counted, both
persisted before the answer - a failed save releases the fresh
layer again, so the manager never reports a cave nothing holds.
================
*/
func (rt *Runtime) fortressDungeonCreate(division string, c *enterworld.Character, request siege.Interaction) OpResult {
	if rt.Fortresses == nil || rt.Guilds == nil || rt.Monsters == nil || rt.FortressDungeonAllowed == nil {
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	record, ok := rt.Fortresses.Get(division, request.Fortress)
	if !ok {
		return fortressRefusal(request.Action, fortressErrInvalid)
	}
	var guildID int64
	if c.GuildID != nil {
		guildID = *c.GuildID
	}
	if guildID == 0 {
		return fortressRefusal(request.Action, dungeonErrNoGuild)
	}
	if guildID != record.Holder() {
		return fortressRefusal(request.Action, dungeonErrNotHolder)
	}
	if !siegedungeon.CreatorRoleAllowed(rt.guildFortressRole(division, c)) {
		return fortressRefusal(request.Action, dungeonErrRole)
	}
	if !rt.dungeonWorldServed() {
		return fortressRefusal(request.Action, dungeonErrNoDungeon)
	}
	snapshot, _ := rt.Fortresses.Dungeon(division, request.Fortress)
	if snapshot.Open {
		return fortressRefusal(request.Action, dungeonErrAlreadyOpen)
	}
	if snapshot.Creations >= siegedungeon.Config().DailyCreationLimit {
		return fortressRefusal(request.Action, dungeonErrDailyLimit)
	}
	now := rt.Now()
	if !rt.FortressDungeonAllowed(now.UnixMilli()) {
		return fortressRefusal(request.Action, dungeonErrWarWindow)
	}
	lease, opened := rt.Monsters.OpenInstanceLayer(division, instance.DefinitionID(siegedungeon.WorldID))
	if !opened {
		return fortressRefusal(request.Action, dungeonErrOpenFailed)
	}
	if !rt.Fortresses.OpenDungeon(division, request.Fortress, lease, now) {
		rt.releaseDungeonLayer(division, lease)
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	payload := wire.NewWriter(3).U8(request.Action).U8(1).U8(dungeonCreated).Payload()
	return OpResult{Frames: []wire.Frame{{Opcode: opFortressInteractionResult, Payload: payload}}}
}

/*
================
releaseDungeonLayer

Closes a freshly opened layer nobody took (a failed creation): it
stands empty by construction, so retirement releases it at once.
================
*/
func (rt *Runtime) releaseDungeonLayer(division string, lease instance.Lease) {
	rt.Monsters.BeginPopulationRetirement(division, lease)
	rt.Monsters.ReleasePopulation(division, lease)
}
