/*
===========================================================================

fortress_dungeon.go - the Cave of Discipline at the fortress manager

#5726 slices 2-3: the manager's dungeon query/refresh, creation and
entry. The stock client composes no dungeon action, so the port speaks
the later dispatcher's family on its 0x71E1 wire (siege.ActionDungeonQuery /
ActionDungeonCreate / ActionDungeonEnter) with the v1.150 answer shape
([action][1]... or [action][2][the low byte of the native refusal], the
notice category every fortress answer uses). Admission and ordering are
the later server's handlers, read in full (the entry is its manager
action 0x1F, its conditions the teleport conditions recorded for
issue #5726):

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
	        price is the entry's, and the union hears the opening with
	        the timer's notices (slice 5).
	Enter:  no fortress (0x03); no guild 0x280B; neither the holder
	        nor its union 0x283D; no dungeon or none standing 0x2842;
	        the layer full 0x2849; the dungeon flag down 0x284B; an
	        entry condition standing (job suit, free PvP cape, ride,
	        transport, stall - the world group's switches, all on)
	        0x2848, with nothing tidied away; then the price: the gold
	        from the entrant (short 0x280F), the guild points from the
	        entrant's own guild (short 0x280E). An entrant who already paid
	        this opening enters again free. Only a paid, admitted
	        entrant is counted inside; the count comes off again on
	        the generic instance return (instance_world.go).

The answers are the later server's own shapes, with no fortress id
(the window asked about one fortress): the query answers {action, 1,
u8 creations today, u8 open, [u8 players inside], u8 free admission},
a creation {action, 1, u8 1} and an entry {action, 1} (the transfer's
own frames carry the move). The last query byte is the caller's
re-entry grant: 1 once the caller has paid this opening.

===========================================================================
*/
package action

import (
	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/social/guild"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/siegedungeon"
	"opensro.online/server/internal/game/world/simulation"
)

// Low bytes of the dungeon doors' native refusals (the 0x28xx family
// every fortress answer shows as its low byte).
const (
	dungeonErrPointsShort uint8 = 0x0e // 0x280E: the guild's points are short
	dungeonErrGoldShort   uint8 = 0x0f // 0x280F: the entrant's gold is short
	dungeonErrNoGuild     uint8 = 0x0b // 0x280B: the caller has no guild
	dungeonErrNotHolder   uint8 = 0x06 // 0x2806: not the holding guild
	dungeonErrNotAlly     uint8 = 0x3d // 0x283D: neither holder nor union
	dungeonErrRole        uint8 = 0x3e // 0x283E: no cave-creating role
	dungeonErrNoDungeon   uint8 = 0x42 // 0x2842: no dungeon row or world
	dungeonErrDailyLimit  uint8 = 0x43 // 0x2843: the day's creations are spent
	dungeonErrAlreadyOpen uint8 = 0x44 // 0x2844: a cave already stands
	dungeonErrOpenFailed  uint8 = 0x45 // 0x2845: the layer would not open
	dungeonErrConditions  uint8 = 0x48 // 0x2848: an entry condition refuses
	dungeonErrFull        uint8 = 0x49 // 0x2849: the layer is full
	dungeonErrWarWindow   uint8 = 0x4b // 0x284B: the dungeon flag is down
)

// dungeonCreated is the creation answer's last byte: the later server
// writes a constant 1 after the success byte.
const dungeonCreated uint8 = 1

// dungeonEntrySpawn is where an entrant lands: AUTHORED, not native -
// no native entry point is recorded for the cave. The hive field runs
// X -611..-729 at floor Y about -10, Z -2023..+123; the spawn stands
// at the field's south end, past its last row, so an entrant arrives
// outside the packs and walks in.
var dungeonEntrySpawn = simulation.Spawn{RegionID: siegedungeon.Region, X: -675, Y: 0, Z: 200}

