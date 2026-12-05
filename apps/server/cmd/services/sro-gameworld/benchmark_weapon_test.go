package main

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// The benchmark crowd's weapon: the fifth-degree Chinese
// Seal of Sun sword (_C_RARE), level 32 (itemdata ReqLevel1), Chinese only.
const (
	crowdSword      = "ITEM_CH_SWORD_05_C_RARE"
	crowdSwordLevel = 32
)

/*
================
benchmarkWeaponCharacter
================
*/
func benchmarkWeaponCharacter(model string, level int64) *domain.Character {
	gender, stat := int64(1), int64(20)
	return &domain.Character{
		Name: "crowdPeer", ModelCodename: model, Gender: &gender,
		Level: &level, MaxLevel: &level, Strength: &stat, Intellect: &stat,
	}
}

// The fixture's weapon goes through the game's own equip gate on the
// shipped itemdata: the crowd's sun sword is worn by a Chinese character
// at its level, and refused one level below or for a European character.
func TestBenchmarkWeaponHoldsTheShippedEquipRequirements(t *testing.T) {
	items := enterworld.NewTextdataItems(gamedatatest.TextdataDir(t))

	row, refusal := benchmarkWeapon(items, benchmarkWeaponCharacter("CHAR_CH_MAN_ADVENTURER", crowdSwordLevel), crowdSword)
	if refusal != "" || row.Slot != 6 || row.Codename != crowdSword || row.RefObjID == 0 || row.Durability < 1 {
		t.Fatalf("level-%d Chinese peer: row %#v refusal %q, want the sword in slot 6", crowdSwordLevel, row, refusal)
	}
	if _, refusal = benchmarkWeapon(items, benchmarkWeaponCharacter("CHAR_CH_MAN_ADVENTURER", crowdSwordLevel-1), crowdSword); refusal != "levelRequirement" {
		t.Fatalf("one level short: refusal %q, want levelRequirement", refusal)
	}
	if _, refusal = benchmarkWeapon(items, benchmarkWeaponCharacter("CHAR_EU_MAN_NOBLE", 40), crowdSword); refusal != "countryMismatch" {
		t.Fatalf("European peer: refusal %q, want countryMismatch", refusal)
	}
	if _, refusal = benchmarkWeapon(items, benchmarkWeaponCharacter("CHAR_CH_MAN_ADVENTURER", 40), "ITEM_CH_M_CLOTHES_01_BA_A"); refusal != "notWeapon" {
		t.Fatalf("a garment: refusal %q, want notWeapon", refusal)
	}
}
