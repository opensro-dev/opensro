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
  - SRO_UNIQUE_MAX_LEVEL_LOOT: a unique in the installed catalog's top
    loot band (own level within ten of the highest installed level,
    item/loot.UniqueDropLevel: 90 native, 110 with the cap-110 catalog)
    rolls its equipment tables at that level instead of its own, so a
    top-band unique drops degree-9 gear at the native cap and degree-11
    gear once the cap moves to 110. Its ordinary (non-seal) picks also
    take the level's highest strength tier. Every other unique keeps its
    own level's table, as native. Default OFF.
  - SRO_UNIQUE_SEAL_DROPS: every unique kill rolls its own percent at
    one Seal of Sun of the installed catalog's top degree (degree 9 at
    the 90 cap), never the unique's own degree and with no Star or Moon
    beside it: 1% for Tiger Girl and Cerberus up to 15% for Demon
    Shaitan, the unnamed on the same ladder by level, and the Roc two
    at 100% (one for the killing party, one free for all) (rates:
    owner 2026-12-01). Appended after admission and the drop cap, so
    neither can take the rolled seal. Default OFF.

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

// EnvUniqueMaxLevelLoot rolls unique equipment at the shard's highest level.
const EnvUniqueMaxLevelLoot = "SRO_UNIQUE_MAX_LEVEL_LOOT"

// EnvUniqueSealDrops rolls the Sun reward of every unique kill.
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
	// MaxLevelLoot rolls a top-band unique's equipment tables at the
	// shard's highest installed level instead of the unique's own level
	// (action/uniqueDropTableLevel). Off is the native table.
	MaxLevelLoot bool
	// SealDrops rolls one top-degree Seal of Sun per unique kill on
	// the unique's own percent (action/prepareUniqueSeals). Off is
	// native.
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
