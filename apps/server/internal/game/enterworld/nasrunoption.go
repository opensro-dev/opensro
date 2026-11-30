/*
===========================================================================

nasrunoption.go - the Devil's Spirit magic stone's option (MATTR_NASRUN_UMDU)

Port-only, not native to v1.150. The v1.696 client ships the Devil's
Spirit magic stone (ITEM_MALL_NASRUN_ARCHEMY_MAGICSTONE_UMDU, 3/3/11/7,
Desc1 MATTR_NASRUN_UMDU: "grant extra damage on unique monsters") and
assigns the option to the Spirit (magicoptionassign 3/14/1), but no table
this port reads carries the option's row. This is it, added to the loaded
magicoption table beside the v1.188 avatar rows. Inferred, the owner's
rule (2026-11-28): a stone succeeds half the time, and a success draws
2, 4, 6, 8 or 10 % alike, the extra damage a worn, awake Spirit carrying
the option deals to a unique (combat.Stats.UniqueDamagePercent).

===========================================================================
*/

package enterworld

const (
	// NasrunUniqueDamageParamID is the option's id, the first one above
	// the v1.188 avatar rows (370..376).
	NasrunUniqueDamageParamID uint32 = 377

	// NasrunUniqueDamageOptionName is the stone's Desc1 and the option's
	// codename.
	NasrunUniqueDamageOptionName = "MATTR_NASRUN_UMDU"

	// NasrunUniqueDamageMax is the highest value a stone draws: the extra
	// damage, in percent, on a unique.
	NasrunUniqueDamageMax uint32 = 10

	// NasrunSpiritStoneChance is a stone's success chance, in percent.
	NasrunSpiritStoneChance = 50

	// nasrunUniqueDamageTag is 'umdu', the option switch's code.
	nasrunUniqueDamageTag uint32 = 0x756d6475

	// nasrunOptionDegree is the stone's degree (its Param1).
	nasrunOptionDegree int64 = 1
)

// nasrunUniqueDamageValues are the values a successful stone draws, each
// as likely as the others.
var nasrunUniqueDamageValues = [...]uint32{2, 4, 6, 8, NasrunUniqueDamageMax}

/*
================
NasrunUniqueDamageValues

The values a successful Spirit stone draws, a fresh copy.
================
*/
func NasrunUniqueDamageValues() []uint32 {
	return append([]uint32(nil), nasrunUniqueDamageValues[:]...)
}

/*
================
NasrunMagicOptions

The Spirit stone's option row, a fresh copy: degree 1, a "+" option whose
range words hold the highest value, and the Spirit's descriptor.
================
*/
func NasrunMagicOptions() []MagicOptionRow {
	words := [3]uint32{NasrunUniqueDamageMax, NasrunUniqueDamageMax, NasrunUniqueDamageMax}
	return []MagicOptionRow{{
		RangeWords:  &words,
		ParamID:     NasrunUniqueDamageParamID,
		OptionName:  NasrunUniqueDamageOptionName,
		ParamName:   "+",
		Degree:      nasrunOptionDegree,
		Tag:         nasrunUniqueDamageTag,
		Descriptors: []string{"avatar_nasrun"},
	}}
}

/*
================
PortMagicOptions

Every row the port adds to the loaded magicoption table: the v1.188 avatar
rows, then the Spirit stone's.
================
*/
func PortMagicOptions() []MagicOptionRow {
	return append(AvatarV188MagicOptions(), NasrunMagicOptions()...)
}
