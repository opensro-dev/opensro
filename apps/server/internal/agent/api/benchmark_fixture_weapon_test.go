package agentapi

import (
	"net/http"
	"testing"

	"opensro.online/server/internal/domain"
)

// fixtureSword is the weapon the fake equipper grants, and fixtureSwordLevel
// the level it requires.
const (
	fixtureSword      = "ITEM_CH_SWORD_05_C_RARE"
	fixtureSwordLevel = 32
)

/*
================
levelGatedEquipper

A WeaponEquipper that grants fixtureSword at fixtureSwordLevel or higher,
recording the level it judged, as the game's equip gate would.
================
*/
func levelGatedEquipper(judged *int64) WeaponEquipper {
	return func(character *domain.Character, codename string) (domain.InventoryRow, string) {
		*judged = *character.Level
		if codename != fixtureSword {
			return domain.InventoryRow{}, "unknownItem"
		}
		if *character.Level < fixtureSwordLevel {
			return domain.InventoryRow{}, "levelRequirement"
		}
		return domain.InventoryRow{Slot: benchmarkWeaponSlot, Codename: codename, StackCount: 1}, ""
	}
}

/*
================
weaponFixture

A fixture API with the weapon equipper and one created character whose
inventory holds its starter sword in the weapon slot.
================
*/
func weaponFixture(t *testing.T, equipper WeaponEquipper) (http.Handler, *domain.Character, func(func())) {
	t.Helper()
	api, authority := newTestAPI(t)
	api.benchmarkFixtureControl = true
	api.skill = testSkills
	api.levelCap = testLevelCap
	api.weaponEquipper = equipper
	handler := authenticatedHandler(t, api, testAccount)
	postJSON(t, handler, "/character/create", createBody("FixtureHero"))
	character := authority.Characters().CharactersForDivision(testDivision)[0]
	authority.MutateCharacter(character, "seed starter sword", func() {
		character.MissionInventory = []domain.InventoryRow{{Slot: benchmarkWeaponSlot, Codename: "ITEM_CH_SWORD_01_A_DEF"}}
	})
	read := func(check func()) {
		authority.ReadCharacters(testDivision, func([]*domain.Character) { check() })
	}
	return handler, character, read
}

/*
================
weaponRequest
================
*/
func weaponRequest(level int64, weapon string) map[string]any {
	body := benchmarkFixtureRequest("FixtureHero")
	body["loadout"] = map[string]any{"level": level, "intellect": 109, "skills": []uint32{114}, "weapon": weapon}
	return body
}

func TestBenchmarkFixtureLoadoutWieldsAQualifiedWeapon(t *testing.T) {
	judged := int64(0)
	handler, character, read := weaponFixture(t, levelGatedEquipper(&judged))

	recorder, response := postBenchmarkFixtureReset(t, handler, weaponRequest(40, fixtureSword))
	if recorder.Code != http.StatusOK || response["outcome"] != "reset" {
		t.Fatalf("weapon reset = %d %#v", recorder.Code, response)
	}
	if judged != 40 {
		t.Fatalf("the gate judged level %d, want the loadout's 40", judged)
	}
	read(func() {
		if len(character.MissionInventory) != 1 || character.MissionInventory[0].Codename != fixtureSword {
			t.Fatalf("inventory = %#v, want the starter sword replaced by %s", character.MissionInventory, fixtureSword)
		}
	})
	if recorder, response = postBenchmarkFixtureReset(t, handler, weaponRequest(40, fixtureSword)); recorder.Code != http.StatusOK ||
		response["outcome"] != "already-reset" {
		t.Fatalf("repeat = %d %#v, want already-reset", recorder.Code, response)
	}
}

func TestBenchmarkFixtureLoadoutRefusesAWeaponTheCharacterCannotWear(t *testing.T) {
	judged := int64(0)
	handler, character, read := weaponFixture(t, levelGatedEquipper(&judged))

	recorder, response := postBenchmarkFixtureReset(t, handler, weaponRequest(fixtureSwordLevel-1, fixtureSword))
	if recorder.Code != http.StatusConflict || response["code"] != benchmarkWeaponRefused || response["reason"] != "levelRequirement" {
		t.Fatalf("under-level weapon = %d %#v, want 409 %s levelRequirement", recorder.Code, response, benchmarkWeaponRefused)
	}
	read(func() {
		if character.MissionInventory[0].Codename != "ITEM_CH_SWORD_01_A_DEF" ||
			(character.Level != nil && *character.Level == fixtureSwordLevel-1) {
			t.Fatalf("a refused loadout changed the character: level %v, inventory %#v", character.Level, character.MissionInventory)
		}
	})
}

func TestBenchmarkFixtureLoadoutWeaponNeedsAnEquipperAndASeededInventory(t *testing.T) {
	handler, _, _ := weaponFixture(t, nil)
	if recorder, _ := postBenchmarkFixtureReset(t, handler, weaponRequest(40, fixtureSword)); recorder.Code != http.StatusBadRequest {
		t.Fatalf("no equipper = %d, want 400", recorder.Code)
	}
	if recorder, _ := postBenchmarkFixtureReset(t, handler, weaponRequest(40, "ITEM CH SWORD")); recorder.Code != http.StatusBadRequest {
		t.Fatalf("codename with spaces = %d, want 400", recorder.Code)
	}

	judged := int64(0)
	api, authority := newTestAPI(t)
	api.benchmarkFixtureControl, api.skill, api.levelCap = true, testSkills, testLevelCap
	api.weaponEquipper = levelGatedEquipper(&judged)
	unseeded := authenticatedHandler(t, api, testAccount)
	postJSON(t, unseeded, "/character/create", createBody("FixtureHero"))
	if character := authority.Characters().CharactersForDivision(testDivision)[0]; character.MissionInventory != nil {
		t.Skip("the test store seeds a starter inventory at creation")
	}
	recorder, response := postBenchmarkFixtureReset(t, unseeded, weaponRequest(40, fixtureSword))
	if recorder.Code != http.StatusConflict || response["code"] != benchmarkInventoryUnseeded {
		t.Fatalf("unseeded inventory = %d %#v, want 409 %s", recorder.Code, response, benchmarkInventoryUnseeded)
	}
}
