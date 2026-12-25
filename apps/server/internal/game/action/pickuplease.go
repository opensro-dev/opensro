/*
===========================================================================

pickuplease.go - pickup pets that never expire

Port-only, custom (SRO_PICKUP_PETS_PERMANENT, off by default). A native
pickup pet lives for the minutes its summoner item names and is renewed
with a clock item. With the switch on, a pickup pet's lease has no end:
new ones from their first summon, those a player already has, expired ones
included, when their owner enters the world or summons them.

The lease is a deadline no clock reaches, not a missing one: every rule
that compares it, and the wire's remaining time, which clamps to 68 years,
work unchanged for old and new clients. A pet made permanent stays so when
the switch is turned off again: its owner was promised it. A clock item
used on one is refused and not spent (extendCompanionLease).

===========================================================================
*/
package action

import (
	"math"
	"os"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

// EnvPickupPetsPermanent switches it on ("on", "1" or "true").
const EnvPickupPetsPermanent = "SRO_PICKUP_PETS_PERMANENT"

const (
	// permanentLeaseUnix is the deadline of a lease without an end.
	permanentLeaseUnix int64 = math.MaxInt64
	// pickupPetBand is the pickup family in a pet's type word.
	pickupPetBand uint16 = 4
	// cosStateAlive is the state bit a lapsed lease can cost a pet.
	cosStateAlive uint32 = 1
)

/*
================
PickupPetsPermanentFromEnv
================
*/
func PickupPetsPermanentFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvPickupPetsPermanent))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
pickupLease

A new pickup pet's deadline: minutes from now, or no end.
================
*/
func (rt *Runtime) pickupLease(nowUnix, minutes int64) int64 {
	if rt.PickupPetsPermanent {
		return permanentLeaseUnix
	}
	return nowUnix + minutes*companionLeaseSecondsPerMinute
}

/*
================
keepPickupPet

Gives a pickup pet the player already has its lease without an end. A
lapsed one lives again, as a renewal makes it. True when the pet changed.
================
*/
func (rt *Runtime) keepPickupPet(pet *domain.CharacterCOS, ref *enterworld.CharacterRef, nowUnix int64) bool {
	if !rt.PickupPetsPermanent || ref.TidWord>>11 != pickupPetBand || pet.RentalExpiresAtUnix == permanentLeaseUnix {
		return false
	}
	if pet.RentalExpiresAtUnix <= nowUnix {
		pet.StateFlags |= cosStateAlive
	}
	pet.RentalExpiresAtUnix = permanentLeaseUnix
	pet.RefreshRentalTimes(nowUnix)
	return true
}
