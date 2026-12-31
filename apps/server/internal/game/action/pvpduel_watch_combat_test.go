/*
===========================================================================

pvpduel_watch_combat_test.go - a spectator strikes no monster

The review of #6255: the monsters left a spectator be and no player could
reach them, but their own basic attack on a monster was accepted. The
monster branch of the attack validation (monsterTargetRefusal) refuses a
spectator; once the watch ends the same attack lands again.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// spectatorCombatMonsterHP outlasts the one strike the test lands.
const spectatorCombatMonsterHP = 100

/*
================
TestPvpDuelSpectatorStrikesNoMonster
================
*/
func TestPvpDuelSpectatorStrikesNoMonster(t *testing.T) {
	rt, _, c, target := newCombatTestRuntime(t, spectatorCombatMonsterHP)
	rt.InstallPvpDuel(nil)
	owner := bodyEffectSequence.Add(1)
	if !rt.pvpDuelVeil(testDivision, c, owner, 1) {
		t.Fatal("the spectator was not hidden")
	}
	rt.pvpDuel.watchers[c.ID] = &pvpDuelWatcher{id: c.ID, division: testDivision, name: c.Name, match: &pvpDuelMatch{}}
	engage := wire.BasicAttackEngage{TargetGid: target.Gid}.Encode()
	result := rt.HandleTargetInteract(testDivision, c, engage)
	want := offensiveRefusal(pvpDuelSealedRefusal).Frames[0]
	if len(result.Frames) != 1 || result.Frames[0].Opcode != want.Opcode || string(result.Frames[0].Payload) != string(want.Payload) {
		t.Fatalf("the spectator's attack answered %+v, want refused %#x", result.Frames, pvpDuelSealedRefusal)
	}
	rt.pvpDuel.takeWatcher(c.ID)
	rt.pvpDuelUnveil(testDivision, c, owner)
	result = rt.HandleTargetInteract(testDivision, c, engage)
	assertSkillDamageOpen(t, result.Frames, 2, enterworld.ObjectIDForCharacter(c), target.Gid)
}
