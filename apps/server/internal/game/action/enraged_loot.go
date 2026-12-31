/*
===========================================================================

enraged_loot.go - the Enraged seals table and the lower ranks' own loot

Port-only, custom (SRO_SERVER_MISSIONS, the Enraged ranked rewards;
owner, Phase 4 review, 2026-12-22). Two departures from the native loot
planner (monsterloot.go), both chosen by a lootPlanMode:

  - enragedSeals: the event's seals table pays every rank's Moon and Sun
    (prepareEnragedSeals), so the classic plan drops every native Moon
    and Sun (the guaranteed unique seals' and the ordinary rare rolls')
    and the seal pity neither counts, forces nor resets. The Star and
    the rest of the native plan stay.
  - ordinaryOnly: a lower rank's own draw of the ordinary loot (the
    unique's prepass, its assigned rows and its passes, filtered to the
    ordinary families by item type, enragedOrdinary), without gold and
    without any hook that pays once per kill: no POP card, seal, pity,
    pet gear, Fellow loot, event box, tomb key or earn row.

The table's seals are made by the native guaranteed-seal door
(prepareGuaranteedSeal: the sealed class, race, plus and options), at
the level cap's degree (90: D9, 100: D10, 110: D11), and appended after
admission and the drop cap so neither can take them; a draw the item
references cannot fill is retried, then logged.

===========================================================================
*/
package action

