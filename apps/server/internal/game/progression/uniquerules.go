/*
===========================================================================

uniquerules.go - unique-monster reward rules (port-only, not native)

Port-only, not native (owner-approved TUNING deviation, 2026-10-20,
hunting patch). The native server's monster drop admission
admits each prepared drop of a unique exactly like any other
monster's: past six levels above the monster the threshold falls by four
percent per level, so a level-90 hunter loots nothing from Tiger Girl
(level 20, threshold -180) and only same-level uniques such as Demon
Shaitan ever paid out. Four switches change that. The existing gap and
ticket rules default ON; the new equipment-level and seal rules are opt-in:

  - SRO_UNIQUE_GAP_EXEMPT: a unique's drops (spawn grade 3 or 8, the
    RollsUniqueDrops grades) bypass the drop admission threshold entirely.
  - SRO_UNIQUE_POP_TICKET: every unique kill leaves exactly two Magic
    Pop tickets (ITEM_MALL_GACHA_CARD; owner 2026-12-01, raised from the
    one of 2026-10-20), a dungeon boss's one (owner 2026-12-24,
    action.UniquePopTickets). The native assigned rows already carry the card
    at probability 1.0 (vSRO _RefMonster_AssignedItemDrop; two for the
    Bone Lord and the Roc), so the rule retires every admitted native
    card and appends the guaranteed ones instead.
  - SRO_UNIQUE_MAX_LEVEL_LOOT: every unique (RollsUniqueDrops grades 3
    and 8) rolls all its equipment - the prepass special gear, the
    ordinary and rare equipment kinds, and the guaranteed seals - at the
    level cap's degree (item/loot.UniqueCapDropLevel: degree 9 at cap 90,
    10 at cap 100, 11 at cap 110), whatever the unique's own level, even
    when the unique's own level is higher. Its ordinary (non-seal) picks
    also take the level's highest strength tier. Off keeps the native
    unique-level table. Default OFF.
  - SRO_UNIQUE_SEAL_DROPS: every unique kill leaves one Seal of Star of
    the highest degree the drop level offers, one Seal of Moon on a kill
    in five (a unique whose Sun beats that gets its Sun plus 5 points,
    action/monsterunique.go uniqueMoonChance, owner 2026-12-11) and one Seal of Sun at the unique's own chance: Tiger Girl and
    Cerberus 1%, Captain Ivy and Uruchi 5%, Isyutaru 8%, Lord Yarkan 10%,
    Demon Shaitan 15%, the White Viper 50% and the Black Viper 25%, with
    STR/INT copies sharing their base's chance and every other unique
    guaranteeing no Sun (action/uniqueSunChances, owner 2026-11-30).
    Appended after admission and the drop cap, so neither can take a
    guaranteed seal. Default OFF.

Two owner tunings (2026-12-06) refine the last two switches, each empty by
default, which keeps the rule above:
  - SRO_UNIQUE_LOOT_DEGREE: the degree MaxLevelLoot rolls at, in place of
    the level cap's ("10" at cap 90 gives degree-10 unique gear and seals).
  - SRO_UNIQUE_SEAL_CHANCES: the Moon and Sun chances of SealDrops as
    percents for every unique ("moon=10,sun=5"), in place of the Moon one
    kill in five and the per-unique Sun table.

Any switch at "off" restores the exact native rule for its half; all
four off is byte-native. The zero value of UniqueRules is native, so a
Runtime that never wires the env behaves as the original server.

===========================================================================
*/
package progression

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

// EnvUniqueGapExempt exempts unique drops from the level-gap admission.
const EnvUniqueGapExempt = "SRO_UNIQUE_GAP_EXEMPT"

// EnvUniquePopTicket guarantees each unique kill its Magic Pop tickets.
const EnvUniquePopTicket = "SRO_UNIQUE_POP_TICKET"

// EnvUniqueMaxLevelLoot rolls unique equipment at the level cap's degree.
const EnvUniqueMaxLevelLoot = "SRO_UNIQUE_MAX_LEVEL_LOOT"

// EnvUniqueSealDrops guarantees the seal reward of every unique kill.
const EnvUniqueSealDrops = "SRO_UNIQUE_SEAL_DROPS"

// EnvUniqueHighLevelSun gives every unique of level 93 or more without a
// Sun chance of its own one (action/uniqueHighLevelSun). Port-only, custom
// (owner 2026-12-17: the top uniques paid no degree 10 Sun while a level
// 20 one did).
const EnvUniqueHighLevelSun = "SRO_UNIQUE_HIGH_LEVEL_SUN"

