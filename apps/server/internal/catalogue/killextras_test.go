/*
===========================================================================

killextras_test.go - each spawn form publishes the extras its kill adds

The extras are the planner's own odds, per form: the wave 1 rows by the
kill's grade, degree and Forgotten World band, a unique's lucky drops,
and the tomb keys eight times as likely on a party monster. With every
switch off nothing is published, the native page.

===========================================================================
*/
package catalogue

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/tombbox"
	"opensro.online/server/internal/game/world/monster"
)

// allRules runs every extra the shard can run.
var allRules = KillExtraRules{EarnRows: true, Lucky: true, TombKeys: true}

// The stone and rune codenames the expectations name.
const (
	immortalStone7  = "ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_07"
	astralStone4    = "ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_04"
	immortalStone8  = "ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_08"
	immortalStone10 = "ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_10"
	jewelCodename   = "ITEM_ETC_NASRUN_ARCHEMY_UPGRADE_STONE"
	spiritCodename  = "ITEM_MALL_AVATAR_M_NASRUN"
	cardCodename    = "ITEM_MALL_GACHA_CARD"
	chanceTolerance = 1e-12
)

// extraIDs gives every codename its own id, as the item tree would.
var extraIDs = map[string]uint32{}

/*
================
extraItemID
================
*/
func extraItemID(codename string) uint32 {
	if id, ok := extraIDs[codename]; ok {
		return id
	}
	extraIDs[codename] = uint32(len(extraIDs) + 1)
	return extraIDs[codename]
}

/*
================
extraChances

A form's published chance per codename, per source.
================
*/
func extraChances(extras []KillExtra) map[string]float64 {
	names := map[uint32]string{}
	for codename, id := range extraIDs {
		names[id] = codename
	}
	out := map[string]float64{}
	for _, extra := range extras {
		out[extra.Source+":"+names[extra.ItemID]] += extra.Chance
	}
	return out
}

/*
================
expectChance
================
*/
func expectChance(t *testing.T, got map[string]float64, key string, want float64) {
	t.Helper()
	if math.Abs(got[key]-want) > chanceTolerance {
		t.Fatalf("%s = %v, want %v (all: %v)", key, got[key], want, got)
	}
}

/*
================
TestKillExtrasFollowTheKillsGrade

A level-30 monster's champion and giant forms roll the degree-4 stone
row (0.5 %, split over two stones); its normal and party forms roll
none. A level-60 unique rolls its degree-7 stones (10 %), the runes and
its lucky drops.
================
*/
func TestKillExtrasFollowTheKillsGrade(t *testing.T) {
	hunter := monster.MonsterRef{Codename: "MOB_CH_TEST", Level: 30}
	for grade, want := range map[uint8]float64{gradeNormal: 0, gradeChampion: 0.0025, gradeGiant: 0.0025, gradeParty: 0} {
		got := extraChances(killExtras(hunter, grade, allRules, extraItemID))
		expectChance(t, got, "earn:"+astralStone4, want)
	}
	tiger := monster.MonsterRef{Codename: "MOB_CH_TIGERWOMAN", Level: 60}
	got := extraChances(killExtras(tiger, gradeUnique, allRules, extraItemID))
	expectChance(t, got, "earn:"+immortalStone7, 0.05)
	expectChance(t, got, "lucky:"+spiritCodename, 0.10)
	expectChance(t, got, "lucky:"+jewelCodename, 0.90)
	if _, ok := got["lucky:"+cardCodename]; ok {
		t.Fatal("duplicate helper card")
	}
}

/*
================
TestKillExtrasReadTheForgottenWorldBand

A temple boss rolls the Forgotten World row at its level's degree
(15 %), and in the 91-100 band the Lvl 10 row instead (10 %).
================
*/
func TestKillExtrasReadTheForgottenWorldBand(t *testing.T) {
	flame := monster.MonsterRef{Codename: "MOB_GOD_FLAME_COWKING_A1", Level: 73}
	expectChance(t, extraChances(killExtras(flame, gradeUnique, allRules, extraItemID)), "earn:"+immortalStone8, 0.075)
	wreck := monster.MonsterRef{Codename: "MOB_GOD_GHOST_UNDINE_A1", Level: 93}
	expectChance(t, extraChances(killExtras(wreck, gradeUnique, allRules, extraItemID)), "earn:"+immortalStone10, 0.05)
}

