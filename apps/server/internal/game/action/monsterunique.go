/*
===========================================================================

monsterunique.go - the native unique-monster reward prepass

The reference server runs this producer before assigned and ordinary rewards.
Each generated instance goes through the common property and ground-item door.

===========================================================================
*/
package action

import (
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
uniqueDropContext
================
*/
type uniqueDropContext struct {
	mob   monster.Instance
	at    simulation.Spawn
	owner string
	now   time.Time
}

/*
================
rollUniqueCount
================
*/
func (rt *Runtime) rollUniqueCount(minimum, maximum int) (int, bool) {
	if rt.DropRoll == nil {
		return 0, false
	}
	n, err := rt.DropRoll()
	if err != nil || n > 32767 {
		return 0, false
	}
	return minimum + int(n%uint32(maximum-minimum+1)), true
}

/*
================
prepareUniqueEquipment

The native special equipment constructor refuses accessories. The first unique equipment batch retries those
choices; other constructor failures consume the attempt.
================
*/
func (rt *Runtime) prepareUniqueEquipment(ctx uniqueDropContext, nonRepair bool) (grounditem.Item, bool, bool) {
	country, ok := rt.resolveMonsterDropCountry(ctx.mob.Ref.Country)
	if !ok {
		return grounditem.Item{}, false, false
	}
	level := rt.uniqueDropTableLevel(ctx.mob)
	group, ok := loot.SpecialEquipmentGroup(level)
	if !ok {
		return grounditem.Item{}, false, false
	}
	chosen, ok := loot.SelectEquipment(country, group, false, level, rt.DropRoll)
	if !ok {
		return grounditem.Item{}, false, false
	}
	items := rt.deps.ItemReferences()
	if items == nil {
		return grounditem.Item{}, false, false
	}
	ref, ok := items.ItemRefByCodename(chosen.Codename)
	if !ok || ref == nil {
		return grounditem.Item{}, false, false
	}
	if ref.TypeIDs[2] == 5 || ref.TypeIDs[2] == 12 {
		return grounditem.Item{}, false, true
	}
	plus := uint8(5)
	for i := 0; i < 2; i++ {
		value, ok := rt.rollUniqueCount(1, 5)
		if !ok {
			return grounditem.Item{}, false, false
		}
		plus = min(plus, uint8(value))
	}
	item, ok := rt.prepareSelectedDrop(loot.DropItem{
		Codename: chosen.Codename, Count: 1, Plus: plus, Special: true, NonRepair: nonRepair, FromUnique: true,
	}, ctx.at, ctx.owner, ctx.now)
	return item, ok, false
}

// The four count stages of a unique's prepass, in roll order: non-repair
// equipment, ordinary special equipment, Elixir recipes, return scrolls.
const (
	uniqueStageEquipment = iota
	uniqueStageRepairable
	uniqueStageRecipes
	uniqueStageScrolls
	uniqueStages
)

/*
================
UniqueCount

One stage's count range. Native always draws the stage's default range
first; Redraw replaces that draw with a second one over Min..Max, and a
rule that differs from the default without Redraw is the fixed count Min.
================
*/
type UniqueCount struct {
	Min, Max int
	Redraw   bool
}

// uniqueCountDefaults are the stages' first draws.
var uniqueCountDefaults = [uniqueStages]UniqueCount{{5, 8, false}, {0, 2, false}, {0, 2, false}, {10, 20, false}}

/*
================
RollsUniqueDrops

Whether a kill of this spawn grade runs the unique prepass: grades 3 and 8
(the low nibble; a party nibble does not change it).
================
*/
func RollsUniqueDrops(rarity uint8) bool {
	return monster.RarityIsUnique(rarity)
}

/*
================
UniqueDropCounts

The count rule of each prepass stage for a monster: a grade-8 monster, the
Roc, the Bone Lord and the White Snake override the defaults. rarity is
the full spawn byte, as the native compares it. The website's catalogue
reads the ranges.
================
*/
func UniqueDropCounts(rarity uint8, code string) [uniqueStages]UniqueCount {
	counts := uniqueCountDefaults
	if rarity == 8 {
		counts[uniqueStageEquipment] = UniqueCount{1, 2, true}
	} else if code == "MOB_RM_ROC" {
		counts[uniqueStageEquipment] = UniqueCount{50, 80, true}
	}
	switch code {
	case "MOB_TK_BONELORD":
		counts[uniqueStageRepairable] = UniqueCount{0, 1, true}
	case "MOB_TQ_WHITESNAKE":
		counts[uniqueStageRepairable] = UniqueCount{1, 3, true}
		counts[uniqueStageRecipes] = UniqueCount{1, 3, true}
	case "MOB_RM_ROC":
		counts[uniqueStageRepairable] = UniqueCount{10, 20, true}
		counts[uniqueStageRecipes] = UniqueCount{50, 100, true}
	default:
		if rarity == 8 {
			counts[uniqueStageRepairable] = UniqueCount{0, 0, false}
			counts[uniqueStageRecipes] = UniqueCount{1, 2, true}
		}
	}
	if rarity == 8 {
		counts[uniqueStageScrolls] = UniqueCount{0, 0, false}
	} else if code == "MOB_RM_ROC" {
		counts[uniqueStageScrolls] = UniqueCount{100, 150, true}
	}
	return counts
}

/*
================
rollUniqueStage

The stage's default draw, then its override: a second draw or a fixed
count.
================
*/
func (rt *Runtime) rollUniqueStage(stage int, counts [uniqueStages]UniqueCount) (int, bool) {
	first := uniqueCountDefaults[stage]
	count, ok := rt.rollUniqueCount(first.Min, first.Max)
	if !ok {
		return 0, false
	}
	rule := counts[stage]
	if rule.Redraw {
		return rt.rollUniqueCount(rule.Min, rule.Max)
	}
	if rule != first {
		return rule.Min, true
	}
	return count, true
}

/*
================
pharaohGearRate

Port-only, not native. A Pharaoh Tomb elite (grade 6) or unique (grade 8)
rolls its equipment this many times as often: the owner found the tomb
bosses' gear too rare to test. The rate rides the monster's reference
(SRO_PHARAOH_TOMB_GEAR_RATE, read when the tomb loads). Every other monster,
and a tomb member of any other grade, keeps the native rule (1).
================
*/
func (rt *Runtime) pharaohGearRate(mob monster.Instance) int {
	return PharaohGearRate(mob.Rarity(), int(mob.Ref.PharaohGearRate))
}

/*
================
PharaohGearRate

The pharaohGearRate rule without the runtime: the stamped rate counts
only for grades 6 and 8, and only above the native 1. The catalogue
publishes this verdict per spawn variant, so the published gear rate
and the rolled one cannot drift apart.

The catalogue passes the raw grade byte, whose high nibble is the party
flag (0x10); Instance.Rarity drops it, so the rule reads the low nibble
for both callers.
================
*/
func PharaohGearRate(grade uint8, stamped int) int {
	if stamped <= 1 {
		return 1
	}
	switch grade & 0x0f {
	case 6, 8:
		return stamped
	}
	return 1
}

/*
================
prepareUniqueDrops

The native prepass may exceed the ordinary capacity, notably for Roc. That
capacity stops later assigned/ordinary additions; it does not truncate this list.
================
*/
func (rt *Runtime) prepareUniqueDrops(ctx uniqueDropContext) []grounditem.Item {
	rarity := ctx.mob.Rarity()
	if !RollsUniqueDrops(rarity) {
		return nil
	}
	// A build-locked copy rolls its base's counts (SRO_STR_INT_UNIQUES): the
	// codename-keyed overrides belong to the shipped species.
	counts := UniqueDropCounts(rarity, ctx.mob.Ref.BaseCodename())
	count, ok := rt.rollUniqueStage(uniqueStageEquipment, counts)
	if !ok {
		return nil
	}
	count *= rt.pharaohGearRate(ctx.mob)
	var drops []grounditem.Item
	for i := 0; i < count; i++ {
		item, accepted, accessory := rt.prepareUniqueEquipment(ctx, true)
		if accessory {
			i--
			continue
		}
		if accepted {
			drops = append(drops, item)
		}
	}
	count, ok = rt.rollUniqueStage(uniqueStageRepairable, counts)
	if !ok {
		return nil
	}
	for i := 0; i < count; i++ {
		if item, accepted, _ := rt.prepareUniqueEquipment(ctx, false); accepted {
			drops = append(drops, item)
		}
	}
	count, ok = rt.rollUniqueStage(uniqueStageRecipes, counts)
	if !ok {
		return nil
	}
	for i := 0; i < count; i++ {
		choice, ok := rt.rollUniqueCount(0, 3)
		if !ok {
			return nil
		}
		kind := [...]string{"WEAPON", "SHIELD", "ARMOR", "ACCESSARY"}[choice]
		chosen := loot.DropItem{Codename: "ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_" + kind + "_B", Count: 1}
		if item, accepted := rt.prepareSelectedDrop(chosen, ctx.at, ctx.owner, ctx.now); accepted {
			drops = append(drops, item)
		}
	}
	count, ok = rt.rollUniqueStage(uniqueStageScrolls, counts)
	if !ok {
		return nil
	}
	for i := 0; i < count; i++ {
		chosen := loot.DropItem{Codename: "ITEM_ETC_SCROLL_RETURN_02", Count: 1}
		if item, accepted := rt.prepareSelectedDrop(chosen, ctx.at, ctx.owner, ctx.now); accepted {
			drops = append(drops, item)
		}
	}
	return drops
}

//============================================================================
// Unique Sun reward (port-only, not native; owner 2026-10-25)
//============================================================================

// uniqueSealAttempts bounds the re-draws of one rolled seal: a seal
// bucket's absolute admission or a reference lookup can refuse a pick, but a
// rolled reward must not go missing on an ordinary draw.
const uniqueSealAttempts = 32

/*
================
uniqueSealDrop

One unique kill's sealed drop and its ground ownership: public lands
unowned, free for all from the first second; the caller stamps every
other drop with the killer's JID, which the party pickup rule opens to
the killer's party for the owner lifetime.
================
*/
type uniqueSealDrop struct {
	item   grounditem.Item
	public bool
}

// uniqueSunChanceDomain is the domain the per-unique Sun chances are counted
// in: 10000 means a Sun every kill.
const uniqueSunChanceDomain uint32 = 10000

// uniqueSunChances is the Seal of Sun chance of each unique the owner
// named, in uniqueSunChanceDomain units, keyed by the shipped base
// codename (owner 2026-12-01): a build-locked copy rolls its base's
// line. A unique the list does not name rolls the level ladder
// (uniqueSunChance), so the table owes no line per unique. Medusa's 50%
// line is owed: no Medusa monster is in the shipped catalog, so there is
// no codename to key it on yet. The website's catalogue publishes this
// same table.
var uniqueSunChances = map[string]uint32{
	"MOB_CH_TIGERWOMAN": 100,  // Tiger Girl
	"MOB_EU_KERBEROS":   100,  // Cerberus
	"MOB_AM_IVY":        500,  // Captain Ivy
	"MOB_OA_URUCHI":     500,  // Uruchi
	"MOB_KK_ISYUTARU":   800,  // Isyutaru
	"MOB_TK_BONELORD":   1000, // Lord Yarkan
	"MOB_RM_TAHOMET":    1500, // Demon Shaitan
}

// uniqueRocCodename never rolls the chance below: the Roc leaves two
// Suns a kill, the first for the killing party, the second free for all.
const uniqueRocCodename = "MOB_RM_ROC"

/*
================
uniqueSunChance

One unique kill's Seal of Sun chance in uniqueSunChanceDomain units.
The owner's lines key on the base codename (2026-12-01), so a
build-locked copy rolls its base's line. A unique he did not name takes
the level ladder his list implies: the named rungs already sit on it
(levels 20 and 24 at 1%, 30 and 40 at 5%, 60 at 8%, 80 at 10%, 90 at
15%), so an unnamed unique interpolates its own rung instead of owing
the table a line.
================
*/
func uniqueSunChance(ref monster.MonsterRef) uint32 {
	if chance, named := uniqueSunChances[ref.BaseCodename()]; named {
		return chance
	}
	switch level := ref.Level; {
	case level >= 90:
		return 1500
	case level >= 70:
		return 1000
	case level >= 50:
		return 800
	case level >= 30:
		return 500
	default:
		return 100
	}
}

/*
================
rollUniqueSun

Whether this unique kill leaves its Seal of Sun, on the unique's own
chance (uniqueSunChance). Every unique carries a chance under the
ladder, so every kill draws. false, false is a failed draw; the caller
keeps the drops it already has.
================
*/
func (rt *Runtime) rollUniqueSun(ref monster.MonsterRef) (bool, bool) {
	roll, ok := rt.rollCombinedMillion()
	if !ok {
		return false, false
	}
	return roll%uniqueSunChanceDomain < uniqueSunChance(ref), true
}

/*
================
UniqueSunChances

The Seal of Sun chance of every owner-named unique, in per-10000
units, keyed by base codename. It is a copy of the table, so a reader
cannot change the rule the server rolls; the website's catalogue
publishes it. A unique absent from the map rolls the level ladder
instead (uniqueSunChance).
================
*/
func UniqueSunChances() map[string]uint32 {
	chances := make(map[string]uint32, len(uniqueSunChances))
	for codename, chance := range uniqueSunChances {
		chances[codename] = chance
	}
	return chances
}

/*
================
prepareUniqueSeals

One unique kill's sealed reward: a Seal of Sun of the level cap's
degree (capDropLevel; degree 9 at the 90 cap, degree 10 at cap 100 once
the catalog fills it), never the unique's own degree, and no Star or
Moon beside it - those come from Magic Pop, the field and the survival
arena only. The kill leaves it on its unique's chance
(uniqueSunChance); the Roc leaves two, the first reserved for the
killing party, the second free for all. The seal rates and the Sun
class widening do not thin these: they are the reward, not a rare roll.
================
*/
func (rt *Runtime) prepareUniqueSeals(ctx uniqueDropContext) []uniqueSealDrop {
	if !RollsUniqueDrops(ctx.mob.Rarity()) || rt.DropRoll == nil {
		return nil
	}
	country, ok := rt.resolveMonsterDropCountry(ctx.mob.Ref.Country)
	if !ok {
		return nil
	}
	level := rt.capDropLevel()
	if ctx.mob.Ref.BaseCodename() == uniqueRocCodename {
		var drops []uniqueSealDrop
		if item, ok := rt.prepareGuaranteedSeal(level, enterworld.SealSun, country, ctx); ok {
			drops = append(drops, uniqueSealDrop{item: item})
		}
		if item, ok := rt.prepareGuaranteedSeal(level, enterworld.SealSun, country, ctx); ok {
			drops = append(drops, uniqueSealDrop{item: item, public: true})
		}
		return drops
	}
	sun, ok := rt.rollUniqueSun(ctx.mob.Ref)
	if !ok || !sun {
		return nil
	}
	item, ok := rt.prepareGuaranteedSeal(level, enterworld.SealSun, country, ctx)
	if !ok {
		return nil
	}
	return []uniqueSealDrop{{item: item}}
}

/*
================
prepareGuaranteedSeal

One guaranteed seal tier at the drop level: the degree's seal bucket for the
tier and its sealed pick.
================
*/
func (rt *Runtime) prepareGuaranteedSeal(level uint8, tier int, country uint8, ctx uniqueDropContext) (grounditem.Item, bool) {
	group, ok := loot.SealGroupAt(level, tier)
	if !ok {
		return grounditem.Item{}, false
	}
	return rt.prepareSealEquipment(country, group, level, ctx)
}

/*
================
prepareSealEquipment

One guaranteed seal pick: the sealed class of the named tier, its native
equipment plus roll, and the common door (variance, blues, ground item).
Rare equipment always enters the magic-option constructor, so a
seal carries options; the retry covers absolute admission, an unavailable
reference and a mixed bucket's item of another seal tier. The native Moon
bucket includes Star body armour: only this port-only reward rejects it;
ordinary native equipment selection keeps the original mixed assignment.
================
*/
func (rt *Runtime) prepareSealEquipment(country uint8, group int, level uint8, ctx uniqueDropContext) (grounditem.Item, bool) {
	items := rt.deps.ItemReferences()
	if items == nil {
		return grounditem.Item{}, false
	}
	for attempt := 0; attempt < uniqueSealAttempts; attempt++ {
		chosen, ok := loot.SelectEquipment(country, group, true, level, rt.DropRoll)
		if !ok {
			continue
		}
		ref, found := items.ItemRefByCodename(chosen.Codename)
		seal, sealed := enterworld.EquipmentSeal(ref)
		if !found || !sealed || seal != group%enterworld.SealTiers {
			continue
		}
		plus, ok := rt.rollDroppedEquipmentPlus()
		if !ok {
			return grounditem.Item{}, false
		}
		item, ok := rt.prepareSelectedDrop(loot.DropItem{
			Codename: chosen.Codename, Count: 1, Plus: plus, FromUnique: true,
		}, ctx.at, ctx.owner, ctx.now)
		if ok {
			return item, true
		}
	}
	return grounditem.Item{}, false
}