/*
================
fortressDungeonService

The fortress manager's three dungeon doors, behind the service query's
NPC admission like its other write actions.
================
*/
func (rt *Runtime) fortressDungeonService(division string, c *enterworld.Character, request siege.Interaction) OpResult {
	if request.Action == siege.ActionDungeonQuery {
		return rt.fortressDungeonQuery(division, c, request)
	}
	if request.Action == siege.ActionDungeonEnter {
		return rt.fortressDungeonEnter(division, c, request)
	}
	return rt.fortressDungeonCreate(division, c, request)
}

/*
================
dungeonWorldServed

Whether the cave's world stands in the catalogue: registered only
while SRO_SIEGE_DUNGEON is on, it is the port's siege-dungeon row.
Without it there is no dungeon to ask about or open (0x2842), and
without the world manager there is no layer to stand in one. The
cave's map must be in the data tree too: the switch once ran without
it, and an entrant was left on the loading screen.
================
*/
func (rt *Runtime) dungeonWorldServed() bool {
	if rt.Monsters == nil || !worldgeom.DungeonServed(siegedungeon.Region) {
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
	// Free admission is the entry door's record: 1 once this caller
	// has paid the standing opening (their re-entry costs nothing).
	free := uint8(0)
	if snapshot.Open && rt.Fortresses.DungeonEntrantPaid(division, request.Fortress, c.Name) {
		free = 1
	}
	w.U8(free)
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
fortressDungeonEnter

Steps one holder-or-union member through the manager into the standing
cave. The refusal order and the conditions-before-payment rule are the
later entry handler's (banner above); the caller holds the division
lock, so the inside count, the charge and the transfer cannot race
another door on this division. A transfer that still fails undoes the
count and the charge, in that order, and answers 0x2845 (0x2849 when
the layer itself reported full).
================
*/
func (rt *Runtime) fortressDungeonEnter(division string, c *enterworld.Character, request siege.Interaction) OpResult {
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
	if !rt.fortressDefender(division, record, guildID) {
		return fortressRefusal(request.Action, dungeonErrNotAlly)
	}
	if !rt.dungeonWorldServed() {
		return fortressRefusal(request.Action, dungeonErrNoDungeon)
	}
	snapshot, _ := rt.Fortresses.Dungeon(division, request.Fortress)
	if !snapshot.Open {
		return fortressRefusal(request.Action, dungeonErrNoDungeon)
	}
	if snapshot.Inside >= siegedungeon.PlayerLimit {
		return fortressRefusal(request.Action, dungeonErrFull)
	}
	if !rt.FortressDungeonAllowed(rt.Now().UnixMilli()) {
		return fortressRefusal(request.Action, dungeonErrWarWindow)
	}
	if rt.dungeonEntryConditionRefused(division, c) {
		return fortressRefusal(request.Action, dungeonErrConditions)
	}
	config := siegedungeon.Config()
	price := domain.FortressPrice{Gold: config.EntryGold, GuildPoints: config.EntryGuildPoints}
	charged := !rt.Fortresses.DungeonEntrantPaid(division, request.Fortress, c.Name)
	var paid domain.GuildSnapshot
	if charged {
		snapshot, refusal, ok := rt.chargeDungeonEntry(division, c, price)
		if !ok {
			return fortressRefusal(request.Action, refusal)
		}
		paid = snapshot
	}
	if !rt.Fortresses.DungeonEnter(division, request.Fortress, c.Name, charged) {
		rt.refundDungeonEntry(division, c, price, charged)
		return fortressRefusal(request.Action, dungeonErrFull)
	}
	status := rt.transferCharacterToInstance(division, c, snapshot.Lease, dungeonEntrySpawn)
	if status != instance.Success {
		rt.Fortresses.DungeonEntryRollback(division, request.Fortress, c.Name, charged)
		rt.refundDungeonEntry(division, c, price, charged)
		if status == instance.PlayerLimitReached {
			return fortressRefusal(request.Action, dungeonErrFull)
		}
		return fortressRefusal(request.Action, dungeonErrOpenFailed)
	}
	if charged {
		rt.publishDungeonCharge(division, c, price, paid)
	}
	payload := wire.NewWriter(2).U8(request.Action).U8(1).Payload()
	return OpResult{Frames: []wire.Frame{{Opcode: opFortressInteractionResult, Payload: payload}}}
}

/*
================
refundDungeonEntry

Returns a charge made for an entry whose transfer never landed: the gold
to the entrant, the points to the guild. A free re-entry charged nothing
and gets nothing back.
================
*/
func (rt *Runtime) refundDungeonEntry(division string, c *enterworld.Character, price domain.FortressPrice, charged bool) {
	if !charged {
		return
	}
	store, ok := rt.guildStore().(domain.FortressPaymentStore)
	if !ok || !store.RefundFortressService(division, c.ID, domain.FortressServiceDungeon, price) {
		log.Errorf("siege dungeon: refund of %d gold and %d guild points to character %d failed", price.Gold, price.GuildPoints, c.ID)
	}
}

/*
================
dungeonEntryConditionRefused

The world group's entry conditions (GROUP_SIEGE_DUNGEON's switches,
every one on in the authored configuration): a worn job suit or free
PvP cape, a ridden companion, a summoned transport or a kept stall
each refuse the entry outright. Nothing is tidied - no companion is
dismissed, no stall closed; the native refusal leaves the world
exactly as it found it.
================
*/
func (rt *Runtime) dungeonEntryConditionRefused(division string, c *enterworld.Character) bool {
	config := siegedungeon.Config()
	if config.JobSuit || config.FreePvpCape {
		job, cape := rt.playerRelationEquipment(c)
		if config.JobSuit && job != 0 {
			return true
		}
		if config.FreePvpCape && cape != 0 {
			return true
		}
	}
	if config.Ride && ridingCOS(c) != 0 {
		return true
	}
	if config.Transport && rt.transportSummoned(c) {
		return true
	}
	if config.Stall && rt.Stalls != nil && rt.Stalls.Keeping(division, c.Name) {
		return true
	}
	return false
}

/*
================
chargeDungeonEntry

Debits the entry price: the gold from the entrant, the guild points from
the entrant's own guild (an ally's guild, never the holder's), in one
store commit so the two can never half-land. False reports the refusal
byte to send; gold is checked before points, as the reference procedure
does.
================
*/
func (rt *Runtime) chargeDungeonEntry(division string, c *enterworld.Character, price domain.FortressPrice) (domain.GuildSnapshot, uint8, bool) {
	store, ok := rt.guildStore().(domain.FortressPaymentStore)
	if !ok {
		return domain.GuildSnapshot{}, fortressErrUnknown, false
	}
	snapshot, outcome := store.PayFortressService(division, c.ID, domain.FortressServiceDungeon, price)
	switch outcome {
	case domain.FortressPaid:
		return snapshot, 0, true
	case domain.FortressGoldShort:
		return snapshot, dungeonErrGoldShort, false
	case domain.FortressPointsShort:
		return snapshot, dungeonErrPointsShort, false
	}
	return snapshot, fortressErrUnknown, false
}

/*
================
publishDungeonCharge

A landed paid entry's receipts: the guild's new points for its other
online members, and the spend on the guild's GP history. The entrant needs
none: the transfer's re-entry was built after the charge and carries both
balances, and a guild delta behind its client reset would find no guild
block to change (guild/baseline.go). It runs after the transfer, so a
refunded charge is never announced or recorded.
================
*/
func (rt *Runtime) publishDungeonCharge(division string, c *enterworld.Character, price domain.FortressPrice, paid domain.GuildSnapshot) {
	rt.guildStore().RecordGuildGPSpend(division, paid.Guild.ID, domain.GuildGPHistoryEntry{
		CharacterID: c.ID, Name: c.Name, Amount: price.GuildPoints,
		Category: domain.GuildGPHistoryDungeon, AtMs: rt.Now().UnixMilli()})
	update := wire.Frame{Opcode: guild.OpGuildUpdatePush, Payload: guild.EncodeGuildGp3B29(paid.Guild.GP)}
	rt.pushGuildMembers(division, paid.Guild.ID, paid.Members, c.ID, []wire.Frame{update})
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
