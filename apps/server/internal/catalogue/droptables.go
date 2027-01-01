/*
===========================================================================

droptables.go - C4 droptables.json: the level tables monsters share

A kill's ordinary drops come from tables keyed by the monster's level (and
for equipment its country), so they live here once instead of on every
monster row. Each entry is one attempt's chance per item; the chances of
a table sum to the attempt's success.

Per kill (planMonsterKillLoot), for a variant with passes P and attempts A:
each pass rolls rare once (rareChance), then up to A equipment attempts on
the normal or rare table, then one draw per consumable category, each up
to A attempts. An item with attempt chance c in a table whose attempt
success is s drops in one pass with chance c * (1 - (1 - s)^A) / s, and in
a kill with 1 - (1 - that)^P. All of it is before the kill's capacity and
the killer's level-gap admission.

===========================================================================
*/
package catalogue

import (
	"fmt"
	"sort"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
)

// earnDropBps is one whole chance in action.EarnDropRow's basis points.
const earnDropBps = 10_000

/*
================
DropChance
================
*/
type DropChance struct {
	ItemID uint32 `json:"itemId"`
	// Count is the stack the item drops as, when it is more than one.
	Count  uint16  `json:"count,omitempty"`
	Chance float64 `json:"chance"`
}

/*
================
EquipmentTable
================
*/
type EquipmentTable struct {
	Normal []DropChance `json:"normal"`
	Rare   []DropChance `json:"rare"`
}

/*
================
FamilyShare
================
*/
type FamilyShare struct {
	Family int     `json:"family"`
	Share  float64 `json:"share"`
}