// EnvUniqueLootDegree names the degree unique equipment rolls at.
const EnvUniqueLootDegree = "SRO_UNIQUE_LOOT_DEGREE"

// EnvUniqueSealChances names the unique Moon and Sun chances in percent.
const EnvUniqueSealChances = "SRO_UNIQUE_SEAL_CHANCES"

// The degrees a unique's loot may name: the native first to the
// expansion's last (degree 11, cap 110).
const (
	minUniqueLootDegree = 1
	maxUniqueLootDegree = 11
)

/*
================
UniqueRules

The unique-reward switches. The zero value is native (all off).
================
*/
type UniqueRules struct {
	GapExempt bool
	PopTicket bool
	// MaxLevelLoot rolls every unique's equipment tables at the level
	// cap's degree instead of the unique's own level
	// (action/uniqueDropTableLevel). Off is the native table.
	MaxLevelLoot bool
	// SealDrops guarantees one Seal of Star per unique kill plus the
	// Moon and Sun draws (action/prepareUniqueSeals); the Sun follows the
	// unique's own chance (action/uniqueSunChances). Off is native.
	SealDrops bool
	// HighLevelSun gives SealDrops' Sun draw to the level 93+ uniques
	// the Sun table leaves out (EnvUniqueHighLevelSun). Off is the table.
	HighLevelSun bool
	// LootDegree, when not 0, is the degree MaxLevelLoot rolls at instead
	// of the level cap's (EnvUniqueLootDegree).
	LootDegree uint8
	// SealChances, when Named, replaces the Moon draw and the per-unique
	// Sun table of SealDrops (EnvUniqueSealChances).
	SealChances UniqueSealChances
}

/*
================
UniqueSealChances

The unique Moon and Sun chances in percent, every unique alike. The zero
value (not Named) keeps the shipped draws.
================
*/
type UniqueSealChances struct {
	Named bool
	Moon  uint32
	Sun   uint32
}

/*
================
UniqueRulesFromEnv

The existing gap/ticket rules keep their approved default ON. The new
equipment-level and seal rules need explicit "on", "1" or "true"; unset
keeps native equipment selection and ordinary rare rolls for those rules.
================
*/
func UniqueRulesFromEnv() UniqueRules {
	return UniqueRules{
		GapExempt:    uniqueRuleOn(os.Getenv(EnvUniqueGapExempt), true),
		PopTicket:    uniqueRuleOn(os.Getenv(EnvUniquePopTicket), true),
		MaxLevelLoot: uniqueRuleOn(os.Getenv(EnvUniqueMaxLevelLoot), false),
		SealDrops:    uniqueRuleOn(os.Getenv(EnvUniqueSealDrops), false),
		HighLevelSun: uniqueRuleOn(os.Getenv(EnvUniqueHighLevelSun), false),
	}
}

/*
================
uniqueRuleOn

Explicit on/off values, otherwise the rule's own default. The old default-on
rules retain their permissive parsing; opt-in rules fail closed on a typo.
================
*/
func uniqueRuleOn(value string, defaultOn bool) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "on", "1", "true":
		return true
	case "off", "0", "false":
		return false
	}
	return defaultOn
}

/*
================
UniqueTuningFromEnv

The two owner tunings of the unique rules. A malformed value is an error,
so a typo stops the boot instead of paying the shipped rule.
================
*/
func UniqueTuningFromEnv() (degree uint8, chances UniqueSealChances, err error) {
	if text := strings.TrimSpace(os.Getenv(EnvUniqueLootDegree)); text != "" {
		value, convErr := strconv.Atoi(text)
		if convErr != nil || value < minUniqueLootDegree || value > maxUniqueLootDegree {
			return 0, chances, fmt.Errorf("%s: %q is not a degree %d..%d", EnvUniqueLootDegree, text, minUniqueLootDegree, maxUniqueLootDegree)
		}
		degree = uint8(value)
	}
	percents, err := SealPercents(EnvUniqueSealChances, os.Getenv(EnvUniqueSealChances), "moon", "sun")
	if err != nil || len(percents) == 0 {
		return degree, chances, err
	}
	moon, hasMoon := percents["moon"]
	sun, hasSun := percents["sun"]
	if !hasMoon || !hasSun {
		return degree, chances, fmt.Errorf("%s: moon and sun must both be named", EnvUniqueSealChances)
	}
	return degree, UniqueSealChances{Named: true, Moon: moon, Sun: sun}, nil
}
