/*
===========================================================================

victimaudience_test.go - who is sent a struck player's HP and death

A hit's frames normally follow its attacker. The parts that belong to the
struck player follow that player instead: a link can move damage onto a
party member who has never been shown the attacker.

===========================================================================
*/

package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestLinkedShareFollowsItsTaker

Every public frame of a killing share names the taker as its audience.
================
*/
func TestLinkedShareFollowsItsTaker(t *testing.T) {
	rt, c, warrior, now := linkedShareFixture(t, 33, 0)
	*warrior.CurrentHP = 10
	var out playerStruck
	rt.shareLinkedDamageInDoor(playerStrike{division: testDivision, victim: c, now: now},
		combat.Result{Damage: 100, PhysicalDamage: 70, MagicalDamage: 30, ResultFlags: 1}, &out)
	shared := rt.strikeLinkedShares(testDivision, 9001, deathKiller{}, enterworld.SkillRow{ID: 1}, out.linkMoves, now, rt.tickDoors())
	taker := enterworld.ObjectIDForCharacter(warrior)
	if enterworld.CharacterAlive(warrior) || len(shared.Broadcast) == 0 {
		t.Fatal("the share did not kill its taker")
	}
	for i, frame := range shared.Broadcast {
		if frame.ObserverGID != taker || simulationFrame(frame).ObserverGID != taker {
			t.Fatalf("frame %d (0x%04X) follows %d, want the taker %d", i, frame.Opcode, frame.ObserverGID, taker)
		}
	}
}

/*
================
TestDirectDeathFollowsItsVictim

A direct kill's zero baseline and dead state name the victim too: a
bystander can hold the victim without holding its killer.
================
*/
func TestDirectDeathFollowsItsVictim(t *testing.T) {
	rt, clock, c, _ := newCombatTestRuntime(t, 100)
	gid := enterworld.ObjectIDForCharacter(c)
	public, _ := rt.playerStruckFrames(testDivision, c, playerStruck{fatal: true}, clock.NowMs())
	dead := false
	for _, frame := range public {
		if frame.Opcode != simulation.OpVitalsUpdate && frame.Opcode != wire.OpObjectStateRefresh {
			continue
		}
		if frame.ObserverGID != gid {
			t.Fatalf("0x%04X follows %d, want the victim %d", frame.Opcode, frame.ObserverGID, gid)
		}
		dead = dead || frame.Opcode == wire.OpObjectStateRefresh
	}
	if !dead {
		t.Fatal("no dead state")
	}
}

/*
================
TestVictimFramesReachTheVictimsOwnSession

A session never holds its own character as a scene object, so the hub
route names it: the victim and its viewer take the death once each, a
viewer of the attacker alone takes the attacker's frame and no death.
================
*/
func TestVictimFramesReachTheVictimsOwnSession(t *testing.T) {
	attacker := testCharacter()
	rt, _ := newTestRuntime(attacker, testItems())
	taker := attacker.Snapshot()
	taker.ID, taker.Name = 7, "Taker"
	server := wireStartServer(t, rt)
	self := wireConnect(t, server, testDivision, taker.Name)
	session, _ := server.Hub.Session(self.sessionID)
	session.BindCharacter(testDivision, taker.Name, enterworld.ObjectIDForCharacter(taker))
	friend := wireConnect(t, server, testDivision, "sees-taker")
	edge := wireConnect(t, server, testDivision, "sees-attacker-only")
	wireObserveCharacter(t, server, friend, taker)
	wireObserveCharacter(t, server, edge, attacker)

	gid := enterworld.ObjectIDForCharacter(taker)
	dead := wire.ObjectStateRefresh{Gid: gid, StateType: wire.StateChannelLife, Value: wire.LifeStateDead}.Encode()
	BroadcastObservedFrames(server.Hub, testDivision, 0, enterworld.ObjectIDForCharacter(attacker), []wire.Frame{
		{Opcode: wire.OpActionSpeed, Payload: []byte{1}},
		{Opcode: wire.OpObjectStateRefresh, Payload: dead, ObserverGID: gid},
	})
	edge.expectFrame(t, wire.OpActionSpeed, []byte{1})
	self.expectFrame(t, wire.OpObjectStateRefresh, dead)
	friend.expectFrame(t, wire.OpObjectStateRefresh, dead)
	expectSilenceAll(t, rideScopeSilence, self, friend, edge)
}

/*
================
TestMonsterCastFramesKeepAPlayerVictimsAudience

The prepared-cast route keeps a player victim's audience. A companion's
stays with the caster's: its owner is not in the pet's scene journal.
================
*/
func TestMonsterCastFramesKeepAPlayerVictimsAudience(t *testing.T) {
	player, pet := domain.PlayerGIDBase+7, domain.COSGIDBase+7
	out := MonsterCastFrames([]simulation.Frame{{Opcode: 1, OnceKey: 9}, {Opcode: 2, ObserverGID: player}, {Opcode: 3, ObserverGID: pet}})
	if len(out) != 3 || out[0].ObserverGID != 0 || out[0].OnceKey != 9 || out[1].ObserverGID != player || out[2].ObserverGID != 0 {
		t.Fatalf("audiences %+v", out)
	}
}