/*
================
BetaRates

The closed beta's port-only multipliers, when the build ran with them on
(progression.BetaGrowthFromEnv). They are not native: the native chances
above stay as they are, and the website shows these beside them.
================
*/
type BetaRates struct {
	// DropRate multiplies the passes and the capacity.
	DropRate int `json:"dropRate"`
	// DropCap keeps at most this many ordinary items of a kill (0: no cap).
	DropCap int `json:"dropCap"`
	// GoldRate multiplies each gold heap.
	GoldRate int `json:"goldRate"`
	// SkillExpRate multiplies skill EXP on top of the beta growth pace
	// (progression.GrowthRates.SkillExpRate, SRO_BETA_SKILL_EXP_RATE).
	SkillExpRate   int64 `json:"skillExpRate" doc:"Port-only beta balance: skill EXP is multiplied by this on top of the beta growth, which follows the configured level bands. Without the beta object the original rates apply (x1)."`
	HuntSkillFloor int64 `json:"huntSkillFloor,omitempty" doc:"Minimum total hunting Skill EXP multiplier from level 90. Absent when disabled."`
	// RareChance replaces the native rareChance.
	RareChance float64 `json:"rareChance"`
	// Seals multiply each rare seal's chance on top of rareChance
	// (progression.SealRates); absent, every seal runs at rareChance.
	// Rare replaces a table's native rare attempt where the beta seal band
	// changes it (levels 81-89 also roll degree-9 Star and levels 86-94 also
	// roll degree-9 Moon).
	Rare  map[string][]DropChance `json:"rare,omitempty" doc:"Port-only beta balance: monster table to its rare attempt where the beta seal band changes it (levels 81-89 roll degree-9 Star at level 80's share and levels 86-94 roll degree-9 Moon at level 85's share); a table not named keeps its rare list."`
	Seals [][]int                 `json:"seals,omitempty" doc:"Port-only beta balance: nine rows (degree 1 first) of three multipliers (Seal of Star, Moon, Sun). A rare item's chance is its rareChance share times its degree and seal's multiplier; the seal is (ItemClass - 1) % 3 and the degree (ItemClass + 2) / 3."`
	// Mix gives the named families their own rate in place of dropRate
	// (progression.DropMix); absent, every family runs at dropRate.
	Mix map[string]int `json:"mix,omitempty" doc:"Family name (equipment, assigned, potion, cure, scroll, elixir, ammo, stone, tablet) to that family's rate; a family not named runs at dropRate."`
	// ElixirDropsOff removes every elixir from every drop
	// (progression.ElixirDrops).
	ElixirDropsOff bool `json:"elixirDropsOff,omitempty" doc:"Port-only beta balance: no monster drops an elixir (type 3/3/10/1); a Jangan shop sells them (the grocer while SRO_JANGAN_ALCHEMY_SHOP is in force, else the blacksmith). Their chances in these tables then drop nothing."`
	// ShopOnlyDegree9 removes degree-9 alchemy goods from every drop
	// (progression.ShopOnlyDegree9).
	// MaterialDropsOff removes every alchemy material from every drop
	// (progression.MaterialDrops).
	MaterialDropsOff bool `json:"materialDropsOff,omitempty" doc:"Port-only beta balance: no monster drops an alchemy material (type 3/3/11/4, monster parts). Their chances in these tables then drop nothing. Only present when the removal is switched on; a community vote (2026-10-24) brought the parts back, so the deployed default drops them."`
	ShopOnlyDegree9  bool `json:"shopOnlyDegree9,omitempty" doc:"Port-only beta balance: degree-9 Lucky Powder (type 3/3/10/2), stat magic stones (3/3/11/1), attribute stones (3/3/11/2) and Luck, Steady, Astral, Athanasia and Repair stones (3/3/11/7), degree being the item's ItemClass, no longer drop; every town's grocer sells the Lucky Powder and Jangan's smith and grocer sell the stones (SRO_SHOP_EXTRA_GOODS). Their chances in these tables then drop nothing."`
	ShopOnlyDegree10 bool `json:"shopOnlyDegree10,omitempty" doc:"Port-only beta balance: with shopOnlyDegree9 on and the shop selling degree 10 (SRO_ABOVE_DEGREE9_GOODS_OFF off), degree-10 Lucky Powder, stat magic stones, attribute stones and Luck, Steady, Astral and Athanasia stones no longer drop either; Jangan's alchemy shop sells them. Their chances in these tables then drop nothing."`
	// SunDropRate is the degree-9 Sun class rate (progression.SunRate);
	// while it runs, Rare's named tables carry the widened Sun class.
	SunDropRate int `json:"sunDropRate,omitempty" doc:"Port-only beta balance: the degree-9 Seal of Sun class of the rare table is 30 times this rate as wide on levels 76-90, so each Sun item's chance is that multiple of its native one; every other class is unchanged. Rare's named tables already carry the widened chances."`
	// SunCurveFix is the degree-8 Sun floor (progression.SunCurveFix);
	// while it runs, Rare's named tables carry the widened class.
	SunCurveFix bool `json:"sunCurveFix,omitempty" doc:"Port-only beta balance: the degree-8 Seal of Sun class of the rare table is widened to the degree-9 class's effective width, so a field Sun expects the same kills at either degree; every other class is unchanged. Rare's named tables already carry the widened chances."`
}

