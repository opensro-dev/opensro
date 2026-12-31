/*
===========================================================================

hired_resurrection_test.go - a hired unit takes a player's resurrection

#6114 (BR-261207-2022-EEC7): "hired hunters are all dead and they dont
accept res". A hired caravan hunter is a RuntimeOnly character in the
hirer's party, built at the server's level cap (wiring_caravanactors.go),
and the caravan hook answers yes for it (ServerActorAcceptResurrection).
Every resurrection rank caps the level it revives (ResuMaxLevel): the
best Chinese rank stops at 99, so at the default cap of 100 no Chinese
player could revive one. The cap still holds for players
(skillrecovery_test.go, its 0x3012 case).

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestHiredUnitAcceptsATargetedResurrection
================
*/
func TestHiredUnitAcceptsATargetedResurrection(t *testing.T) {
	skill := shippedOffense(t, "SKILL_EU_CLERIC_REBIRTHA_SPECIAL_A_01")
	affordable(&skill)
	p := newSupportPair(t, skill)
	hired := p.m
	hired.RuntimeOnly = true
	hired.Level = testInt64(int64(skill.Abnormal.ResuMaxLevel) + 40)
	*hired.CurrentHP = 0
	r, _ := p.castReleased(t, skill, wire.SkillAction{ActionId: skill.ID, HasTarget: true, TargetGid: enterworld.ObjectIDForCharacter(hired)})
	if !p.rt.resurrections.pending(testDivision, hired.Name, p.clock.NowMs()) {
		t.Fatalf("no resurrection offer for the dead hired unit: cast %+v", r)
	}
	if !p.rt.ServerActorAcceptResurrection(testDivision, hired.Name, p.clock.NowMs()) {
		t.Fatal("the hired unit's yes was refused")
	}
	if !enterworld.CharacterAlive(hired) {
		t.Fatal("the hired unit is still dead after accepting")
	}
}
