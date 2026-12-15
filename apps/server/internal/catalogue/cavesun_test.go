/*
===========================================================================

cavesun_test.go - Cave catalogue scoping and rollback

===========================================================================
*/
package catalogue

import (
	"opensro.online/server/internal/game/progression"
	"testing"
)

/*
================
TestCaveSunCatalogue
================
*/
func TestCaveSunCatalogue(t *testing.T) {
	t.Setenv(progression.EnvBetaGrowth, "on")
	t.Setenv(progression.EnvBetaSealRates, "on")
	t.Setenv(progression.EnvLevelCap, "")
	t.Setenv(progression.EnvMaxLevel, "90")
	t.Setenv(progression.EnvSunEventOnly, "off")
	const code = "MOB_TQ_TOMBBUGGHOST_CLON"
	mob := Monster{Level: 91, Country: 3, Grade: "normal", Codename: code, Table: "91/3", Regions: []uint16{23020, 32773}}
	id := func(code string) uint32 {
		if code == "ITEM_CH_SWORD_09_C_RARE" {
			return 1
		}
		return 0
	}
	hasSun := func(rows []DropChance) bool {
		for _, r := range rows {
			if r.ItemID == 1 && r.Chance > 0 {
				return true
			}
		}
		return false
	}
	key := "qinshi/" + code
	file := BuildDropTables([]Monster{mob}, id, Header{})
	if !hasSun(file.Beta.Rare[key]) || hasSun(file.Beta.Rare[mob.Table]) || hasSun(file.Equipment[mob.Table].Rare) {
		t.Fatal("cave Sun must have an isolated table")
	}
	outdoor := mob
	outdoor.Regions = []uint16{23020}
	if hasSun(BuildDropTables([]Monster{outdoor}, id, Header{}).Beta.Rare[key]) {
		t.Fatal("field only")
	}
	t.Setenv(progression.EnvMaxLevel, "100")
	if hasSun(BuildDropTables([]Monster{mob}, id, Header{}).Beta.Rare[key]) {
		t.Fatal("cap 100")
	}
	t.Setenv(progression.EnvMaxLevel, "90")
	t.Setenv(progression.EnvSunEventOnly, "on")
	if hasSun(BuildDropTables([]Monster{mob}, id, Header{}).Beta.Rare[key]) {
		t.Fatal("event only")
	}
}
