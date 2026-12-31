/*
===========================================================================

premium_family_test.go - overlapping package jobs retain time without stacking luck

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"testing"
)

/*
================
TestPremiumFamilyAlchemy
================
*/
func TestPremiumFamilyAlchemy(t *testing.T) {
	for _, order := range [][]uint32{{30114, 31120}, {31120, 30114}, {7092, 31120}} {
		checkPremiumPair(t, order)
	}
}

/*
================
checkPremiumPair
================
*/
func checkPremiumPair(t *testing.T, order []uint32) {
	rt, c := alchemyRuntime()
	deps := rt.deps.(*enterworld.Deps)
	deps.Skills = staticSkillSource{
		7092:  {ID: 7092, Group: 12, AlchemyReinforceBonus: 5, AlchemyStoneBonus: 5},
		30114: {ID: 30114, Group: 856, AlchemyReinforceBonus: 5, AlchemyStoneBonus: 5},
		31120: {ID: 31120, Group: 874, AlchemyReinforceBonus: 5, AlchemyStoneBonus: 10},
		9:     {ID: 9, Group: 44, AlchemyReinforceBonus: 2},
	}
	for _, id := range append(order, 9) {
		if !rt.ApplyCharacterEffect(testDivision, c.Name, id, id, statuseffect.StateActive, true) {
			t.Fatal(id)
		}
	}
	if a, b := rt.alchemyBonuses(testDivision, c); a != 7 || b != 10 {
		t.Fatal(a, b)
	}
	rt.effects.RequestVoluntaryStop(testDivision, c.Name, 31120, 31120)
	if a, b := rt.alchemyBonuses(testDivision, c); a != 7 || b != 5 {
		t.Fatal(a, b)
	}
}
