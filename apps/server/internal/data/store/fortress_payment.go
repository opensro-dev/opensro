/*
===========================================================================

fortress_payment.go - the fortress manager's payment door (#4981, #4980)

The player's gold and their guild's points move under one lock hold and in
one commit, so neither payer can be charged without the other.

===========================================================================
*/
package store

import (
	"math"

	"opensro.online/server/internal/domain"
)

/*
================
fortressPaymentDoor

The labels one service commits under. The economy ledger names the gold by
them (domain/economy.go).
================
*/
type fortressPaymentDoor struct {
	charge, refund string
}

var fortressPaymentDoors = map[domain.FortressService]fortressPaymentDoor{
	domain.FortressServiceDungeon:  {charge: "siege-dungeon-entry", refund: "siege-dungeon-entry-refund"},
	domain.FortressServiceBlessing: {charge: "fortress-blessing", refund: "fortress-blessing-refund"},
}

var _ domain.FortressPaymentStore = storeGuildDoor{}

/*
================
PayFortressService

Gold is checked before points, the reference procedure's order.
================
*/
func (door storeGuildDoor) PayFortressService(division string, characterID int64, service domain.FortressService, price domain.FortressPrice) (domain.GuildSnapshot, domain.FortressPayment) {
	s := door.s
	s.mu.Lock()
	defer s.mu.Unlock()
	id, guild, members, _, actor, refusal := door.authorizedGuildActorLocked(division, characterID, domain.GuildAuthorization{})
	if refusal.Refused() {
		return domain.GuildSnapshot{}, domain.FortressPaymentRefused
	}
	if actor.Gold == nil || *actor.Gold < price.Gold {
		return domain.GuildSnapshot{}, domain.FortressGoldShort
	}
	if guild.GP < price.GuildPoints {
		return domain.GuildSnapshot{}, domain.FortressPointsShort
	}
	guild.GP -= price.GuildPoints
	door.commitFortressPaymentLocked(fortressPaymentDoors[service].charge, guildKey{division: division, guildID: id}, guild, actor, *actor.Gold-price.Gold)
	return domain.GuildSnapshot{Guild: guild, Members: members}, domain.FortressPaid
}

/*
================
RefundFortressService

Returns one paid price to the same two payers. Balances that could not
hold it refuse the refund whole.
================
*/
func (door storeGuildDoor) RefundFortressService(division string, characterID int64, service domain.FortressService, price domain.FortressPrice) bool {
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
	door.commitFortressPaymentLocked(fortressPaymentDoors[service].refund, guildKey{division: division, guildID: id}, guild, actor, *actor.Gold+price.Gold)
	return true
}

/*
================
commitFortressPaymentLocked

Writes both payers' new balances in one commit. s.mu held.
================
*/
func (door storeGuildDoor) commitFortressPaymentLocked(label string, key guildKey, guild domain.GuildRecord, actor *domain.Character, gold int64) {
	s := door.s
	s.beginDoorLocked(actor)
	actor.Gold = &gold
	s.guilds[key.division][key.guildID] = guild
	s.markGuildLocked(key)
	s.finishDoorLocked(label, false, []*domain.Character{actor})
}
