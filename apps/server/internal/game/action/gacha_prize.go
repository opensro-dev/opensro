/*
===========================================================================

gacha_prize.go - a Magic Pop prize item and its native property roll

The prize a voucher becomes (prepareGachaRewardItem): on equipment the
native enhancement level, white-stat variance with durability, and blue
magic options, or the v1.696 row's [BIIV] override (item/gacha/spec.go).
Split out of gacha.go on its own responsibility boundary.

===========================================================================
*/

package action

import (
	"fmt"

	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/item/wire"
)

// gachaVarianceFieldMask is one 5-bit white-stat variance field.
const gachaVarianceFieldMask = 0x1f

/*
================
prepareGachaRewardItem

Natively the voucher mutates to the prize item and the server's special
equipment property roll runs with the row's override spec
(research/findings/magic-pop-biiv-server-v1188.md). v1.150 rows
carry none (all 26 rows have param1..4 == 0), so their equipment rolls a
low-biased +1..+5 enhancement level (minimum of two 1..5 draws), 5-bit
white-stat variance + tier-0 durability, and blue magic options (100%
entry for Rarity == 2 Seal of Star, 31/101 for normal gear). Each token of
a v1.696 [BIIV] spec replaces its part without drawing: O the plus level,
V the variance word (durability from its first field), D the durability
with no variance, M the blue options. Non-equipment returns immediately
without drawing from DropRoll.
================
*/
func (rt *Runtime) prepareGachaRewardItem(reward *enterworld.ItemRef, quantity uint64, spec gacha.Spec) (inventory.Item, error) {
	if wire.IsGoldHeap(reward.TypeFlags()) {
		return inventory.Item{}, fmt.Errorf("ground-only item %s cannot enter an inventory", reward.Codename)
	}
	item := inventory.Item{
		RefObjID:  reward.RefObjID,
		Codename:  reward.Codename,
		TypeFlags: reward.TypeFlags(),
		Quantity:  uint16(quantity),
	}
	if reward.TypeIDs[0] != 3 || reward.TypeIDs[1] != 1 {
		return item, nil
	}
	plus, ok := spec.Plus()
	if !ok {
		plus = 5
		for i := 0; i < 2; i++ {
			value, ok := rt.rollUniqueCount(1, 5)
			if !ok {
				return inventory.Item{}, fmt.Errorf("gacha equipment plus roll failed for %s", reward.Codename)
			}
			plus = min(plus, uint8(value))
		}
	}
	variance, durability, err := rt.gachaRewardVariance(reward, spec)
	if err != nil {
		return inventory.Item{}, err
	}
	magic, err := rt.gachaRewardMagic(reward, spec)
	if err != nil {
		return inventory.Item{}, err
	}
	item.Plus = plus
	item.VarianceBits = variance
	item.Durability = durability
	item.MagicOptions = magic
	return item, nil
}

/*
================
gachaRewardVariance

The reference server's per-class branches (weapons and armour): V sets the
variance word and derives durability from its first 5-bit field; D
alone sets the durability, clamped to the row's range, and leaves the
variance zero; otherwise the native roll. A row whose Dur_U is 0 (an
avatar attach, flags 3.1.13.4, has none) keeps 0: DurabilityFromVariance's
floor of one would invent a durability the row does not have.
================
*/
func (rt *Runtime) gachaRewardVariance(reward *enterworld.ItemRef, spec gacha.Spec) (uint64, uint32, error) {
	variance, durability, err := rt.gachaRewardVarianceRoll(reward, spec)
	if err != nil {
		return 0, 0, err
	}
	if reward.MaxDurability == 0 {
		durability = 0
	}
	return variance, durability, nil
}

/*
================
gachaRewardVarianceRoll

The spec overrides and the native roll of gachaRewardVariance, before the
zero-durability row rule.
================
*/
func (rt *Runtime) gachaRewardVarianceRoll(reward *enterworld.ItemRef, spec gacha.Spec) (uint64, uint32, error) {
	if bits, ok := spec.Variance(); ok {
		return bits, combat.DurabilityFromVariance(reward, uint8(bits&gachaVarianceFieldMask)), nil
	}
	if value, ok := spec.Durability(); ok {
		low := int64(combat.DurabilityFromVariance(reward, 0))
		high := int64(combat.DurabilityFromVariance(reward, gachaVarianceFieldMask))
		return 0, uint32(min(max(value, low), high)), nil
	}
	variance, durability, ok := rt.rollDroppedEquipmentVariance(reward)
	if !ok {
		return 0, 0, fmt.Errorf("gacha equipment variance roll failed for %s", reward.Codename)
	}
	return variance, durability, nil
}

/*
================
gachaRewardMagic

With M tokens the reference server skips its 31/101 entry gate and writes
exactly the listed options (flag 2). Without them the native random roll
runs from
the client property table; an imported row that table does not know has
no option pool, so it gets none (INFERENCE: the native pool is the
magicoptionassign join the property table was built from, and no later
prize without M tokens is equipment the port can join).
================
*/
func (rt *Runtime) gachaRewardMagic(reward *enterworld.ItemRef, spec gacha.Spec) ([]uint64, error) {
	if tokens := spec.MagicOptions(); len(tokens) > 0 {
		options := make([]uint64, 0, len(tokens))
		for _, token := range tokens {
			option, err := rt.gachaSpecOption(token)
			if err != nil {
				return nil, fmt.Errorf("gacha spec for %s: %w", reward.Codename, err)
			}
			options = append(options, option)
		}
		return options, nil
	}
	if !loot.HasEquipmentProperties(reward.Codename) {
		return nil, nil
	}
	magic, _, err := loot.EquipmentMagic(reward.Codename, rt.DropRoll)
	if err != nil {
		return nil, fmt.Errorf("gacha equipment magic roll failed for %s: %w", reward.Codename, err)
	}
	return magic, nil
}