/*
================
UniqueRules

The port-only rules a unique kill runs after admission and the drop cap
(progression.UniqueRulesFromEnv, the same source the GameWorld wires),
so the export cannot drift from the server (#2537). The object stands on
its own, outside the beta rates: the GameWorld runs the rules whether or
not beta growth runs. A rule that is off stays absent; without the
object the native rules apply.
================
*/
type UniqueRules struct {
	GapExempt     bool   `json:"gapExempt,omitempty" doc:"Port-only: a unique's drops ignore the killer's level gap (SRO_UNIQUE_GAP_EXEMPT); without it the native gap admission decides."`
	PopTicket     bool   `json:"popTicket,omitempty" doc:"Port-only: every unique kill adds its guaranteed Magic Pop cards (monsters.json unique.popTickets: two, a dungeon boss one) after admission and the per-kill drop cap, so neither can take them (SRO_UNIQUE_POP_TICKET); the cards are guaranteed, not a chance."`
	PopTicketItem uint32 `json:"popTicketItem,omitempty" doc:"The item id of the guaranteed Magic Pop card (popTicketItem); present only while popTicket runs."`
	MaxLevelLoot  bool   `json:"maxLevelLoot,omitempty" doc:"Port-only: every unique's equipment tables roll at the level cap's degree (9 at cap 90, 10 at cap 100, 11 at cap 110) instead of the unique's own level, and its ordinary pieces take the top strength tier (SRO_UNIQUE_MAX_LEVEL_LOOT)."`
	SealDrops     bool   `json:"sealDrops,omitempty" doc:"Port-only: every unique kill guarantees one Seal of Star and a one-in-five Seal of Moon; the Seal of Sun follows the unique's own chance in sunChances (SRO_UNIQUE_SEAL_DROPS)."`
	// SunChances maps a base unique codename to its guaranteed Seal of Sun
	// chance per 10000 kills. A build-locked STR/INT copy shares its
	// base's chance; a unique absent from the map leaves no Sun.
	SunChances map[string]uint32 `json:"sunChances,omitempty" doc:"Port-only: the guaranteed Seal of Sun chance of each unique, per 10000 kills, keyed by base codename (STR/INT copies share their base's chance); a unique absent from the map guarantees no Sun. Present only while sealDrops runs and sealPercents is absent."`
	// MoonChances is the Moon of a unique whose Sun beats the one in five.
	MoonChances map[string]uint32 `json:"moonChances,omitempty" doc:"Port-only: the Seal of Moon chance per 10000 kills of each unique whose own Sun beats the shared one-in-five Moon (its Sun plus 5 points), keyed by base codename; every other unique keeps the one in five. Present only beside sunChances."`
	// HighLevelSun is the level 93+ uniques' Sun (SRO_UNIQUE_HIGH_LEVEL_SUN).
	HighLevelSun *UniqueHighLevelSun `json:"highLevelSun,omitempty" doc:"Port-only: a unique of firstLevel or more that sunChances leaves out guarantees a Seal of Sun at chance per 10000 kills, unless its codename contains one of skips (instance copies) (SRO_UNIQUE_HIGH_LEVEL_SUN). Present only beside sunChances."`
	LootDegree   uint8               `json:"lootDegree,omitempty" doc:"Port-only: the degree maxLevelLoot rolls at in place of the level cap's (SRO_UNIQUE_LOOT_DEGREE); absent means the cap's degree."`
	// SealPercents replaces the one-in-five Moon and sunChances while the
	// owner names them (SRO_UNIQUE_SEAL_CHANCES): every unique alike.
	SealPercents *UniqueSealPercents `json:"sealPercents,omitempty" doc:"Port-only: the Moon and Sun chances every unique kill shares, in percent (SRO_UNIQUE_SEAL_CHANCES); while present they replace the one-in-five Moon and sunChances."`
}

/*
================
UniqueHighLevelSun

The level 93+ uniques' Sun (action.UniqueHighLevelSunRule).
================
*/
type UniqueHighLevelSun struct {
	FirstLevel uint8    `json:"firstLevel" doc:"The lowest unique level the rule covers."`
	Chance     uint32   `json:"chance" doc:"The Seal of Sun chance per 10000 kills."`
	Skips      []string `json:"skips" doc:"Codename marks of the instance copies the rule leaves out."`
}

/*
================
UniqueSealPercents

The Moon and Sun percents of SRO_UNIQUE_SEAL_CHANCES.
================
*/
type UniqueSealPercents struct {
	Moon uint32 `json:"moon" doc:"The Seal of Moon chance of every unique kill, in percent."`
	Sun  uint32 `json:"sun" doc:"The Seal of Sun chance of every unique kill, in percent."`
}

/*
================
EarnDropRow

One wave 1 drop row as published (action.EarnDropRows): its kills, the
degrees it covers, its chance per kill and the items one hit picks
between, evenly.
================
*/
type EarnDropRow struct {
	Source    string     `json:"source" doc:"The kills the row rolls for: champion (champions and giants), unique, fgw-boss (Forgotten World bosses), degree10-boss (the monsters list, and the bosses of a Forgotten World band topping out at 100) or any-unique."`
	Monsters  []string   `json:"monsters,omitempty" doc:"The named bosses of the degree10-boss row."`
	MinDegree int        `json:"minDegree,omitempty" doc:"The lowest kill degree the row covers; a kill's degree is its level's equipment degree. Absent for the damage scrolls."`
	MaxDegree int        `json:"maxDegree,omitempty" doc:"The highest kill degree the row covers."`
	Chance    float64    `json:"chance" doc:"The row's chance per kill; a hit drops one of its items, picked evenly."`
	Items     [][]uint32 `json:"items" doc:"Per degree from minDegree (one list for the damage scrolls), the item ids a hit picks between."`
}

