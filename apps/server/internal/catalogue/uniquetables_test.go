/*
===========================================================================

uniquetables_test.go - droptables.json publishes the tables a unique rolls

With SRO_UNIQUE_MAX_LEVEL_LOOT on, every unique rolls its equipment at the
level cap's table, not its own level's. The website reads a unique's
tables by its unique.table key, so that key and its tables must be the
level-cap ones.

===========================================================================
*/
package catalogue

import (
	"testing"

	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// uniqueTablesOwnLevel is a low unique's own level (Tiger Girl's).
	uniqueTablesOwnLevel = 20
	// uniqueTablesCap is the shard level cap the test runs at.
	uniqueTablesCap = "90"
	// uniqueTablesCountry is the Chinese equipment country.
	uniqueTablesCountry = 0
	// uniqueTablesUniqueGrade is a field unique's spawn grade.
	uniqueTablesUniqueGrade = 3
)

/*
================
TestDropTablesPublishTheUniqueTableItRolls

At cap 90 a level-20 unique's key is the level-90 one, and the file holds
that key's equipment, prepass (special) and beta rare tables; with the rule
off the key is the unique's own level.
================
*/
func TestDropTablesPublishTheUniqueTableItRolls(t *testing.T) {
	t.Setenv(progression.EnvUniqueMaxLevelLoot, "on")
	t.Setenv(progression.EnvLevelCap, uniqueTablesCap)
	t.Setenv(progression.EnvBetaGrowth, "on")
	t.Setenv(progression.EnvBetaSealRates, "on")
	level, on, err := action.UniqueTableLevelFromEnv()
	if err != nil || !on {
		t.Fatalf("max-level loot: level %d on %t err %v, want the rule on", level, on, err)
	}
	ref := monster.MonsterRef{Codename: "MOB_TEST_UNIQUE", Level: uniqueTablesOwnLevel, Country: uniqueTablesCountry,
		MonsterType: uniqueTablesUniqueGrade}
	bonus := uniqueBonus(ref, MonsterSource{UniqueTableLevel: level})
	if bonus == nil {
		t.Fatal("no unique bonus for a unique grade")
	}
	key := equipmentTableKey(level, uniqueTablesCountry)
	if bonus.Table != key {
		t.Fatalf("unique table %q, want the level-cap key %q", bonus.Table, key)
	}
	own := equipmentTableKey(uniqueTablesOwnLevel, uniqueTablesCountry)
	general := ref
	general.Codename = "MOB_SIEGE_DUNGEON_MUJIGI_060"
	if table := uniqueBonus(general, MonsterSource{UniqueTableLevel: level}).Table; table != own {
		t.Errorf("a cave general's table %q, want its own %q", table, own)
	}
	monsters := []Monster{{Level: uniqueTablesOwnLevel, Country: uniqueTablesCountry, Table: own, Unique: bonus}}
	itemID := func(codename string) uint32 { return uint32(len(codename)) }
	file := BuildDropTables(monsters, itemID, Header{})
	if len(file.Special[key]) == 0 {
		t.Errorf("no prepass table at %q", key)
	}
	if _, stale := file.Special[own]; stale {
		t.Errorf("prepass table published at the unique's own key %q", own)
	}
	if table, ok := file.Equipment[key]; !ok || len(table.Normal) == 0 || len(table.Rare) == 0 {
		t.Errorf("equipment at %q: %+v, want its normal and rare attempts", key, table)
	}
	if _, ok := file.Equipment[own]; !ok {
		t.Errorf("the monster's own table %q is gone", own)
	}
	if file.Beta == nil || len(file.Beta.Rare[key]) == 0 {
		t.Errorf("no composed rare attempt at %q, which the seal band covers", key)
	}

	t.Setenv(progression.EnvUniqueMaxLevelLoot, "off")
	if level, on, _ := action.UniqueTableLevelFromEnv(); on || level != 0 {
		t.Fatalf("max-level loot off: level %d on %t, want the unique's own level", level, on)
	}
	if bonus := uniqueBonus(ref, MonsterSource{}); bonus.Table != own {
		t.Fatalf("rule off: unique table %q, want its own %q", bonus.Table, own)
	}
}
