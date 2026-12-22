/*
===========================================================================

enraged_reservation.go - pickups of a drop reserved to a rank

Port-only, custom (SRO_SERVER_MISSIONS, the Enraged ranked rewards;
owner, 2026-12-22). A rank's drops carry a grounditem.Reservation: the
characters the ranking froze at the kill and their party's item-share
mode then. Until the reservation ends only they take the drops, by hand
or by pet, whatever party they stand in now; nobody invited after the
kill does. The rotation and the gold split keep their native rules
(alive, same world, 1000 units; the even split with the remainder to
the recipient) but walk the beneficiaries instead of the live party,
with the reservation's own cursor; with share off at the kill the
picker keeps what it picks. The native party lanes are untouched: a
drop without a reservation never reaches this file.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
reservedPickupRecipient

Share off at the kill: the picker. Share on: the next beneficiary by
the reservation's cursor who is present, alive, in the picker's world
and within the native 1000 units (3D) of it; the picker when none is.
================
*/
func (rt *Runtime) reservedPickupRecipient(division string, picker *enterworld.Character, r *grounditem.Reservation, nowMs int64) *enterworld.Character {
	if !r.Share() {
		return picker
	}
	roster := rt.reservationRoster(division, r)
	origin, found := roster.actors[enterworld.ObjectIDForCharacter(picker)]
	if !found {
		return picker
	}
	from := rt.sharePose(division, origin, nowMs)
	gid, ok := r.Next(func(gid uint32) bool {
		candidate, found := roster.actors[gid]
		return found && candidate.world == origin.world && enterworld.CharacterAlive(candidate.character) &&
			withinGoldShareRange(from, rt.sharePose(division, candidate, nowMs))
	})
	if !ok {
		return picker
	}
	return roster.actors[gid].character
}

/*
================
pickupGoldShares

The heap's split for recipient: the beneficiaries' when the heap is
reserved to a rank, the native party split otherwise; nil when no
split applies.
================
*/
func (rt *Runtime) pickupGoldShares(division string, recipient *enterworld.Character, item grounditem.Item, nowMs int64) []goldShare {
	if item.Reserved == nil {
		return rt.partyGoldShares(division, recipient, item.GoldAmount, nowMs)
	}
	if !item.Reserved.Share() {
		return nil
	}
	roster := rt.reservationRoster(division, item.Reserved)
	self := enterworld.ObjectIDForCharacter(recipient)
	origin, found := roster.actors[self]
	if !found {
		return nil
	}
	from := rt.sharePose(division, origin, nowMs)
	var eligible []*enterworld.Character
	for _, gid := range item.Reserved.Members() {
		member, ok := roster.actors[gid]
		if !ok || (gid != self && (member.world != origin.world || !withinGoldShareRange(from, rt.sharePose(division, member, nowMs)))) {
			continue
		}
		eligible = append(eligible, member.character)
	}
	if len(eligible) < 2 {
		return nil
	}
	return splitGold(recipient, item.GoldAmount, eligible)
}

/*
================
reservationRoster

The beneficiaries present in the division (the share lanes' presence
rules), without their party: the reservation stands for it.
================
*/
func (rt *Runtime) reservationRoster(division string, r *grounditem.Reservation) rewardRoster {
	wanted := map[uint32]bool{}
	for _, gid := range r.Members() {
		wanted[gid] = true
	}
	return rt.shareRosterOf(division, wanted, nil)
}

/*
================
sharePose

An actor's live pose in the native share measure's form.
================
*/
func (rt *Runtime) sharePose(division string, a rewardActor, nowMs int64) monster.Pose {
	pose := rt.rewardActorPose(division, a, nowMs)
	return monster.Pose{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}
}

/*
================
mayTakeReserved

Whether c may take a drop reserved to a rank: one of its beneficiaries.
================
*/
func mayTakeReserved(c *enterworld.Character, item grounditem.Item) bool {
	return c != nil && item.Reserved.Allows(enterworld.ObjectIDForCharacter(c))
}