/*
================
DropTablesFile
================
*/
type DropTablesFile struct {
	Header
	MagicPopPool *MagicPopPool `json:"magicPopPool,omitempty" doc:"The selectable Magic Pop prizes and win chances per card, by machine."`
	// RareChance is the native chance a pass rolls on the rare table.
	RareChance float64 `json:"rareChance"`
	// Categories are the consumable draws of a pass, in order: each a
	// family, or two families split by a coin.
	Categories [][]FamilyShare `json:"categories"`
	// Equipment is keyed "level/country" (Monster.Table).
	Equipment map[string]EquipmentTable `json:"equipment"`
	// Special is a unique's prepass pick, keyed as Equipment.
	Special map[string][]DropChance `json:"special"`
	// Consumables is keyed "family/level".
	Consumables map[string][]DropChance `json:"consumables"`
	Beta        *BetaRates              `json:"beta,omitempty"`
	// SunEventOnly says degree-9 Seal of Sun gear neither drops nor is sold
	// (progression.SunEventOnly); its chances are already left out.
	SunEventOnly bool `json:"sunEventOnly,omitempty" doc:"Port-only: degree-9 Seal of Sun gear (rarity 2, ItemClass 27) neither drops nor is sold; it comes only as an event reward. Its chances are left out of these tables, and a Sun pick drops nothing, so every other chance is unchanged."`
	// AboveDegree9DropsOff says no item above degree 9 drops
	// (progression.AboveDegree9Drops).
	AboveDegree9DropsOff bool `json:"aboveDegree9DropsOff,omitempty" doc:"Port-only: no monster drops an item above degree 9 (equipment by ItemClass, and the alchemy goods of types 3/3/10 and 3/3/11, whose ItemClass is the degree). Their chances in these tables then drop nothing and are not re-rolled, so every other chance is unchanged. Only present while the rule is on."`
	// PetGear is the attack-pet gear derived drop (petgear.go), present
	// only while the expansion runs at a positive factor.
	PetGear *PetGearRule `json:"petGear,omitempty"`
	// Unique carries the unique rules, present only while at least one
	// of them runs. It sits outside the beta object on purpose: the
	// GameWorld wires the rules whether or not beta growth runs, so a
	// beta-off shard running them must still publish them (#2537).
	Unique *UniqueRules `json:"unique,omitempty" doc:"Port-only: the rules a unique kill runs after admission and the per-kill drop cap (gapExempt, popTicket, maxLevelLoot, sealDrops). Absent when every rule is off, which is the native game; a rule that is off stays absent inside the object too."`
	// EarnRows are the wave 1 drop rows (action.EarnDropRows), present
	// only while SRO_EARN_DROP_ROWS runs.
	EarnRows []EarnDropRow `json:"earnRows,omitempty" doc:"Port-only, custom (wave 1): stones and damage scrolls that drop, tradable, from champions, giants, uniques and bosses, after admission and the drop cap; degree 9 drops here despite shopOnlyDegree9."`
	// FieldSun is the ordinary monsters' degree-10 Sun, present only while
	// SRO_FIELD_SUN_KILLS names a number.
	FieldSun *FieldSunRule `json:"fieldSun,omitempty" doc:"Port-only, custom: one kill in kills of a monster of firstLevel or more that is no unique leaves a tradable Seal of Sun of degree, after the per-kill drop cap; the level-gap admission applies (SRO_FIELD_SUN_KILLS)."`
	// SealPity is the seal pity rule (sealpity.go), in every mode.
	SealPity *SealPityRule `json:"sealPity,omitempty" doc:"Port-only: the seal pity rule (SRO_SEAL_PITY) as the shard runs it, off included. Absent only from an export that predates it."`
	// LevelGap is the native level-gap admission (levelgap.go).
	LevelGap *LevelGapRule `json:"levelGap,omitempty" doc:"The native level-gap admission every planned drop of a kill passes (table rows, level-table equipment, gold, a unique's prepass; the attack-pet gear they derive with them). Absent only from an export that predates it."`
}

