/*
===========================================================================

earn_drops.go - the wave 1 drop rows: stones and runes from the hard kills

Port-only, custom (wave 1 "Earn, Don't Buy", slice 7). With
SRO_EARN_DROP_ROWS on, the alchemy goods that left the Item Mall drop,
tradable, from the kills that take a group or a schedule:

	Immortal (Athanasia) or Astral stone, Lvl 1-5   champions and giants at the stone's level   0.5%
	Immortal or Astral, Lvl 6-9                     uniques at the stone's level                10%
	Immortal or Astral, Lvl 6-9                     Forgotten World bosses                      15%
	Immortal or Astral, Lvl 10                      the Lvl 10 bosses (below)                   10%
	Sealed Magic or Reinforcement Rune              uniques                                     5%
	10% Damage Increase, Absorption or both scroll  uniques                                     2%

A kill takes one stone row: the Lvl 10 bosses first, then the Forgotten
World bosses, then the other uniques, then champions and giants. The
rune and damage scroll rows roll for every unique beside its stone row.
"Or" is one roll
at the row's chance and an even pick between the two items (an
inference: the spec prices the pair as one row).

The Lvl 10 bosses are those that die at the level 90 cap: Tahomet,
Medusa (the White Snake), the Ch'in Tomb floor 5 guardians and Flame
Master, the floor 6 Black Snake, and the bosses of a Forgotten World
band that tops out at 100 (the Shipwreck's 91-100 band, which admits
level 90 with SRO_SHIPWRECK_FROM_90, world/temple/shipwreck90.go).

"At the stone's level": the stones never drop natively, so the kill's
degree is its level's equipment degree, read off the native gear (each
degree's lowest level requirement, earnDegreeFirstLevel).

The rows are exempt from SRO_BETA_SHOP_ONLY_DEGREE9 (decision 16:
degree 9 stones drop from uniques and bosses only); every other drop
filter still applies. A unique's ground Gacha Cards (the native rows
and SRO_UNIQUE_POP_TICKET's two) are retired: its card is the 5% bound
lucky drop (gacha_earned.go). Off, the default, drops as before.

===========================================================================
*/
package action

import (
	"fmt"
	"os"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/styria"
	"opensro.online/server/internal/game/world/temple"
)

// EnvEarnDropRows names the switch: "on" runs the rows.
const EnvEarnDropRows = "SRO_EARN_DROP_ROWS"

// earnDropBps is one whole chance in basis points (0.01 % each).
const earnDropBps = 10_000

// earnStoneCodename names a stone of one kind at one degree.
const earnStoneCodename = "ITEM_ETC_ARCHEMY_MAGICSTONE_%s_%02d"

// The stone kinds a stone row picks between: Immortal is the Athanasia
// stone's player name.
const (
	earnStoneImmortal = "ATHANASIA"
	earnStoneAstral   = "ASTRAL"
)

// earnDegree10 is the Lvl 10 row's degree, and earnDegree10BandTop the top
// level of a Forgotten World band whose bosses drop it.
const (
	earnDegree10        = 10
	earnDegree10BandTop = 100
)

// The kill grades a champion and giant row reads off a rarity byte's low
// nibble (monster/catalog_integration_test.go pins giant 4, champion 1).
const (
	earnRarityGradeMask = 0x0f
	earnGradeChampion   = 1
	earnGradeGiant      = 4
)

// earnDegreeFirstLevel is each degree's first level, the lowest level
// requirement of its native gear (itemdata column 33 of the degree's
// ITEM_CH_SWORD rows: 1, 8, 16, 24, 32, 42, 52, 62, 74). Index 0 is
// degree 1.
var earnDegreeFirstLevel = [...]uint8{1, 8, 16, 24, 32, 42, 52, 62, 74}

// earnDegree10Bosses are the Lvl 10 row's named bosses (see the header).
var earnDegree10Bosses = map[string]bool{
	"MOB_RM_TAHOMET":       true,
	"MOB_TQ_WHITESNAKE":    true,
	"MOB_TQ_BLACKSNAKE":    true,
	"MOB_TQ_EASTGUARDIAN":  true,
	"MOB_TQ_SOUTHGUARDIAN": true,
	"MOB_TQ_WESTGUARDIAN":  true,
	"MOB_TQ_NORTHGUARDIAN": true,
	"MOB_TQ_FLAMEMASTER":   true,
}

/*
================
EarnDropSource

Which kills a row rolls for. A kill has one stone source; AnyUnique
matches every unique beside it.
================
*/
type EarnDropSource int

