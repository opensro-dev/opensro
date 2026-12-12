/*
===========================================================================

hired_buff_test.go - a hired unit takes a player's buff

#6114 (BR-261207-2034-0426): "hired hunters does not get buffed". A hired
caravan hunter is a RuntimeOnly character with no client session. A
targeted buff always reached one; a party aura (a Bard dance, the Cleric
recovery aura) and a buff field never did, because their walks asked
RewardActorPresent, which is true only for a session whose scene is live.

===========================================================================
*/

package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestHiredUnitTakesATargetedBlessing
================
*/
func TestHiredUnitTakesATargetedBlessing(t *testing.T) {
	rt, _, c := concealmentFixture(t, forceBlessingA1)
	hired := nearbyCharacter(rt, c, 21, "hired", 1)
	hired.RuntimeOnly = true
	cast := wire.SkillAction{ActionId: forceBlessingA1, HasTarget: true, TargetGid: enterworld.ObjectIDForCharacter(hired)}.Encode()
	if r := rt.HandleTargetInteract(testDivision, c, cast); r.DiagnosticRefusal != "" || len(r.Frames) == 0 || r.Frames[0].Payload[0] != 1 {
		t.Fatalf("blessing on a hired unit refused: %+v", r)
	}
	if got := linkedHalves(rt, hired.Name, forceBlessingA1); len(got) != 1 || got[0] != 2 {
		t.Fatalf("hired unit's halves %v, want the recipient", got)
	}
}

/*
================
TestHiredUnitJoinsAPartyAura

The live wiring's presence: a session whose scene is live. The hired
unit has none and must still join the caster's party aura.
================
*/
func TestHiredUnitJoinsAPartyAura(t *testing.T) {
	skill := shippedOffense(t, "SKILL_EU_CLERIC_RECOVERYA_GROUP_A_01")
	affordable(&skill)
	p := newSupportPair(t, skill)
	p.m.RuntimeOnly = true
	p.rt.RewardActorPresent = func(_, name string) bool { return name == p.c.Name }
	p.c.CurrentMP = testInt64(50000)
	if r := castSelf(p.rt, p.c, skill.ID); r.DiagnosticRefusal != "" || len(r.Frames) == 0 || r.Frames[0].Payload[0] == 2 {
		t.Fatalf("aura cast refused: %+v", r)
	}
	bardTick(p.rt, p.clock, time.Duration(skill.ActionCastingTimeMs+1)*time.Millisecond)
	for _, effect := range p.rt.effects.Snapshot(testDivision, p.m.Name) {
		if effect.SkillID == skill.ID && !effect.StopRequested {
			return
		}
	}
	t.Fatal("the hired unit never joined the party aura")
}