/*
================
LevelGapRule

The level-gap admission: a killer up to freeLevels above the monster
keeps every planned drop, one further above keeps each at its row's
chance, and past the last row keeps nothing. A unique under
unique.gapExempt skips it; the kill extras and the event drops not
marked levelGap never pass it.
================
*/
type LevelGapRule struct {
	FreeLevels int            `json:"freeLevels" doc:"How many levels above the monster a killer keeps every planned drop."`
	Kept       []LevelGapStep `json:"kept" doc:"From freeLevels + 1 up, the chance each planned drop is kept; past the last row none is."`
}

/*
================
FieldSunRule

The degree-10 Sun of an ordinary monster (action/fieldsun.go).
================
*/
type FieldSunRule struct {
	Kills      uint32 `json:"kills" doc:"One kill in this many leaves the Sun."`
	FirstLevel uint8  `json:"firstLevel" doc:"The lowest monster level that rolls."`
	Degree     uint8  `json:"degree" doc:"The degree of the Sun."`
}

/*
================
fieldSunRule

The boot refuses a malformed setting, so an error here is never published.
================
*/
func fieldSunRule() *FieldSunRule {
	kills, err := progression.FieldSunKillsFromEnv()
	if err != nil || kills == 0 || progression.AboveDegree9DropsFromEnv().Off() {
		return nil
	}
	return &FieldSunRule{Kills: kills, FirstLevel: action.FieldSunFirstLevel, Degree: action.FieldSunDegree}
}

/*
================
LevelGapStep
================
*/
type LevelGapStep struct {
	Gap    int     `json:"gap" doc:"Killer level minus monster level."`
	Chance float64 `json:"chance" doc:"Share of planned drops kept at this gap, 0..1."`
}

/*
================
levelGapRule

The rule over action.LevelGapKeptChance, row by row until a gap keeps
nothing.
================
*/
func levelGapRule() *LevelGapRule {
	rule := &LevelGapRule{FreeLevels: action.LevelGapFreeLevels}
	for gap := action.LevelGapFreeLevels + 1; ; gap++ {
		chance := action.LevelGapKeptChance(gap)
		if chance <= 0 {
			return rule
		}
		rule.Kept = append(rule.Kept, LevelGapStep{Gap: gap, Chance: chance})
	}
}

/*
================
SealPityRule

The seal pity rule as published: its mode, and while it forces drops
the tiers it tracks and the daily bound on forced drops.
================
*/
type SealPityRule struct {
	Mode       string              `json:"mode" enum:"sealPityMode" doc:"off: no counters (native). shadow: the counters run but force nothing, so players see no difference. on: a counter that reaches its threshold forces the tier's drop on the next eligible kill."`
	Thresholds []SealPityThreshold `json:"thresholds,omitempty" doc:"The tracked tiers while the mode is on."`
	DailyCap   int                 `json:"dailyCap,omitempty" doc:"Forced drops per character per tier per UTC day, while the mode is on."`
}

/*
================
SealPityThreshold

One tracked tier: the debt in expected drops that forces its next drop.
================
*/
type SealPityThreshold struct {
	Degree   int     `json:"degree"`
	Tier     string  `json:"tier" enum:"sealTier"`
	Expected float64 `json:"expected" doc:"The luck debt, in expected drops of the tier, at which the next eligible kill forces one: every kill adds its exact chance of the tier, and a drop of the tier resets it."`
}

var sealPityModeEnum = []string{"off", "shadow", "on"}

// sealTierNames are the pity tiers' names, in progression's tier order.
var sealTierNames = [...]string{progression.SealStar: "star", progression.SealMoon: "moon", progression.SealSun: "sun"}