/*
================
TestKillExtrasPublishTheTombKeys

A tomb monster rolls every box's key, a party one at eight times the
chance; a monster elsewhere rolls none.
================
*/
func TestKillExtrasPublishTheTombKeys(t *testing.T) {
	hero := tombbox.Boxes[len(tombbox.Boxes)-1]
	guard := monster.MonsterRef{Codename: "MOB_TQ_TEST", Level: 85}
	solo := extraChances(killExtras(guard, gradeNormal, allRules, extraItemID))
	party := extraChances(killExtras(guard, gradeParty, allRules, extraItemID))
	expectChance(t, solo, "tomb-key:"+hero.Key, tombbox.KeyChancePerKill(hero, false))
	expectChance(t, party, "tomb-key:"+hero.Key, tombbox.KeyChancePerKill(hero, true))
	if ratio := party["tomb-key:"+hero.Key] / solo["tomb-key:"+hero.Key]; math.Abs(ratio-tombbox.PartyKeyFactor) > 0.01 {
		t.Fatalf("party key ratio = %v, want about %d", ratio, tombbox.PartyKeyFactor)
	}
	if got := killExtras(monster.MonsterRef{Codename: "MOB_CH_TEST", Level: 85}, gradeParty, KillExtraRules{TombKeys: true}, extraItemID); len(got) != 0 {
		t.Fatalf("a monster outside the tomb published keys: %v", got)
	}
}

/*
================
TestKillExtrasOffPublishNothing
================
*/
func TestKillExtrasOffPublishNothing(t *testing.T) {
	tiger := monster.MonsterRef{Codename: "MOB_CH_TIGERWOMAN", Level: 60}
	if got := killExtras(tiger, gradeUnique, KillExtraRules{}, extraItemID); len(got) != 0 {
		t.Fatalf("extras with every switch off: %v", got)
	}
	cardless := extraChances(killExtras(tiger, gradeUnique, KillExtraRules{Lucky: true}, extraItemID))
	if _, ok := cardless["lucky:"+cardCodename]; ok {
		t.Fatalf("the lucky card published without SRO_GACHA_EARN_SOURCES: %v", cardless)
	}
}

/*
================
TestEventsPublishSoOksJewelBox

While the Christmas event runs So-Ok (the full mode), the export
publishes the Jewel Box at the event's chance, past the level gap, with
the gift pool and its earned card.
================
*/
func TestEventsPublishSoOksJewelBox(t *testing.T) {
	t.Setenv(progression.EnvChristmasEvent, "on")
	t.Setenv(progression.EnvChristmasEventMode, "full")
	t.Setenv(progression.EnvChristmasEventWindow, "2026-11-27T00:00:00Z/2027-01-07T00:00:00Z")
	t.Setenv("SRO_GACHA_EARN_SOURCES", "on")
	file := BuildEvents(Header{}, extraItemID)
	if len(file.Events) == 0 || file.Events[0].ID != eventSoOkChristmas {
		t.Fatalf("events = %+v, want So-Ok's row first", file.Events)
	}
	event := file.Events[0]
	if len(event.Drops) != 1 || event.Drops[0].ChancePercent != 1.5 || !event.Drops[0].LevelGap {
		t.Fatalf("drops = %+v, want one Jewel Box at 1.5 %% past the level gap", event.Drops)
	}
	names := map[uint32]string{}
	for codename, id := range extraIDs {
		names[id] = codename
	}
	last := event.Gifts[len(event.Gifts)-1]
	if names[last.ItemID] != cardCodename || last.Weight != 10 {
		t.Fatalf("gifts end with %s at %v, want the card at weight 10", names[last.ItemID], last.Weight)
	}
	t.Setenv(progression.EnvChristmasEventMode, "winter")
	if got := BuildEvents(Header{}, extraItemID).Events; len(got) != 0 && got[0].ID == eventSoOkChristmas {
		t.Fatalf("the winter mode published So-Ok's row: %+v", got)
	}
}
