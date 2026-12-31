/*
===========================================================================

mallsilkpets.go - pets, mounts and trade transports for silk as well

Port-only, custom (owner 2026-12-23: "why would they leave the silk shop?
pets and vehicles should be added"). The mall sells these goods for
Activity Honor and gold (mallhonor.go). With SRO_MALL_SILK_PETS on, each
also gets a second listing for silk in the same tab. The honor and gold
listing stays as it is.

A silk copy is always account-bound, paid with earned silk or not:
otherwise free hourly silk would become pets to sell for gold. The basic
Monkey and the winter Snowman keep their one price. Without
SRO_HONOR_EARN_GOODS nothing sells for honor and gold, so there is
nothing to list twice.

===========================================================================
*/
package commerce

import (
	"math"
	"slices"
)

// EnvMallSilkPets lists the pets, mounts and transports for silk too.
const EnvMallSilkPets = "SRO_MALL_SILK_PETS"

// The silk prices. A hauler's is its tier's (haulerTierOf).
const (
	silkGrabPet   = 500
	silkAttackPet = 1000
	silkMount     = 75
)

// silkPetPackageMask gives a silk copy its own package identity.
const silkPetPackageMask uint32 = 1 << 27

/*
================
SilkPetsEnabled
================
*/
func SilkPetsEnabled() bool {
	enabled, _ := switchFromEnv(EnvMallSilkPets, false)
	return enabled
}

/*
================
silkPetPrice

The silk price of an offer's second listing; 0 for an offer that gets
none. Only a single good sold for gold, with or without honor, has one.
================
*/
func silkPetPrice(offer MallPackage) uint32 {
	if offer.GoldPrice == 0 || offer.Silk != 0 || offer.RentDays != 0 || offer.Count != 0 ||
		len(offer.Contents) != 1 || offer.Contents[0].Ref == nil {
		return 0
	}
	code := offer.Contents[0].Ref.Codename
	switch {
	case slices.Contains(honorPets, code):
		return silkAttackPet
	case slices.Contains(honorAbilityPets, code):
		return silkGrabPet
	case slices.Contains(honorRides, code):
		return silkMount
	case slices.Contains(honorTransports, code):
		return haulerTierOf(code).silk
	}
	return 0
}

/*
================
MallCatalog.AddSilkPets

Appends the silk copies, each at its tab's next free slot, after every
pass that prices or removes an offer. Returns how many were listed and
how many found their tab full.
================
*/
func (c *MallCatalog) AddSilkPets() (listed, full int) {
	if !SilkPetsEnabled() {
		return 0, 0
	}
	next := map[MallAddress]int{}
	for _, offer := range c.Offers {
		tab := offer.MallAddress
		tab.Slot = 0
		next[tab] = max(next[tab], int(offer.Slot)+1)
	}
	for _, offer := range slices.Clone(c.Offers) {
		price := silkPetPrice(offer)
		if price == 0 {
			continue
		}
		tab := offer.MallAddress
		tab.Slot = 0
		if next[tab] > math.MaxUint8 {
			full++
			continue
		}
		offer.Slot = uint8(next[tab])
		next[tab]++
		offer.PackageID ^= silkPetPackageMask
		offer.HonorPrice, offer.GoldPrice = 0, 0
		offer.Silk, offer.CurrencyMask = price, 2
		offer.AccountBound = true
		c.Offers = append(c.Offers, offer)
		listed++
	}
	return listed, full
}