const (
	EarnSourceNone EarnDropSource = iota
	EarnSourceChampion
	EarnSourceUnique
	EarnSourceFGWBoss
	EarnSourceDegree10Boss
	EarnSourceAnyUnique
)

/*
================
EarnDropFamily

What a row drops: a stone at the kill's degree, or a sealed rune.
================
*/
type EarnDropFamily int

const (
	EarnFamilyStone EarnDropFamily = iota
	EarnFamilyRune
	EarnFamilyDamageScroll
)

// earnDamageScrolls are the 10% scrolls the damage scroll row picks
// between: increase, absorption, both. They left the mall with the other
// combat scrolls (SRO_MALL_P2W_SCROLLS_OFF); the owner brought the 10%
// ones back as tradable loot (2026-12-10), never as a shop good: on sale
// for honor, the honor the fights pay would buy the damage that wins
// them. The 20% scrolls stay out.
var earnDamageScrolls = []string{
	"ITEM_MALL_DAMAGE_INC_10P_SCROLL",
	"ITEM_MALL_DAMAGE_ABS_10P_SCROLL",
	"ITEM_MALL_DAMAGE_INC_ABS_10P_SCROLL",
}

/*
================
EarnDropRow

One row: its kills, what it drops, the degrees it covers (0 and 0: the
family has none) and its chance per kill in basis points.
================
*/
type EarnDropRow struct {
	Source    EarnDropSource
	Family    EarnDropFamily
	MinDegree int
	MaxDegree int
	ChanceBps int
}

// EarnDropRows is the spec's table (wave 1, "Drop rows").
var EarnDropRows = []EarnDropRow{
	{Source: EarnSourceChampion, Family: EarnFamilyStone, MinDegree: 1, MaxDegree: 5, ChanceBps: 50},
	{Source: EarnSourceUnique, Family: EarnFamilyStone, MinDegree: 6, MaxDegree: 9, ChanceBps: 1_000},
	{Source: EarnSourceFGWBoss, Family: EarnFamilyStone, MinDegree: 6, MaxDegree: 9, ChanceBps: 1_500},
	{Source: EarnSourceDegree10Boss, Family: EarnFamilyStone, MinDegree: earnDegree10, MaxDegree: earnDegree10, ChanceBps: 1_000},
	{Source: EarnSourceAnyUnique, Family: EarnFamilyRune, ChanceBps: 500},
	{Source: EarnSourceAnyUnique, Family: EarnFamilyDamageScroll, ChanceBps: 200},
}

// EarnDegree10Bosses lists the Lvl 10 row's named bosses, for the
// published drop tables.
func EarnDegree10Bosses() []string {
	names := make([]string, 0, len(earnDegree10Bosses))
	for name := range earnDegree10Bosses {
		names = append(names, name)
	}
	return names
}

/*
================
EarnDropRowsFromEnv
================
*/
func EarnDropRowsFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvEarnDropRows))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
EarnRowCodenames

The items a row picks between at a degree (the even pick).
================
*/
func EarnRowCodenames(row EarnDropRow, degree int) []string {
	if row.Family == EarnFamilyRune {
		return []string{styria.MagicRuneSealCodename, styria.StrengthRuneSealCodename}
	}
	if row.Family == EarnFamilyDamageScroll {
		return append([]string(nil), earnDamageScrolls...)
	}
	return []string{fmt.Sprintf(earnStoneCodename, earnStoneImmortal, degree), fmt.Sprintf(earnStoneCodename, earnStoneAstral, degree)}
}

/*
================
earnStoneDegree

A level's equipment degree (earnDegreeFirstLevel), capped at the last
native degree: degree 10 comes only from the Lvl 10 bosses.
================
*/
func earnStoneDegree(level uint8) int {
	degree := 0
	for i, first := range earnDegreeFirstLevel {
		if level >= first {
			degree = i + 1
		}
	}
	return degree
}

/*
================
earnKill

One kill as the rows read it: its stone source, whether it is a unique,
and its degree.
================
*/
type earnKill struct {
	source EarnDropSource
	unique bool
	degree int
}

/*
================
classifyEarnKill

The kill's stone source, in the header's order. The looter stands in
the boss's world, so their world names the Forgotten World layer.
================
*/
func classifyEarnKill(mob monster.Instance, looter *enterworld.Character) earnKill {
	_, bandTop, fgw := temple.Band(int(instance.ID(domain.CharacterWorldInstance(looter)).Definition()))
	if !fgw {
		bandTop = 0
	}
	return earnKillOf(mob.Ref.BaseCodename(), mob.Ref.Level, mob.Rarity(), bandTop)
}

