/*
===========================================================================

uniquerules_test.go - droptables.json publishes the unique rules (#2537)

===========================================================================
*/
package catalogue

import (
	"testing"

	"opensro.online/server/internal/game/item/gacha"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestDropTablesPublishUniqueRules

droptables.json's unique object carries the unique rules the server runs
(progression.UniqueRulesFromEnv), read from the same source the
GameWorld wires so the export cannot drift: at shard defaults the gap
exemption and the guaranteed Magic Pop card are published with the
card's item id, a rule switched off leaves the object, and with every
rule native there is no unique object at all. The object stands outside
the beta rates: a beta-off shard that runs the rules still publishes
them, because the GameWorld runs them either way.
================
*/
func TestDropTablesPublishUniqueRules(t *testing.T) {
	monsters := []Monster{{Level: 30, Country: 3, Table: equipmentTableKey(30, 3)}}
	itemID := func(codename string) uint32 { return uint32(len(codename)) }
	setRules := func(gap, ticket, maxLevel, seals string) {
		t.Setenv(progression.EnvUniqueGapExempt, gap)
		t.Setenv(progression.EnvUniquePopTicket, ticket)
		t.Setenv(progression.EnvUniqueMaxLevelLoot, maxLevel)
		t.Setenv(progression.EnvUniqueSealDrops, seals)
	}

	// Beta growth off (and no beta rate in play): the beta object is
	// absent, the unique object is still published at the defaults.
	t.Setenv(progression.EnvBetaGrowth, "off")
	t.Setenv(progression.EnvSunDropRate, "0")
	setRules("", "", "", "")
	file := BuildDropTables(monsters, itemID, Header{})
	if file.Beta != nil {
		t.Fatalf("beta off: beta %+v, want no beta object", file.Beta)
	}
	if file.Unique == nil {
		t.Fatal("beta off: no unique object, want the rules published")
	}
	if unique := file.Unique; !unique.GapExempt || !unique.PopTicket || unique.MaxLevelLoot || unique.SealDrops {
		t.Fatalf("shard defaults: unique %+v, want gap exempt and ticket on, the rest off", unique)
	}
	if want := uint32(len(gacha.CardCodename)); file.Unique.PopTicketItem != want {
		t.Fatalf("shard defaults: popTicketItem %d, want the card id %d", file.Unique.PopTicketItem, want)
	}

	// Beta growth on: the same object, beside the beta rates.
	t.Setenv(progression.EnvBetaGrowth, "on")
	if unique := BuildDropTables(monsters, itemID, Header{}).Unique; unique == nil || !unique.GapExempt || !unique.PopTicket {
		t.Fatalf("beta on: unique %+v, want gap exempt and ticket on", unique)
	}

	setRules("off", "", "", "")
	if unique := BuildDropTables(monsters, itemID, Header{}).Unique; unique == nil || unique.GapExempt || !unique.PopTicket {
		t.Fatalf("gap off: unique %+v, want the exemption gone and the ticket kept", unique)
	}

	setRules("", "off", "", "")
	if unique := BuildDropTables(monsters, itemID, Header{}).Unique; unique == nil || unique.PopTicket || unique.PopTicketItem != 0 {
		t.Fatalf("ticket off: unique %+v, want no ticket and no card id", unique)
	}

	setRules("off", "off", "on", "on")
	if unique := BuildDropTables(monsters, itemID, Header{}).Unique; unique == nil || !unique.MaxLevelLoot || !unique.SealDrops {
		t.Fatalf("opt-ins on: unique %+v, want both published", unique)
	}
	// The Sun table rides the seal rule: every unique's chance per 10000 is
	// published while seal drops run, keyed by base codename.
	if unique := BuildDropTables(monsters, itemID, Header{}).Unique; unique == nil || unique.SunChances["MOB_CH_TIGERWOMAN"] != 100 {
		t.Fatalf("seal drops on: sun chances %v, want Tiger Girl at 100", unique)
	}

	setRules("off", "off", "off", "on")
	if unique := BuildDropTables(monsters, itemID, Header{}).Unique; unique == nil || !unique.SealDrops || len(unique.SunChances) == 0 {
		t.Fatalf("seals only: unique %+v, want the rule and its Sun table", unique)
	}

	setRules("off", "off", "on", "off")
	if unique := BuildDropTables(monsters, itemID, Header{}).Unique; unique == nil || unique.SealDrops || unique.SunChances != nil {
		t.Fatalf("max level only: unique %+v, want no Sun table", unique)
	}

	setRules("off", "off", "off", "off")
	if unique := BuildDropTables(monsters, itemID, Header{}).Unique; unique != nil {
		t.Fatalf("all native: unique %+v, want no unique object", unique)
	}
}

/*
================
TestUniqueBonusPublishesItsTickets

monsters.json carries the cards the server leaves, two or a dungeon
boss's one, and none while the rule is off. A general of the Cave of
Discipline never leaves one, and says that no unique rule reaches it.
================
*/
func TestUniqueBonusPublishesItsTickets(t *testing.T) {
	field := monster.MonsterRef{Codename: "MOB_CH_TIGERWOMAN", Level: 20, MonsterType: 3}
	boss := monster.MonsterRef{Codename: "MOB_GOD_FLAME_CAPTAIN_B4", Level: 89, MonsterType: 8}
	general := monster.MonsterRef{Codename: "MOB_SIEGE_DUNGEON_MUJIGI_060", Level: 60, MonsterType: 3}
	for setting, want := range map[string][2]int{"on": {2, 1}, "off": {0, 0}} {
		t.Setenv(progression.EnvUniquePopTicket, setting)
		got := [2]int{uniqueBonus(field, MonsterSource{}).PopTickets, uniqueBonus(boss, MonsterSource{}).PopTickets}
		if got != want {
			t.Errorf("%s: field and boss tickets %v, want %v", setting, got, want)
		}
		if bonus := uniqueBonus(general, MonsterSource{}); bonus.PopTickets != 0 || !bonus.NativeOnly {
			t.Errorf("%s: a general publishes %+v", setting, bonus)
		}
		if uniqueBonus(field, MonsterSource{}).NativeOnly {
			t.Errorf("%s: a field unique says the rules leave it alone", setting)
		}
	}
}
