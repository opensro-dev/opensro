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
	"opensro.online/server/internal/transport"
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
		if frame.ObserverGID != taker || simulationFrame(frame).ObserverGID != taker || frame.ObserverOwner != warrior.Name {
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
		if frame.ObserverGID != gid || frame.ObserverOwner != c.Name {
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
	// Character IDs can grow beyond the gap between the player and NPC bases.
	taker.ID, taker.Name = int64(domain.NPCGIDBase-domain.PlayerGIDBase)+1, "Taker"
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
	victim := framesObservedBy(gid, taker.Name, []wire.Frame{{Opcode: wire.OpObjectStateRefresh, Payload: dead}})
	frames := append([]simulation.Frame{{Opcode: wire.OpActionSpeed, Payload: []byte{1}}}, simFrames(victim)...)
	BroadcastObservedFrames(server.Hub, testDivision, 0, enterworld.ObjectIDForCharacter(attacker), MonsterCastFrames(frames))
	edge.expectFrame(t, wire.OpActionSpeed, []byte{1})
	self.expectFrame(t, wire.OpObjectStateRefresh, dead)
	friend.expectFrame(t, wire.OpObjectStateRefresh, dead)
	expectSilenceAll(t, rideScopeSilence, self, friend, edge)
}

/*
================
TestMonsterCastFramesPreserveVictims

The prepared cast must retain both the high player ID and the companion.
================
*/
func TestMonsterCastFramesPreserveVictims(t *testing.T) {
	player, pet := domain.NPCGIDBase+1, domain.COSGIDBase+7
	out := MonsterCastFrames([]simulation.Frame{{Opcode: 1, OnceKey: 9}, {Opcode: 2, ObserverGID: player}, {Opcode: 3, ObserverGID: pet}})
	if len(out) != 3 || out[0].ObserverGID != 0 || out[0].OnceKey != 9 || out[1].ObserverGID != player || out[2].ObserverGID != pet {
		t.Fatalf("audiences %+v", out)
	}
}

/*
================
TestMonsterCastCompanionReleaseOnce

An owner outside the killer's view still gets the release. Repeat with
the companion in the owner's journal, where despawn removes the entry.
================
*/
func TestMonsterCastCompanionReleaseOnce(t *testing.T) {
	const pet = domain.COSGIDBase + 7
	attacker := testCharacter()
	rt, _ := newTestRuntime(attacker, testItems())
	server := wireStartServer(t, rt)
	owner := wireConnect(t, server, testDivision, "Owner")
	viewer := wireConnect(t, server, testDivision, "Viewer")
	edge := wireConnect(t, server, testDivision, "Edge")
	wireObserveCharacter(t, server, edge, attacker)
	release := wire.ObjectDespawn{Gid: pet}.Encode()
	batch := framesObservedBy(pet, "Owner", []wire.Frame{{
		Opcode: wire.OpObjectDespawn, Payload: release, Scope: []domain.ObjectScopeChange{{GID: pet}},
	}})
	cast := MonsterCastFrames(simFrames(batch))
	// Admit the pet into a viewer's scene before testing the release.
	publish := func(client *wireClient) {
		t.Helper()
		session, _ := server.Hub.Session(client.sessionID)
		revision, _ := session.SceneRevision()
		spawn := []transport.Frame{{Opcode: wire.OpSingleObjectSpawn, Payload: []byte{1}}}
		if err := session.PublishSceneObjects(revision, []transport.ObjectScopeChange{{GID: pet, Visible: true}}, spawn); err != nil {
			t.Fatal(err)
		}
		client.expectFrame(t, wire.OpSingleObjectSpawn, spawn[0].Payload)
	}
	for _, held := range []bool{false, true} {
		if held {
			publish(owner)
		}
		publish(viewer)
		BroadcastObservedFrames(server.Hub, testDivision, 0, enterworld.ObjectIDForCharacter(attacker), cast)
		owner.expectFrame(t, wire.OpObjectDespawn, release)
		viewer.expectFrame(t, wire.OpObjectDespawn, release)
	}
	BroadcastObservedFrames(server.Hub, testDivision, owner.sessionID, enterworld.ObjectIDForCharacter(attacker), cast)
	expectSilenceAll(t, rideScopeSilence, owner, viewer, edge)
}
