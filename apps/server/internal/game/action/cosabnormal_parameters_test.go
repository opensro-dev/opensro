/*
===========================================================================

cosabnormal_parameters_test.go - COS combat level and vital projection tests

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/monster"
)

/*
================
TestCosCombatStatsUsesAuthoritativeVehicleLevelAndMaxHP

Verifies that trade transports and riding mounts defend at their CharacterRef
level (e.g. Level 110 for COS_T_BUFFALO_90) and carry their authored MaxHP into
combat stats even when CharacterCOS.Level is zero (such as a restored vehicle),
while attack pets (band 3) preserve their earned CharacterCOS.Level.
================
*/
func TestCosCombatStatsUsesAuthoritativeVehicleLevelAndMaxHP(t *testing.T) {
	transportRef := &enterworld.CharacterRef{
		RefObjID:   24124,
		Codename:   "COS_T_BUFFALO_90",
		TidWord:    uint16(2<<11) | 0x1c6,
		Level:      110,
		MaxHP:      202_598,
		Parameters: monster.MonsterRef{CombatPinned: true},
	}
	transportPet := &domain.CharacterCOS{
		GID:       domain.COSGIDBase + 1,
		RefObjID:  24124,
		Codename:  "COS_T_BUFFALO_90",
		Level:     0, // simulate restored transport without persisted Level
		CurrentHP: 202_598,
		Summoned:  true,
	}
	stats, err := cosCombatStats(transportRef, transportPet, nil, nil)
	if err != nil {
		t.Fatalf("cosCombatStats transport failed: %v", err)
	}
	if stats.Level != 110 {
		t.Fatalf("transport defender level = %d, want 110", stats.Level)
	}
	if stats.MaxHP != 202_598 {
		t.Fatalf("transport MaxHP = %d, want 202598", stats.MaxHP)
	}

	attackPetRef := &enterworld.CharacterRef{
		RefObjID:   2300,
		Codename:   "COS_P_WOLF",
		TidWord:    uint16(3<<11) | 0x1c6,
		Level:      1,
		MaxHP:      500,
		Parameters: monster.MonsterRef{CombatPinned: true, MaxHP: 12_000},
	}
	attackPet := &domain.CharacterCOS{
		GID:       domain.COSGIDBase + 2,
		RefObjID:  2300,
		Codename:  "COS_P_WOLF",
		Level:     72,
		Satiety:   10000,
		CurrentHP: 12_000,
		Summoned:  true,
	}
	petStats, err := cosCombatStats(attackPetRef, attackPet, nil, nil)
	if err != nil {
		t.Fatalf("cosCombatStats attack pet failed: %v", err)
	}
	if petStats.MaxHP != 12_000 {
		t.Fatalf("attack pet MaxHP = %d, want 12000", petStats.MaxHP)
	}
	if petStats.Level != 72 {
		t.Fatalf("attack pet level = %d, want 72", petStats.Level)
	}
}
