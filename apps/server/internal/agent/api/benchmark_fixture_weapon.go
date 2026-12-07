/*
===========================================================================

benchmark_fixture_weapon.go - the fixture loadout's wielded weapon

A loadout may name a weapon by codename (the benchmark crowd's Seal of Sun
sword). The fixture puts it in the weapon slot only when the character, at
the loadout's level and stats, passes the game's own equip gate (race,
level, gender, mastery: action.EquipRefusal, injected as
Config.WeaponEquipper because agent/api may not import the game packages).
A weapon the character could not wear is refused, never worn anyway.

The gate checks the requirement bits only: the weapon replaces the slot's
row in place, and the shield slot is left as it is, so a loadout names a
one-handed weapon or a character without a shield.

===========================================================================
*/
package agentapi

import "opensro.online/server/internal/domain"

const (
	// benchmarkWeaponSlot is the equipment weapon socket
	// (inventory.SocketWeapon, slots.go).
	benchmarkWeaponSlot = 6
	// benchmarkFixtureMaxCodename bounds a loadout weapon's codename.
	benchmarkFixtureMaxCodename = 128
	// The fixture's refusal codes for a weapon the character cannot wear and
	// for a character whose inventory was never seeded (creation seeds it).
	benchmarkWeaponRefused     = "WEAPON_REFUSED"
	benchmarkInventoryUnseeded = "INVENTORY_UNSEEDED"
)

/*
================
WeaponEquipper

Builds the weapon-slot row for codename on character, or names the equip
rule that refuses it (an unknown item, not a weapon, or the native
requirement that fails). character carries the loadout's level and stats.
================
*/
type WeaponEquipper func(character *domain.Character, codename string) (row domain.InventoryRow, refusal string)

/*
================
validBenchmarkFixtureWeapon
================
*/
func validBenchmarkFixtureWeapon(weapon string) bool {
	return len(weapon) <= benchmarkFixtureMaxCodename && !containsSpace(weapon)
}

/*
================
containsSpace
================
*/
func containsSpace(text string) bool {
	for _, r := range text {
		if r == ' ' || r == '\t' || r == '\n' || r == '\r' {
			return true
		}
	}
	return false
}

/*
================
API.benchmarkFixtureWeapon

The row the loadout's weapon puts in the weapon slot, judged against the
character as the loadout leaves it. nil with no refusal when the loadout
names no weapon. refusal is the fixture's code, reason the equip rule.
================
*/
func (api *API) benchmarkFixtureWeapon(
	character *domain.Character,
	loadout *benchmarkFixtureLoadout,
) (row *domain.InventoryRow, refusal, reason string) {
	if loadout == nil || loadout.Weapon == "" {
		return nil, "", ""
	}
	if character.MissionInventory == nil {
		return nil, benchmarkInventoryUnseeded, ""
	}
	loaded := benchmarkFixtureLoadedCharacter(character, loadout)
	weapon, reason := api.weaponEquipper(&loaded, loadout.Weapon)
	if reason != "" {
		return nil, benchmarkWeaponRefused, reason
	}
	return &weapon, "", ""
}

/*
================
benchmarkFixtureLoadedCharacter

A copy of the character at the loadout's level and stats, for the equip
gate to judge before anything is applied. The copy is read, never stored.
================
*/
func benchmarkFixtureLoadedCharacter(character *domain.Character, loadout *benchmarkFixtureLoadout) domain.Character {
	loaded := *character
	level, intellect := loadout.Level, loadout.Intellect
	loaded.Level = &level
	loaded.Intellect = &intellect
	if loadout.Strength != 0 {
		strength := loadout.Strength
		loaded.Strength = &strength
	}
	return loaded
}

/*
================
benchmarkFixtureWeaponWorn

The weapon slot already holds the loadout's weapon (or it names none).
================
*/
func benchmarkFixtureWeaponWorn(character *domain.Character, loadout *benchmarkFixtureLoadout) bool {
	if loadout == nil || loadout.Weapon == "" {
		return true
	}
	for _, row := range character.MissionInventory {
		if row.Slot == benchmarkWeaponSlot {
			return row.Codename == loadout.Weapon
		}
	}
	return false
}

/*
================
wearBenchmarkFixtureWeapon

Puts the row in the weapon slot: the slot's current row is replaced, or
the row is added when the slot is empty.
================
*/
func wearBenchmarkFixtureWeapon(character *domain.Character, weapon *domain.InventoryRow) {
	if weapon == nil {
		return
	}
	for index, row := range character.MissionInventory {
		if row.Slot == benchmarkWeaponSlot {
			character.MissionInventory[index] = *weapon
			return
		}
	}
	character.MissionInventory = append(character.MissionInventory, *weapon)
}
