/*
===========================================================================

temple_entry_test.go - entry content is filtered before sharing a table parse

===========================================================================
*/
package enterworld

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestTempleEntryCatalogueFlagAndSharedParse
================
*/
func TestTempleEntryCatalogueFlagAndSharedParse(t *testing.T) {
	dir := t.TempDir()
	makeItem := func(id, code string) []string {
		row := make([]string, 160)
		for i := range row {
			row[i] = "0"
		}
		row[0], row[1], row[2] = "1", id, code
		row[9], row[10], row[11], row[12] = "3", "3", "12", "7"
		row[136], row[137] = "18000000", "COOLTIME:0x00000071"
		return row
	}
	const hole = "ITEM_ETC_TELEPORT_HOLE_TOGUI_35_50_LEVEL_1"
	writeSetTable(t, dir, "itemdata_360000.txt", [][]string{makeItem("1", "ITEM_NATIVE"), makeItem("2", hole)})
	row := make([]string, 120)
	for i := range row {
		row[i] = "0"
	}
	row[0], row[1], row[2] = "1", "36034", "MOB_GOD_PILLAR_TOGUI_35_50"
	row[8], row[9], row[10], row[11] = "1", "1", "2", "1"
	row[48], row[49], row[50], row[57], row[59] = "100", "16", "10", "35", "100"
	writeSetTable(t, dir, "characterdata_360000.txt", [][]string{row})
	for _, flag := range []string{"off", "on", "off"} {
		t.Setenv(monster.EnvCap110Temple, "on")
		t.Setenv(monster.EnvForgottenWorldEntry, flag)
		first, second := NewTextdataItems(dir), NewTextdataItems(dir)
		a, _ := first.ItemRefByCodename("ITEM_NATIVE")
		b, _ := second.ItemRefByCodename("ITEM_NATIVE")
		if a == nil || a != b {
			t.Fatal("same-flag loaders did not share their immutable native rows")
		}
		holeRef, found := first.ItemRefByCodename(hole)
		if found && (holeRef.NativeFields.Get("useCooldownGroup524") != 0x71 || holeRef.NativeFields.Get("useCooldownDuration528") != 18000000) {
			t.Fatal("Hole P10/Desc10 did not reach the client catalogue fields")
		}
		_, character := first.CharacterRefObjIDByCodename(row[2])
		_, creature := monster.LoadMonsterRefs(dir)[36034]
		if found != (flag == "on") || character != found || creature != found {
			t.Fatalf("flag %s: Hole %v, character %v, monster %v", flag, found, character, creature)
		}
	}
}

/*
================
TestTempleHoleCooldownLoginReplay

The ordinary login projection keeps the Hole's five-hour group clock;
no Forgotten World wire or client-specific timer is introduced.
================
*/
func TestTempleHoleCooldownLoginReplay(t *testing.T) {
	c := chinaSpearman()
	const nowMs = 1000
	const remainingMs = 123456
	c.ItemGroupCooldowns = map[uint32]int64{0x71: nowMs + remainingMs}
	deps := testDeps(c)
	deps.Now = func() time.Time { return time.UnixMilli(nowMs) }
	out := Build(deps, BootstrapRequest{CharacterName: c.Name})
	if out.NativeResult != nativeResultSuccess || len(out.ItemCooldowns) != 1 ||
		out.ItemCooldowns[0].Group != 0x71 || out.ItemCooldowns[0].RemainingMs != remainingMs {
		t.Fatalf("Hole login clock %+v", out.ItemCooldowns)
	}
}