// maxPityDegree is the last degree a threshold can name.
const maxPityDegree = 9

/*
================
sealPityRule

The shard's rule, or nil when its settings do not parse (the GameWorld
refuses to boot on them, so no rule runs).
================
*/
func sealPityRule() *SealPityRule {
	pity, err := progression.SealPityFromEnv()
	if err != nil {
		return nil
	}
	rule := &SealPityRule{Mode: pity.Mode().Name()}
	if !pity.ForcesDrops() {
		return rule
	}
	rule.DailyCap = pity.DailyCap()
	for degree := 1; degree <= maxPityDegree; degree++ {
		for tier, name := range sealTierNames {
			if expected := pity.Threshold(degree, tier); expected > 0 {
				rule.Thresholds = append(rule.Thresholds, SealPityThreshold{Degree: degree, Tier: name, Expected: expected})
			}
		}
	}
	return rule
}

/*
================
BuildDropTables

The tables the monsters reference, and the consumable tables of every
level a monster has.
================
*/
func BuildDropTables(monsters []Monster, itemID func(string) uint32, header Header) DropTablesFile {
	file := DropTablesFile{Header: header, RareChance: action.RareEquipmentChance(0), Equipment: map[string]EquipmentTable{},
		Special: map[string][]DropChance{}, Consumables: map[string][]DropChance{}, SunEventOnly: progression.SunEventOnlyFromEnv().Enabled(),
		AboveDegree9DropsOff: progression.AboveDegree9DropsFromEnv().Off()}
	for _, category := range loot.ConsumableFamilies() {
		var shares []FamilyShare
		for _, share := range category {
			shares = append(shares, FamilyShare{Family: share.Family, Share: share.Share})
		}
		file.Categories = append(file.Categories, shares)
	}
	// The boot refuses malformed settings, so an error here is never
	// published; the zero level is each unique's own.
	uniqueLevel, _, _ := action.UniqueTableLevelFromEnv()
	levels := map[uint8]bool{}
	for _, m := range monsters {
		level, country := uint8(m.Level), m.Country
		levels[level] = true
		addEquipmentTable(file, m.Table, level, country, itemID)
		if m.Unique == nil {
			continue
		}
		// The unique's own key, or the level-cap one it really rolls
		// while SRO_UNIQUE_MAX_LEVEL_LOOT runs (UniqueBonus.Table).
		tableLevel := uniqueTableLevel(m.Codename, level, uniqueLevel)
		addEquipmentTable(file, m.Unique.Table, tableLevel, country, itemID)
		file.Special[m.Unique.Table] = dropChances(loot.SpecialEquipmentChances(tableLevel, country), itemID)
	}
	for level := range levels {
		for _, category := range loot.ConsumableFamilies() {
			for _, share := range category {
				file.Consumables[fmt.Sprintf("%d/%d", share.Family, level)] = dropChances(loot.ConsumableAttemptChances(share.Family, level), itemID)
			}
		}
	}
	sunRate := progression.SunRateFromEnv()
	sunCurveFix := progression.SunCurveFixFromEnv()
	if beta := progression.BetaGrowthFromEnv(); beta.Enabled || sunRate.Active() || sunCurveFix {
		file.Beta = &BetaRates{DropRate: beta.DropRate, DropCap: beta.DropCap, GoldRate: beta.GoldRate, SkillExpRate: beta.SkillExpRate, HuntSkillFloor: beta.HuntSkillFloor,
			RareChance: action.RareEquipmentChance(beta.RareRate), Seals: progression.BetaSealRatesFromEnv().Table(),
			ElixirDropsOff: progression.ElixirDropsFromEnv().Off(), ShopOnlyDegree9: progression.BetaShopOnlyDegree9FromEnv().Enabled(), ShopOnlyDegree10: commerce.ShopOnlyFromEnv().Degree10(),
			MaterialDropsOff: progression.MaterialDropsFromEnv().Off(), SunDropRate: sunRate.Rate(), SunCurveFix: sunCurveFix}
		capLevel, _ := progression.LevelCapFromEnv()
		rare := composedRare{sealBand: progression.BetaSealRatesFromEnv().Enabled(), sunRate: sunRate, sunCurveFix: sunCurveFix, itemID: itemID}
		for _, m := range monsters {
			rare.add(file.Beta, m.Table, uint8(m.Level), m.Country)
			if !file.SunEventOnly {
				rare.addCave(file.Beta, m, capLevel)
			}
			if m.Unique != nil {
				rare.add(file.Beta, m.Unique.Table, uniqueTableLevel(m.Codename, uint8(m.Level), uniqueLevel), m.Country)
			}
		}
		// A malformed mix stops the GameWorld at boot, and sro-catalogue
		// refuses it before building, so an error here is never published.
		if mix, err := progression.BetaDropMixFromEnv(); err == nil {
			file.Beta.Mix = mix
		}
	}
	// The unique rules are not a beta rule: the GameWorld wires them
	// (UniqueRulesFromEnv) whether or not beta growth runs, so they are
	// published here, outside the beta gate, while any of them runs.
	file.SealPity = sealPityRule()
	file.LevelGap = levelGapRule()
	file.FieldSun = fieldSunRule()
	earnRows := action.EarnDropRowsFromEnv()
	if earnRows {
		file.EarnRows = earnDropRows(itemID)
	}
	file.Unique = publishedUniqueRules(itemID)
	return file
}

