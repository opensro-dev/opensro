/*
===========================================================================

temptation.go - active Confusion and the taunt flower in monster combat

Cast admission owns the base-grade restriction. The native Confusion
callback starts the AI event on any live monster carrying Confusion.

===========================================================================
*/

package monster

import "opensro.online/server/internal/game/abnormal"

const (
	// regularMonsterTypeWord is the full TypeID word (NativeTypeWord, TID4
	// in bits 11-15) of an ordinary MOB, TID4 1. Thieves, hunters and quest
	// monsters (TID4 2..4) carry other words. The reference server's
	// hostility evaluation uses the same word, masked with ~1, to decide
	// which monsters honour a first-attack protection.
	regularMonsterTypeWord = 0x08c6

	// typeWordFlagMask drops bit 0 before the comparison, as the native
	// hostility decision does.
	typeWordFlagMask = 0xfffe

	// rarityGradeMask selects the spawn grade (0 normal, 1 champion,
	// 3 unique, 4 giant, 5 titan, 6 elite); the high nibble is the party
	// monster flag, which Temptation admits.
	rarityGradeMask = 0x0f

	// SummonFlowerTauntKind is the Magic POP Evil Scented Flower's
	// structure kind (port-only, later-native: v1.696 characterdata).
	SummonFlowerTauntKind = "STRUCTURE_SUMMON_FLOWER_01"
)

/*
================
Tempted

The native Confusion callback tests monster identity and alive state; it
does not repeat target admission or restrict the RefObj's TypeID4.
================
*/
func (i Instance) Tempted() bool {
	return i.CurrentHP != 0 && i.Abnormal != nil && i.Abnormal.Slots[abnormal.Confusion].Active
}

/*
================
TauntScenery

The Magic POP taunt flower standing: scenery to players (no victim scan,
no direct attack), but a target the monsters it taunts may chase and
strike, and so the one inert spawn that takes damage. Port-only,
later-native (v1.696): v1.150 has neither the item nor the kind.
================
*/
func (i Instance) TauntScenery() bool {
	return i.InertScenery && i.CurrentHP != 0 && i.Ref.Codename == SummonFlowerTauntKind
}