import (
	"strings"
	"time"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// Item type words (itemdata TypeID1..4) of the ordinary families.
const (
	itemTypeItem      = 3  // TypeID1: an item
	itemTypeEquipment = 1  // TypeID2: equipment
	itemTypeEtc       = 3  // TypeID2: expendables
	etcPotion         = 1  // TypeID3: HP, MP and all potions (TypeID4 1..3)
	etcPotionLast     = 3  // the last potion TypeID4 (all-potions)
	etcCure           = 2  // TypeID3: cures
	etcScroll         = 3  // TypeID3: scrolls; TypeID4 etcReturnScroll only
	etcReturnScroll   = 1  // TypeID4: return scrolls (the rest: pets, guild, quest)
	etcAmmo           = 4  // TypeID3: arrows and bolts
	etcElixir         = 10 // TypeID3: elixirs (TypeID4 1) and lucky powders (2)
	etcElixirLast     = 2  // the last elixir TypeID4
	etcAlchemy        = 11 // TypeID3: alchemy materials
	alchemyLast       = 5  // TypeID4 1..5: magic and attribute stones, tablets, materials, elements
	alchemyAthanasia  = 7  // TypeID4: the Athanasia magic stones
)

// Codename prefixes no ordinary family holds: the mall's goods and the
// Nasrun rewards (Sabakun's jewel), each paid by its own rule.
var enragedNotOrdinary = []string{"ITEM_MALL_", "ITEM_ETC_NASRUN_"}

// enragedSealRetries bounds the redraws of one table seal: each draw
// already retries uniqueSealAttempts picks, so a miss here means the
// references hold no item of that tier and race at the degree.
const enragedSealRetries = 4

// partsPerMillion is the keep chances' domain (rollCombinedMillion).
const partsPerMillion = 1_000_000

/*
================
lootPlanMode

How planKillLoot departs from the native plan; the zero value is native.
================
*/
type lootPlanMode struct {
	// enragedSeals: the Enraged seals table pays Moon and Sun; the native
	// Moon and Sun and the seal pity stand aside.
	enragedSeals bool
	// ordinaryOnly: a lower rank's own draw, the ordinary families only.
	ordinaryOnly bool
}

/*
================
Runtime.enragedSealLevel

The drop level of the table's seals: the level cap's degree whatever
SRO_UNIQUE_MAX_LEVEL_LOOT says, clamped like every drop while the items
above degree 9 are off.
================
*/
func (rt *Runtime) enragedSealLevel() uint8 {
	return UniqueTableLevel(UniqueLootLevel{LevelCap: rt.LevelCap, AboveDegree9Off: rt.AboveDegree9Drops.Off(),
		Resolve: rt.UniqueCapDropLevel})
}

/*
================
Runtime.prepareEnragedSeals

One rank's table seals, owned by its representative at the death.
================
*/
func (rt *Runtime) prepareEnragedSeals(rep *enterworld.Character, mob monster.Instance, at simulation.Spawn, now time.Time, count EnragedSealCount) []grounditem.Item {
	country, ok := rt.resolveMonsterDropCountry(mob.Ref.Country)
	if !ok || rep == nil {
		return nil
	}
	ctx := uniqueDropContext{mob: mob, at: at, owner: rep.Name, now: now}
	level, owner := rt.enragedSealLevel(), enterworld.ObjectIDForCharacter(rep)
	var drops []grounditem.Item
	for _, tier := range []struct{ tier, n int }{{enterworld.SealSun, count.Sun}, {enterworld.SealMoon, count.Moon}} {
		for range tier.n {
			item, made := rt.prepareEnragedSeal(level, tier.tier, country, ctx)
			if !made {
				continue
			}
			item.OwnerJID = owner
			drops = append(drops, rt.scatterMonsterDrop(item, at, mob.Rarity()))
		}
	}
	return drops
}

/*
================
Runtime.prepareEnragedSeal

One guaranteed table seal; logged when the references cannot make it.
================
*/
func (rt *Runtime) prepareEnragedSeal(level uint8, tier int, country uint8, ctx uniqueDropContext) (grounditem.Item, bool) {
	for range enragedSealRetries {
		if item, ok := rt.prepareGuaranteedSeal(level, tier, country, ctx); ok {
			return item, true
		}
	}
	log.Errorf("enraged seals: no tier %d seal at level %d for country %d (%s)", tier, level, country, ctx.mob.Ref.Codename)
	return grounditem.Item{}, false
}

/*
================
Runtime.sealTierOf

The seal tier of a sealed equipment drop.
================
*/
func (rt *Runtime) sealTierOf(item grounditem.Item) (int, bool) {
	ref := rt.itemRefOf(item)
	if ref == nil {
		return 0, false
	}
	return enterworld.EquipmentSeal(ref)
}

/*
================
Runtime.itemRefOf
================
*/
func (rt *Runtime) itemRefOf(item grounditem.Item) *enterworld.ItemRef {
	items := rt.deps.ItemReferences()
	if items == nil {
		return nil
	}
	ref, found := items.ItemRefByCodename(item.Codename)
	if !found {
		return nil
	}
	return ref
}

/*
================
Runtime.withoutMoonAndSun

The drops less every Moon and Sun seal (the table pays those).
================
*/
func (rt *Runtime) withoutMoonAndSun(drops []grounditem.Item) []grounditem.Item {
	kept := drops[:0]
	for _, d := range drops {
		if tier, sealed := rt.sealTierOf(d); sealed && tier != enterworld.SealStar {
			continue
		}
		kept = append(kept, d)
	}
	return kept
}

/*
================
Runtime.enragedOrdinary

Whether a drop belongs to the ordinary families a lower rank draws:
equipment without a seal, potions, cures, return scrolls, ammunition,
elixirs and alchemy materials. Gold, POP cards, seals, quest, trade,
mall and Nasrun items stay rank 1's.
================
*/
func (rt *Runtime) enragedOrdinary(item grounditem.Item) bool {
	ref := rt.itemRefOf(item)
	if ref == nil || item.IsGold() || item.UniqueGacha || ref.TypeIDs[0] != itemTypeItem {
		return false
	}
	for _, prefix := range enragedNotOrdinary {
		if strings.HasPrefix(item.Codename, prefix) {
			return false
		}
	}
	if ref.TypeIDs[1] == itemTypeEquipment {
		_, sealed := enterworld.EquipmentSeal(ref)
		return !sealed
	}
	return ref.TypeIDs[1] == itemTypeEtc && ordinaryEtc(ref.TypeIDs[2], ref.TypeIDs[3])
}

/*
================
ordinaryEtc

The expendable kinds (TypeID3, TypeID4) of the ordinary families.
================
*/
func ordinaryEtc(kind, sub int64) bool {
	switch kind {
	case etcPotion:
		return sub >= 1 && sub <= etcPotionLast
	case etcCure, etcAmmo:
		return true
	case etcScroll:
		return sub == etcReturnScroll
	case etcElixir:
		return sub >= 1 && sub <= etcElixirLast
	case etcAlchemy:
		return (sub >= 1 && sub <= alchemyLast) || sub == alchemyAthanasia
	}
	return false
}

/*
================
Runtime.keepEnragedOrdinary

Each drop kept on its own draw at keepPPM parts per million; a failed
draw keeps nothing more.
================
*/
func (rt *Runtime) keepEnragedOrdinary(drops []grounditem.Item, keepPPM uint32) []grounditem.Item {
	if keepPPM >= partsPerMillion {
		return drops
	}
	var kept []grounditem.Item
	for _, d := range drops {
		roll, ok := rt.rollCombinedMillion()
		if !ok {
			break
		}
		if roll < keepPPM {
			kept = append(kept, d)
		}
	}
	return kept
}

/*
================
Runtime.ordinaryEnragedDraw

The ordinary families of an admitted lower-rank draw.
================
*/
func (rt *Runtime) ordinaryEnragedDraw(admitted []grounditem.Item) []grounditem.Item {
	var kept []grounditem.Item
	for _, d := range admitted {
		if rt.enragedOrdinary(d) {
			kept = append(kept, d)
		}
	}
	return kept
}