/*
================
publishedUniqueRules

The rules the shard runs for a unique's loot, nil while none runs. The boot
refuses a malformed tuning, so an error here is never published; the zero
values publish nothing.
================
*/
func publishedUniqueRules(itemID func(string) uint32) *UniqueRules {
	rules := progression.UniqueRulesFromEnv()
	if !rules.GapExempt && !rules.PopTicket && !rules.MaxLevelLoot && !rules.SealDrops {
		return nil
	}
	unique := &UniqueRules{GapExempt: rules.GapExempt, PopTicket: rules.PopTicket,
		MaxLevelLoot: rules.MaxLevelLoot, SealDrops: rules.SealDrops}
	if rules.PopTicket {
		unique.PopTicketItem = itemID(gacha.CardCodename)
	}
	degree, chances, _ := progression.UniqueTuningFromEnv()
	if rules.MaxLevelLoot {
		unique.LootDegree = degree
	}
	if !rules.SealDrops {
		return unique
	}
	if chances.Named {
		unique.SealPercents = &UniqueSealPercents{Moon: chances.Moon, Sun: chances.Sun}
		return unique
	}
	unique.SunChances = action.UniqueSunChances()
	unique.MoonChances = action.UniqueMoonChances()
	if rules.HighLevelSun {
		first, chance, skips := action.UniqueHighLevelSunRule()
		unique.HighLevelSun = &UniqueHighLevelSun{FirstLevel: first, Chance: chance, Skips: skips}
	}
	return unique
}

/*
================
uniqueTableLevel

The level a unique's tables roll at: the level-cap one while
SRO_UNIQUE_MAX_LEVEL_LOOT runs (nonzero), else its own; always its own for
a unique the rule leaves alone (action.TakesUniqueRules).
================
*/
func uniqueTableLevel(codename string, own, capLevel uint8) uint8 {
	if capLevel > 0 && !monster.IsSiegeDungeonGeneral(codename) {
		return capLevel
	}
	return own
}

/*
================
addEquipmentTable

One level/country equipment table, normal and rare attempts, once per key.
================
*/
func addEquipmentTable(file DropTablesFile, key string, level, country uint8, itemID func(string) uint32) {
	if _, done := file.Equipment[key]; done {
		return
	}
	file.Equipment[key] = EquipmentTable{Normal: dropChances(loot.EquipmentAttemptChances(level, country, false), itemID),
		Rare: dropChances(loot.EquipmentAttemptChances(level, country, true), itemID)}
}

/*
================
composedRare

The beta rare attempts the roll composes: the seal band's row while the
band runs, the Sun-widened class while the rate runs, both together on
levels 86-90.
================
*/
type composedRare struct {
	sealBand    bool
	sunRate     progression.SunRate
	sunCurveFix bool
	itemID      func(string) uint32
}

