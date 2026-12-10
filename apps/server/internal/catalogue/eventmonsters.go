/*
===========================================================================

eventmonsters.go - the monsters only a running event puts in the world

No nest places them, so producibleMonsters never met them, yet the shard
spawns them while their event runs:

  - the winter event (SRO_CHRISTMAS_EVENT, winter and full modes): the
    Snow Slave, which replaces half the solo champion spawns
    (WinterSpawnReplacements), and the White Knights and Princesses the
    summon missions land (winter_summons.go);
  - Halloween Day (SRO_HALLOWEEN_EVENT): the Gourds its waves land
    (halloween_waves.go).

Each is listed with its event's events.json id, so a page can say when
it stands, and with its kill's real loot: a Snow Slave leaves its snow
flake and nothing else (christmas_loot.go); under
SRO_WINTER_SUMMON_BALANCE a White Knight loots at a champion's budget
plus one pass, runs the unique prepass one kill in ten and leaves one or
two flakes, and a Princess runs the prepass one kill in two
(winter_balance.go); every Gourd damager gets its box
(halloweenGourdBoxes). Off, or with an event switched off, none is
listed: the native world has none of them.

===========================================================================
*/
package catalogue

import (
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
)

// The events.json ids event monsters name (events.go).
const (
	eventWinter        = "winter"
	eventHalloween     = "halloween"
	eventSoOkChristmas = "sook-christmas"
)

// The event monsters' codenames the runtime matches (christmas_loot.go,
// halloween.go).
const (
	snowSlaveCodename = progression.ChristmasSnowSlaveCodename
	gourdCodename     = "MOB_EV_PUMPKIN"
)

// gradeNibble keeps a spawn grade's low nibble; the high one is the
// party flag a knight keeps (winter_balance.go dropGrade).
const gradeNibble = 0x0f

// percentScale and permilleScale turn the event's whole-number chances
// into a chance per kill.
const (
	percentScale  = 100.0
	permilleScale = 1000.0
)

/*
================
EventMonsterRules

The events that spawn monsters, read once per export.
================
*/
type EventMonsterRules struct {
	Winter        bool
	WinterBalance progression.WinterSummonBalance
	Halloween     bool
}

/*
================
EventMonsterRulesFromEnv

The switches as the GameWorld reads them: an event counts while it is on
with a usable window, as events.json publishes it.
================
*/
func EventMonsterRulesFromEnv() EventMonsterRules {
	winter := progression.ChristmasEventFromEnv()
	halloween := progression.HalloweenEventFromEnv()
	return EventMonsterRules{
		Winter:        winter.Enabled() && winter.WindowValid(),
		WinterBalance: progression.WinterSummonBalanceFromEnv(),
		Halloween:     halloween.Enabled() && halloween.WindowValid(),
	}
}

/*
================
eventMonster

One event monster's terms: its event and the regions its points hold.
================
*/
type eventMonster struct {
	event   string
	regions []uint16
}

/*
================
eventMonsters

The event monsters the switches spawn, by reference id. A codename the
game data lacks (the winter rows exist only in a root the winter import
built) is left out.
================
*/
func eventMonsters(rules EventMonsterRules, byCodename map[string]uint32) map[uint32]eventMonster {
	out := map[uint32]eventMonster{}
	add := func(codename, event string, regions []uint16) {
		if id, ok := byCodename[codename]; ok {
			out[id] = eventMonster{event: event, regions: regions}
		}
	}
	if rules.Halloween {
		add(gourdCodename, eventHalloween, nil)
	}
	if !rules.Winter {
		return out
	}
	add(snowSlaveCodename, eventWinter, nil)
	for level, regions := range winterSummonRegions(rules.WinterBalance) {
		for _, mission := range []uint32{progression.WinterMissionKnights, progression.WinterMissionPrincesses} {
			add(progression.WinterSummonCodename(mission, level), eventWinter, regions)
		}
	}
	return out
}

