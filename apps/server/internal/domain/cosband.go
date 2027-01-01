/*
===========================================================================

cosband.go - the pet families every companion owner tells apart

A COS reference's band is its TypeID4 (TidWord >> 11). The mercenary band
lives with the mercenary rules (mercenary.go).

===========================================================================
*/
package domain

const (
	// TransportBand is the trade transport family.
	TransportBand = 2
	// GrowthPetBand is the attack (growth) pet family.
	GrowthPetBand = 3
	// PickupPetBand is the grab (pickup) pet family, as the v1.188
	// research server's pickup-pet test classifies it.
	PickupPetBand = 4
	// BatteringRamBand and CatapultBand are a fortress war's two siege
	// engines (later-native, #4982): vehicles their owner rides.
	BatteringRamBand = 10
	CatapultBand     = 11
)

// CombatPetDeathCooldownGroup is a server-only item reuse group for
// all of an owner?s combat-pet summoners and revival items. Native item
// cooldown groups occupy the low byte.
const CombatPetDeathCooldownGroup uint32 = 0x100

/*
================
SiegeEngineBand
================
*/
func SiegeEngineBand(band uint16) bool { return band == BatteringRamBand || band == CatapultBand }
