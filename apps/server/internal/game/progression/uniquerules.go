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
    one of 2026-10-20). The native assigned rows already carry the card
    at probability 1.0 (vSRO _RefMonster_AssignedItemDrop; two for the
    Bone Lord and the Roc), so the rule retires every admitted native
    card and appends the guaranteed two instead: never one, never three.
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
    in five and one Seal of Sun at the unique's own chance: Tiger Girl and
    Cerberus 1%, Captain Ivy and Uruchi 5%, Isyutaru 8%, Lord Yarkan 10%,
    Demon Shaitan 15%, the White Viper 50% and the Black Viper 25%, with
    STR/INT copies sharing their base's chance and every other unique
    guaranteeing no Sun (action/uniqueSunChances, owner 2026-11-30).
    Appended after admission and the drop cap, so neither can take a
    guaranteed seal. Default OFF.

Any switch at "off" restores the exact native rule for its half; all
four off is byte-native. The zero value of UniqueRules is native, so a
Runtime that never wires the env behaves as the original server.

===========================================================================
*/
package progression

import (
	"os"
	"strings"
)

// EnvUniqueGapExempt exempts unique drops from the level-gap admission.
const EnvUniqueGapExempt = "SRO_UNIQUE_GAP_EXEMPT"

// EnvUniquePopTicket guarantees two Magic Pop tickets per unique kill.
const EnvUniquePopTicket = "SRO_UNIQUE_POP_TICKET"

// EnvUniqueMaxLevelLoot rolls unique equipment at the level cap's degree.
const EnvUniqueMaxLevelLoot = "SRO_UNIQUE_MAX_LEVEL_LOOT"

// EnvUniqueSealDrops guarantees the seal reward of every unique kill.
const EnvUniqueSealDrops = "SRO_UNIQUE_SEAL_DROPS"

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
