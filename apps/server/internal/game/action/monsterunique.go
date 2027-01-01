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

// uniqueMoonOverSun is how far a unique's Moon chance stands above its own
// Sun when that Sun beats the shared one-in-five Moon, in
// uniqueSunChanceDomain units (owner 2026-12-11: the Moon "should follow
// those too, slightly better odds"; 5 points, so the White Viper's 50% Sun
// comes with a 55% Moon and the Black Viper's 25% with 30%).
const uniqueMoonOverSun uint32 = 500

// uniqueMoonOneIn is the shared Moon draw: one unique kill in five (owner
// 2026-12-01).
const uniqueMoonOneIn uint32 = 5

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
	if UniquePrepassRefuses(ref) {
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

// The item type (TypeID3) of the two accessory families the native
// special equipment constructor refuses: Chinese and European accessories.
const (
	typeAccessoryChinese  = 5
	typeAccessoryEuropean = 12
)

/*
================
UniquePrepassRefuses

Whether the prepass's special equipment constructor refuses this item: an
accessory (prepareUniqueEquipment). The website's catalogue reads it to
publish the prepass odds.
================
*/
func UniquePrepassRefuses(ref *enterworld.ItemRef) bool {
	return ref.TypeIDs[2] == typeAccessoryChinese || ref.TypeIDs[2] == typeAccessoryEuropean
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
TakesUniqueRules

Whether this server's own loot rules for a unique (no level gap, tables at
the level cap) reach a kill: every one that runs the prepass, except the
Cave of Discipline's generals. Eighteen of those stand at a time and come
back within minutes, so they keep the native loot of their own level.
================
*/
func TakesUniqueRules(rarity uint8, codename string) bool {
	return RollsUniqueDrops(rarity) && !monster.IsSiegeDungeonGeneral(codename)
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
// Guaranteed seals (port-only, not native; owner 2026-10-25)
//============================================================================

// uniqueSealAttempts bounds the re-draws of one guaranteed seal: a seal
// bucket's absolute admission or a reference lookup can refuse a pick, but a
// guaranteed reward must not go missing on an ordinary draw.
const uniqueSealAttempts = 32

// uniqueSunChanceDomain is the domain the per-unique Sun chances are counted
// in: 10000 means a guaranteed Sun every kill.
const uniqueSunChanceDomain uint32 = 10000

// uniquePercentUnits converts a SRO_UNIQUE_SEAL_CHANCES percent into
// uniqueSunChanceDomain units.
const uniquePercentUnits = uniqueSunChanceDomain / 100

// uniqueSunChances is the guaranteed Seal of Sun chance of each field unique,
// in uniqueSunChanceDomain units, keyed by the shipped base codename (owner
// 2026-11-30). A build-locked STR/INT copy shares its base's chance; every
// other unique, and an _L2/_L3 or _CLON row, draws no Sun at all. The
// website's catalogue publishes this same table.
var uniqueSunChances = map[string]uint32{
	"MOB_CH_TIGERWOMAN": 100,  // Tiger Girl
	"MOB_EU_KERBEROS":   100,  // Cerberus
	"MOB_AM_IVY":        500,  // Captain Ivy
	"MOB_OA_URUCHI":     500,  // Uruchi
	"MOB_KK_ISYUTARU":   800,  // Isyutaru
	"MOB_TK_BONELORD":   1000, // Lord Yarkan
	"MOB_RM_TAHOMET":    1500, // Demon Shaitan
	"MOB_TQ_WHITESNAKE": 5000, // BeakYung the White Viper
	"MOB_TQ_BLACKSNAKE": 2500, // SoSo the Black Viper
}

/*
================
uniqueSunChance

The guaranteed Seal of Sun chance of this unique, in uniqueSunChanceDomain
units, and whether the unique has one at all. The codename is the reference's
own, so a build-locked copy resolves through its base (monster.
StrIntBaseCodename).
================
*/
func uniqueSunChance(codename string) (uint32, bool) {
	if chance, ok := uniqueSunChances[codename]; ok {
		return chance, true
	}
	base, copied := monster.StrIntBaseCodename(codename)
	if !copied {
		return 0, false
	}
	chance, ok := uniqueSunChances[base]
	return chance, ok
}

/*
================
rollUniqueSun

Whether this unique kill leaves its guaranteed Seal of Sun. The draw happens
only for a unique the table names with a positive chance, or, with
SRO_UNIQUE_HIGH_LEVEL_SUN on, a level 93+ unique it leaves out
(uniqueHighLevelSun); any other unique consumes no roll. false, false is a failed draw; the caller keeps the
drops it already has.
================
*/
func (rt *Runtime) rollUniqueSun(codename string, level uint8) (bool, bool) {
	chance, ok := uniqueSunChance(codename)
	if !ok && rt.UniqueRules.HighLevelSun {
		chance, ok = uniqueHighLevelSun(codename, level)
	}
	if tuned := rt.UniqueRules.SealChances; tuned.Named {
		chance, ok = tuned.Sun*uniquePercentUnits, true
	}
	if !ok || chance == 0 {
		return false, true
	}
	roll, ok := rt.rollCombinedMillion()
	if !ok {
		return false, false
	}
	return roll%uniqueSunChanceDomain < chance, true
}

/*
================
uniqueMoonChance

The Moon chance of a unique whose own Sun beats the shared one kill in
oneIn, in uniqueSunChanceDomain units: its Sun plus uniqueMoonOverSun, at
most every kill. false for every other unique, which keeps the shared draw.
================
*/
func uniqueMoonChance(codename string, oneIn uint32) (uint32, bool) {
	sun, ok := uniqueSunChance(codename)
	if !ok || oneIn <= 1 || sun < uniqueSunChanceDomain/oneIn {
		return 0, false
	}
	return min(sun+uniqueMoonOverSun, uniqueSunChanceDomain), true
}

/*
================
drawUniqueSeal

Whether one unconditional seal tier of uniqueSealRewards leaves this kill.
oneIn 0 or 1 is every kill. While SRO_UNIQUE_SEAL_CHANCES is named the Moon
draws its percent on the combined roll instead of one kill in oneIn; so does
the Moon of a unique whose Sun beats one in oneIn (uniqueMoonChance). false,
false is a failed draw: the caller keeps the drops it already has.
================
*/
func (rt *Runtime) drawUniqueSeal(tier int, oneIn uint32, codename string) (bool, bool) {
	chance, percent := uint32(0), false
	if tuned := rt.UniqueRules.SealChances; tuned.Named && tier == enterworld.SealMoon {
		chance, percent = tuned.Moon*uniquePercentUnits, true
	} else if tier == enterworld.SealMoon {
		chance, percent = uniqueMoonChance(codename, oneIn)
	}
	if percent {
		roll, ok := rt.rollCombinedMillion()
		if !ok {
			return false, false
		}
		return roll%uniqueSunChanceDomain < chance, true
	}
	if oneIn <= 1 {
		return true, true
	}
	draw, err := rt.DropRoll()
	if err != nil {
		return false, false
	}
	return draw%oneIn == 0, true
}

/*
================
uniqueSealRewards

The seal tiers every unique kill rewards unconditionally, in drop order, with
the draw each is guaranteed on: 0 means every kill. Owner decision
2026-12-01 (superseding 2026-10-26): a Star every kill and a Moon one kill in
five. The Sun is not here: it is the unique's own chance (uniqueSunChances),
drawn last so the reward order stays Star, Moon, Sun.
================
*/
// The Moon's oneIn is also the bar uniqueMoonChance measures a unique's Sun
// against.
var uniqueSealRewards = []struct {
	tier  int
	oneIn uint32
}{
	{enterworld.SealStar, 0},
	{enterworld.SealMoon, uniqueMoonOneIn},
}

/*
================
UniqueSunChances

The guaranteed Seal of Sun chance of every unique, in per-10000 units, keyed
by base codename. It is a copy of the table, so a reader cannot change the
rule the server rolls; the website's catalogue publishes it.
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
UniqueMoonChances

The Moon chance of every unique whose Sun beats the shared one-in-five
Moon, per 10000 kills, keyed by base codename; the catalogue publishes it.
================
*/
func UniqueMoonChances() map[string]uint32 {
	chances := make(map[string]uint32)
	for codename := range uniqueSunChances {
		if chance, ok := uniqueMoonChance(codename, uniqueMoonOneIn); ok {
			chances[codename] = chance
		}
	}
	return chances
}

/*
================
prepareUniqueSeals

One unique kill's guaranteed sealed equipment: the highest degree the drop
level offers (loot.SealGroupAt; degree 9 at the native cap, degree 10 at cap
100, degree 11 once the cap-110 catalog fills it), one named seal each. The
Star leaves every kill, the Moon one in five (uniqueSealRewards) and the Sun
at the unique's own chance (uniqueSunChances), so a unique outside the table
leaves no Sun at all. The seal rates and the Sun class widening do not thin
these: they are the reward, not a rare roll.
================
*/
func (rt *Runtime) prepareUniqueSeals(ctx uniqueDropContext) []grounditem.Item {
	if !RollsUniqueDrops(ctx.mob.Rarity()) || rt.DropRoll == nil {
		return nil
	}
	country, ok := rt.resolveMonsterDropCountry(ctx.mob.Ref.Country)
	if !ok {
		return nil
	}
	level := rt.uniqueDropTableLevel(ctx.mob)
	var drops []grounditem.Item
	for _, reward := range uniqueSealRewards {
		won, ok := rt.drawUniqueSeal(reward.tier, reward.oneIn, ctx.mob.Ref.RewardCodename())
		if !ok {
			return drops
		}
		if !won {
			continue
		}
		if item, ok := rt.prepareGuaranteedSeal(level, reward.tier, country, ctx); ok {
			drops = append(drops, item)
		}
	}
	sun, ok := rt.rollUniqueSun(ctx.mob.Ref.RewardCodename(), ctx.mob.Ref.Level)
	if !ok {
		return drops
	}
	if sun {
		if item, ok := rt.prepareGuaranteedSeal(level, enterworld.SealSun, country, ctx); ok {
			drops = append(drops, item)
		}
	}
	return drops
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