/*
================
earnKillOf

A kill's stone source from the monster alone: fgwBandTop is the top
level of the Forgotten World band it dies in, 0 outside one.
================
*/
func earnKillOf(baseCodename string, level, rarity uint8, fgwBandTop int) earnKill {
	kill := earnKill{unique: monster.RarityIsUnique(rarity), degree: earnStoneDegree(level)}
	fgwBoss := fgwBandTop > 0 && monster.RarityAnnounces(rarity)
	grade := rarity & earnRarityGradeMask
	switch {
	case earnDegree10Bosses[baseCodename] || fgwBoss && fgwBandTop == earnDegree10BandTop:
		kill.source, kill.degree = EarnSourceDegree10Boss, earnDegree10
	case fgwBoss:
		kill.source = EarnSourceFGWBoss
	case kill.unique:
		kill.source = EarnSourceUnique
	case grade == earnGradeChampion || grade == earnGradeGiant:
		kill.source = EarnSourceChampion
	}
	return kill
}

/*
================
EarnDropsFor

The items the rows can drop for one kill and each one's chance per
kill: a row's chance split evenly over its picks, as applyEarnDrops
rolls it. The catalogue publishes these per monster and form.
================
*/
func EarnDropsFor(baseCodename string, level, rarity uint8, fgwBandTop int) []EarnDrop {
	kill := earnKillOf(baseCodename, level, rarity, fgwBandTop)
	var drops []EarnDrop
	for _, row := range EarnDropRows {
		if !earnRowMatches(row, kill) {
			continue
		}
		picks := EarnRowCodenames(row, kill.degree)
		for _, codename := range picks {
			drops = append(drops, EarnDrop{Codename: codename, Chance: float64(row.ChanceBps) / earnDropBps / float64(len(picks))})
		}
	}
	return drops
}

// EarnDrop is one item a kill's rows can drop, and its chance per kill.
type EarnDrop struct {
	Codename string
	Chance   float64
}

/*
================
earnRowMatches

Whether a row rolls for a kill: its source, and its degrees.
================
*/
func earnRowMatches(row EarnDropRow, kill earnKill) bool {
	if row.Source == EarnSourceAnyUnique {
		return kill.unique
	}
	if row.Source != kill.source {
		return false
	}
	return kill.degree >= row.MinDegree && kill.degree <= row.MaxDegree
}

/*
================
applyEarnDrops

The rows' drops for one kill, appended after admission and the drop cap
like the other port-only drops, with a unique's ground cards retired.
Each row rolls once; a hit picks one of its two items with a second
roll. An item the tree does not hold (the runes before the Styria
import) drops nothing.
================
*/
func (rt *Runtime) applyEarnDrops(admitted []grounditem.Item, ctx uniqueDropContext, looter *enterworld.Character) []grounditem.Item {
	if !rt.EarnDropRows {
		return admitted
	}
	kill := classifyEarnKill(ctx.mob, looter)
	if kill.unique {
		admitted = retireGroundCards(admitted)
	}
	roll := dropRoller{rt}
	for _, row := range EarnDropRows {
		if !earnRowMatches(row, kill) || roll.Float() >= float64(row.ChanceBps)/earnDropBps {
			continue
		}
		picks := EarnRowCodenames(row, kill.degree)
		pick := picks[min(int(roll.Float()*float64(len(picks))), len(picks)-1)]
		item, ok := rt.prepareSelectedDrop(loot.DropItem{Codename: pick, Count: 1, Assigned: true, FromUnique: kill.unique,
			ShopOnlyExempt: true}, ctx.at, ctx.owner, ctx.now)
		if !ok {
			continue
		}
		item.OwnerJID = enterworld.ObjectIDForCharacter(looter)
		admitted = append(admitted, rt.scatterMonsterDrop(item, ctx.at, ctx.mob.Rarity()))
	}
	return admitted
}

/*
================
retireGroundCards

A unique's drops without its Gacha Cards.
================
*/
func retireGroundCards(admitted []grounditem.Item) []grounditem.Item {
	kept := admitted[:0]
	for _, planned := range admitted {
		if planned.Codename != gacha.CardCodename {
			kept = append(kept, planned)
		}
	}
	return kept
}
