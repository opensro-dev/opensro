/*
===========================================================================

siege_dungeon_test.go - the Cave of Discipline's population contract

===========================================================================
*/
package monster

import (
	"encoding/json"
	"testing"

	"opensro.online/server/internal/game/world/siegedungeon"
)

// The v1.188 shard's own counts, and the nests above level 100 the level
// rule holds back on a cap-100 shard.
const (
	caveNests        = 85
	caveHives        = 12
	caveAliveAtOnce  = 6*15 + 6*3
	caveAboveHundred = 24
	caveTestCap      = 100
	caveFirstTestRef = 700000
)

// caveLevels is the level each kind's character row authors.
var caveLevels = map[string]uint8{
	"MOB_EVE_STRONG_KK_YETI_CLON": 60, "MOB_EVE_STRONG_DH_BLINDMON_CLON": 67,
	"MOB_EVE_STRONG_TQ_TOMBSOLDIER_CLON2": 81, "MOB_EVE_STRONG_RM_ANTELOPE_CLON": 82,
	"MOB_EVE_STRONG_RM_WINGTRIBESPEAR": 87, "MOB_EVE_STRONG_TQ_ROYALSOLDIER_CLON2": 88,
	"MOB_EVE_STRONG_TQ_SNAKESLAVE_CLON2": 91, "MOB_EVE_STRONG_TQ_SNAKEMAN_CLON2": 97,
	"MOB_EVE_STRONG_SD_KEISAS": 102, "MOB_EVE_STRONG_SD_SAND_HYENA": 103,
	"MOB_EVE_STRONG_SD_MUMMY_RAGE": 105, "MOB_EVE_STRONG_SD_TELBASTA": 106,
	"MOB_SIEGE_DUNGEON_MUJIGI_060": 60, "MOB_SIEGE_DUNGEON_MUJIGI_065": 65, "MOB_SIEGE_DUNGEON_BATTLEGOLEM_070": 70, "MOB_SIEGE_DUNGEON_BATTLEGOLEM_075": 75,
	"MOB_SIEGE_DUNGEON_TAESE_080": 80, "MOB_SIEGE_DUNGEON_TAESE_085": 85, "MOB_SIEGE_DUNGEON_HYEONGCHEON_090": 90, "MOB_SIEGE_DUNGEON_HYEONGCHEON_095": 95,
	"MOB_SIEGE_DUNGEON_MUJIGI_100": 100, "MOB_SIEGE_DUNGEON_MUJIGI_105": 105,
}

/*
================
caveTemplate

A template holding a reference for every kind the cave places.
================
*/
func caveTemplate() Template {
	refs := make(map[uint32]MonsterRef, len(caveLevels))
	for code, level := range caveLevels {
		id := uint32(caveFirstTestRef + len(refs))
		refs[id] = MonsterRef{RefObjID: id, Codename: code, Level: level, MaxHP: 1000}
	}
	return TemplateFromParts(refs, nil)
}

/*
================
TestAppendSiegeDungeon

Every nest joins the cave's world on a shard that reaches its monsters.
Lower caps hold back the monsters above them and nothing else, and a
caller that names no cap gets the original server's own top level.
================
*/
func TestAppendSiegeDungeon(t *testing.T) {
	for _, test := range []struct {
		cap  int64
		want int
	}{{0, caveNests}, {siegeDungeonServiceLevel, caveNests}, {caveTestCap, caveNests - caveAboveHundred}} {
		template, err := AppendSiegeDungeon(caveTemplate(), true, test.cap)
		if err != nil {
			t.Fatal(err)
		}
		if len(template.Nests) != test.want {
			t.Fatalf("cap %d: %d nests, want %d", test.cap, len(template.Nests), test.want)
		}
		for _, nest := range template.Nests {
			level := int64(template.Refs[nest.RefObjID].Level)
			if nest.WorldCode != siegedungeon.WorldCodeName || nest.RegionID != siegedungeon.Region || test.cap > 0 && level > test.cap {
				t.Fatalf("cap %d: nest %d stands in %s 0x%04X at level %d", test.cap, nest.NestID, nest.WorldCode, nest.RegionID, level)
			}
		}
	}
}

/*
================
TestSiegeDungeonHives

The hive caps are what keeps the cave from filling to its nests' own
counts: six hives of fifteen ordinary monsters and six of three generals.
================
*/
func TestSiegeDungeonHives(t *testing.T) {
	var source struct{ Rows []cap110Nest }
	if err := json.Unmarshal(siegeDungeonPopulation, &source); err != nil {
		t.Fatal(err)
	}
	caps := make(map[string]int)
	total := 0
	for _, row := range source.Rows {
		if _, seen := caps[row.HiveKey]; !seen {
			total += row.HiveMaxCount
		}
		caps[row.HiveKey] = row.HiveMaxCount
	}
	if len(caps) != caveHives || total != caveAliveAtOnce {
		t.Fatalf("%d hives keep %d alive, want %d and %d", len(caps), total, caveHives, caveAliveAtOnce)
	}
}

/*
================
TestAppendSiegeDungeonOffAndIncomplete

Off changes nothing. On with a kind the build did not stage refuses.
================
*/
func TestAppendSiegeDungeonOffAndIncomplete(t *testing.T) {
	if template, err := AppendSiegeDungeon(Template{}, false, caveTestCap); err != nil || len(template.Nests) != 0 {
		t.Fatalf("off: %d nests, %v", len(template.Nests), err)
	}
	if _, err := AppendSiegeDungeon(TemplateFromParts(nil, nil), true, caveTestCap); err == nil {
		t.Fatal("a cave whose kinds were never staged was accepted")
	}
}