/*
================
composedRare.add

The rare attempt of one table, published only where a beta rule changes it.
================
*/
func (c composedRare) add(beta *BetaRates, key string, level, country uint8) {
	if _, done := beta.Rare[key]; done {
		return
	}
	if !(c.sealBand && loot.InSealBand(level)) && !(c.sunRate.Active() && loot.SunScaleCovers(level)) &&
		!(c.sunCurveFix && loot.SunFloorCovers(level)) {
		return
	}
	if beta.Rare == nil {
		beta.Rare = map[string][]DropChance{}
	}
	beta.Rare[key] = dropChances(c.rules().Chances(level, country), c.itemID)
}

/*
================
dropChances

Chances keyed by item id; a codename the item references lack is left
out, as the planner's prepareSelectedDrop refuses it.
================
*/
func dropChances(chances []loot.Chance, itemID func(string) uint32) []DropChance {
	out := []DropChance{}
	for _, c := range chances {
		id := itemID(c.Codename)
		if id == 0 {
			continue
		}
		row := DropChance{ItemID: id, Chance: c.Chance}
		if c.Count > 1 {
			row.Count = c.Count
		}
		out = append(out, row)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Chance > out[j].Chance })
	return out
}

// earnSourceNames are the published names of action.EarnDropSource.
var earnSourceNames = map[action.EarnDropSource]string{
	action.EarnSourceChampion:     "champion",
	action.EarnSourceUnique:       "unique",
	action.EarnSourceFGWBoss:      "fgw-boss",
	action.EarnSourceDegree10Boss: "degree10-boss",
	action.EarnSourceAnyUnique:    "any-unique",
}

/*
================
earnDropRows

The wave 1 rows with their items by id; an item the references lack is
left out, as the planner's prepareSelectedDrop refuses it.
================
*/
func earnDropRows(itemID func(string) uint32) []EarnDropRow {
	rows := make([]EarnDropRow, 0, len(action.EarnDropRows))
	for _, row := range action.EarnDropRows {
		out := EarnDropRow{Source: earnSourceNames[row.Source], MinDegree: row.MinDegree, MaxDegree: row.MaxDegree,
			Chance: float64(row.ChanceBps) / earnDropBps}
		if row.Source == action.EarnSourceDegree10Boss {
			out.Monsters = action.EarnDegree10Bosses()
			sort.Strings(out.Monsters)
		}
		for degree := row.MinDegree; degree <= row.MaxDegree; degree++ {
			out.Items = append(out.Items, earnRowItemIDs(row, degree, itemID))
		}
		rows = append(rows, out)
	}
	return rows
}

/*
================
earnRowItemIDs
================
*/
func earnRowItemIDs(row action.EarnDropRow, degree int, itemID func(string) uint32) []uint32 {
	ids := []uint32{}
	for _, codename := range action.EarnRowCodenames(row, degree) {
		if id := itemID(codename); id != 0 {
			ids = append(ids, id)
		}
	}
	return ids
}

/*
================
rules

Returns the same beta switches the runtime applies to the rare row.
================
*/
func (c composedRare) rules() loot.RareRules {
	return loot.RareRules{Band: c.sealBand, SunMultiplier: c.sunRate.MassMultiplier(), SunCurveFix: c.sunCurveFix}
}

/*
================
addCave

Publishes a separate selector for the natural cave population.
Neither the shared level/country table nor an outdoor copy may inherit it.
================
*/
func (c composedRare) addCave(beta *BetaRates, m Monster, capLevel int64) {
	if !c.sealBand || m.Unique != nil || m.Grade != gradeName(gradeNormal) {
		return
	}
	for _, region := range m.Regions {
		if !action.CaveSunHabitat(capLevel, uint8(m.Level), m.Codename, region) {
			continue
		}
		rules := c.rules()
		rules.CaveSun = true
		if beta.Rare == nil {
			beta.Rare = map[string][]DropChance{}
		}
		beta.Rare["qinshi/"+m.Codename] = dropChances(rules.Chances(uint8(m.Level), m.Country), c.itemID)
		return
	}
}
