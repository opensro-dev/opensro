/*
===========================================================================

entry.go - the temple-association entry limit on the Temple region

The native Temple world group carries the TEMPLE_ASSOCIATION entry-limit
condition: with at least MINIMUM_NUM characters with a registered job
(suit worn or not) inside the seven temple groups, a trader or hunter
suit is refused while the trader/hunter union is at least
RATE_MERCHANT_HUNTER percent of them, and a thief suit while the thief
union is at least RATE_THIEF percent. The counts are the
members of the seven groups with USER_COUNTING_ON_TEMPLE_ASSOCIATION on
(the Temple region and its six sanctums); jobless characters are not
counted. The rates and minimum are the pinned shard's GROUP_TEMPLE_DEFAULT
values.

===========================================================================
*/
package pharaohtemple

const (
	// EntryMinimumNum is the total of occupants with a registered job
	// (suit worn or not) needed before the rate limits are read
	// (TEMPLE_ASSOCIATION_MINIMUM_NUM).
	EntryMinimumNum = 30
	// EntryRateMerchantHunter is the trader/hunter union's limit in
	// percent (RATE_MERCHANT_HUNTER).
	EntryRateMerchantHunter = 70
	// EntryRateThief is the thief union's limit in percent (RATE_THIEF).
	EntryRateThief = 70
)

/*
================
EntryAllowed

Whether the native temple-association entry check admits a traveller
dressed in dressedJob (0 outside job mode), given the live union counts
inside the seven temple regions. Below EntryMinimumNum the check always
admits; at or above it an union at or over its rate refuses its own suits.
The percentages use integer truncation, as the native calculation does.
================
*/
func EntryAllowed(dressedJob uint8, traderHunter, thief int) bool {
	total := traderHunter + thief
	if total < EntryMinimumNum {
		return true
	}
	switch dressedJob {
	case SuitTrader, SuitHunter:
		return traderHunter*100/total < EntryRateMerchantHunter
	case SuitThief:
		return thief*100/total < EntryRateThief
	}
	return true
}