/*
================
winterSummonRegions

The regions of the points a summon wave lands on, by level band: every
band off, the bands the balance keeps on.
================
*/
func winterSummonRegions(balance progression.WinterSummonBalance) map[int][]uint16 {
	sets := map[int]map[uint16]bool{}
	for _, point := range balance.Points() {
		if sets[point.Level] == nil {
			sets[point.Level] = map[uint16]bool{}
		}
		sets[point.Level][point.RegionID] = true
	}
	out := map[int][]uint16{}
	for level, set := range sets {
		out[level] = sortedRegions(set)
	}
	return out
}

/*
================
shapeEventLoot

An event monster's loot as its kill really rolls it: the Snow Slave's
flake alone, a balanced winter summon's budget, prepass share and flakes,
a Gourd's box for every damager. Every other monster is left as built.
================
*/
func shapeEventLoot(m *Monster, ref monster.MonsterRef, rules EventMonsterRules, itemID func(string) uint32) {
	switch {
	case ref.Codename == snowSlaveCodename:
		shapeSnowSlave(m, itemID)
	case ref.Codename == gourdCodename:
		box := KillExtra{ItemID: itemID(progression.HalloweenBoxCodename), Chance: 1, Source: extraSourceEvent,
			Helpers: true, DailyCap: progression.HalloweenGourdBoxDailyCap}
		for i := range m.Variants {
			m.Variants[i].Extras = appendExtra(m.Variants[i].Extras, box)
		}
	default:
		shapeWinterSummon(m, ref, rules.WinterBalance.Loot(ref.Codename), itemID)
	}
}

/*
================
shapeSnowSlave

A Snow Slave's kill leaves its flake and nothing else: no rolls, no gold,
no assigned rows, no other extra (christmasSnowflakeOnly returns first).
================
*/
func shapeSnowSlave(m *Monster, itemID func(string) uint32) {
	flake := KillExtra{ItemID: itemID(progression.ChristmasSnowflakeCodename),
		Chance: progression.ChristmasSnowflakeDropPercent / percentScale, Source: extraSourceEvent}
	m.Drops = []MonsterDrop{}
	m.Unique = nil
	for i := range m.Variants {
		m.Variants[i] = MonsterVariant{Grade: m.Variants[i].Grade, Party: m.Variants[i].Party, ExtrasOnly: true,
			Extras: appendExtra(nil, flake)}
	}
}

/*
================
shapeWinterSummon

A White Knight or Princess under the balance: a knight's budget and gold
are a champion's (its party nibble kept) plus its extra pass, its kill
leaves its flakes, and either runs the prepass on its share of kills.
Off (rule.Ok false) the summon keeps a unique's whole loot.
================
*/
func shapeWinterSummon(m *Monster, ref monster.MonsterRef, rule progression.WinterSummonLoot, itemID func(string) uint32) {
	if !rule.Ok {
		return
	}
	if m.Unique != nil {
		m.Unique.PrepassShare = float64(rule.PrepassPermille) / permilleScale
		for i := range m.Unique.Prepass {
			m.Unique.Prepass[i].Chance *= m.Unique.PrepassShare
		}
	}
	if !rule.Champion {
		return
	}
	flakes := KillExtra{ItemID: itemID(progression.ChristmasSnowflakeCodename), Chance: 1, Source: extraSourceEvent,
		CountMin: rule.FlakesMin, CountMax: rule.FlakesMax, LevelGap: true}
	for i := range m.Variants {
		variant := &m.Variants[i]
		grade := gradeOfVariant(*variant)&^gradeNibble | gradeChampion
		capacity, passes, attempts := loot.MonsterDropBudget(grade, ref.BaseCodename())
		goldMin, goldMax, _ := action.MonsterGoldHeapRange(ref.Level, grade)
		variant.LootGrade = gradeName(grade)
		variant.Capacity, variant.Passes, variant.Attempts = capacity, passes+rule.ExtraPasses, attempts
		variant.GoldMin, variant.GoldMax = goldMin, goldMax
		variant.Extras = appendExtra(variant.Extras, flakes)
	}
}

/*
================
gradeOfVariant

The spawn grade byte a published form names (gradeNames, the party
flag in the high nibble).
================
*/
func gradeOfVariant(variant MonsterVariant) uint8 {
	grade := uint8(gradeNormal)
	for value, name := range gradeNames {
		if name == variant.Grade {
			grade = value
		}
	}
	if variant.Party {
		grade |= gradeParty
	}
	return grade
}
