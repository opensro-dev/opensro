/*
===========================================================================

siege_dungeon.go - the Cave of Discipline's entry payment door (#4981)

The entrant's gold and their guild's points move under one lock hold and
in one commit, so neither payer can be charged without the other.

===========================================================================
*/
package store

import (
	"math"

	"opensro.online/server/internal/domain"
)

// The door labels: the economy ledger names the gold by them
// (domain/economy.go).
const (
	siegeDungeonEntryDoor  = "siege-dungeon-entry"
	siegeDungeonRefundDoor = "siege-dungeon-entry-refund"
)

var _ domain.SiegeDungeonStore = storeGuildDoor{}

/*
================
PaySiegeDungeonEntry

Gold is checked before points, the reference procedure's order.
================
*/
func (door storeGuildDoor) PaySiegeDungeonEntry(division string, characterID int64, price domain.SiegeDungeonPrice) (domain.GuildSnapshot, domain.SiegeDungeonPayment) {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()
	id, guild, members, _, actor, refusal := door.authorizedGuildActorLocked(division, characterID, domain.GuildAuthorization{})
	if refusal.Refused() {
		return domain.GuildSnapshot{}, domain.SiegeDungeonRefused
	}
	if actor.Gold == nil || *actor.Gold < price.Gold {
		return domain.GuildSnapshot{}, domain.SiegeDungeonGoldShort
	}
	if guild.GP < price.GuildPoints {
		return domain.GuildSnapshot{}, domain.SiegeDungeonPointsShort
	}
	guild.GP -= price.GuildPoints
	door.commitSiegeDungeonLocked(siegeDungeonEntryDoor, guildKey{division: division, guildID: id}, guild, actor, *actor.Gold-price.Gold)
	return domain.GuildSnapshot{Guild: guild, Members: members}, domain.SiegeDungeonPaid
}

/*
================
RefundSiegeDungeonEntry

Returns one paid price to the same two payers. Balances that could not
hold it refuse the refund whole.
================
*/
func (door storeGuildDoor) RefundSiegeDungeonEntry(division string, characterID int64, price domain.SiegeDungeonPrice) bool {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()
	id, guild, _, _, actor, refusal := door.authorizedGuildActorLocked(division, characterID, domain.GuildAuthorization{})
	if refusal.Refused() || actor.Gold == nil {
		return false
	}
	if *actor.Gold > math.MaxInt64-price.Gold || guild.GP > math.MaxUint32-price.GuildPoints {
		return false
	}
	guild.GP += price.GuildPoints
	door.commitSiegeDungeonLocked(siegeDungeonRefundDoor, guildKey{division: division, guildID: id}, guild, actor, *actor.Gold+price.Gold)
	return true
}

/*
================
commitSiegeDungeonLocked

Writes both payers' new balances in one commit. s.mu held.
================
*/
func (door storeGuildDoor) commitSiegeDungeonLocked(label string, key guildKey, guild domain.GuildRecord, actor *domain.Character, gold int64) {
	s := door.s
	s.beginDoorLocked(actor)
	actor.Gold = &gold
	s.guilds[key.division][key.guildID] = guild
	s.markGuildLocked(key)
	s.finishDoorLocked(label, false, []*domain.Character{actor})
}
