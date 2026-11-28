/*
===========================================================================

battlearena_busypickup_test.go - pickups refused at the grant while a
Battle Arena fighter is busy

The reference server's player pickup refuses with code 2 when the
recipient its party share chose is busy, and its COS pickup refuses
0x189C when the pet's owner is busy; the item stays on the ground.

===========================================================================
*/
package action

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
)

/*
================
holdArenaBusy

Stands a minimal running Flag match on the runtime with the character
an entered fighter who has begun a take on its one pole, so the Flag
rule holds them busy.
================
*/
func holdArenaBusy(t *testing.T, rt *Runtime, c *enterworld.Character) {
	t.Helper()
	field := battlearena.NewFlagField([]battlearena.PoleSpot{{Owner: battlearena.PoleOwnerNeutral, Flying: true}})
	if _, begun := field.TouchPole(c.ID, 0, 0, true, rt.Now().UnixMilli()); begun != battlearena.TouchBegun {
		t.Fatal("the take did not begin")
	}
	match := &battleArenaMatch{division: testDivision, flag: field, participants: map[int64]*battleArenaParticipant{
		c.ID: {entered: true},
	}}
	if rt.battleArena == nil {
		rt.battleArena = &battleArenaEvent{book: battlearena.NewBook()}
	}
	rt.battleArena.matches.list = append(rt.battleArena.matches.list, match)
	if !rt.battleArenaFlagBusy(testDivision, c) {
		t.Fatal("the fighter is not busy")
	}
}

/*
================
TestPickupRefusedForABusyRecipient

A busy picker's pickup grant answers the refusal with code 2 and leaves
the item where it lies; a free picker takes it.
================
*/
func TestPickupRefusedForABusyRecipient(t *testing.T) {
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	rt.Now = func() time.Time { return time.UnixMilli(1000) }
	item := rt.Ground.Add(testDivision, grounditem.Item{GoldAmount: 50})
	holdArenaBusy(t, rt, c)
	before := goldOf(c)
	result := rt.grantPickup(testDivision, "", c, c, item, rt.handlerDoors())
	if goldOf(c) != before || len(rt.Ground.All(testDivision)) != 1 {
		t.Fatal("a busy recipient was granted the pickup")
	}
	if want := pickupRefusal(wire.ErrCodeInvalidRequest); len(result.Frames) != len(want.Frames) ||
		result.Frames[0].Opcode != want.Frames[0].Opcode || string(result.Frames[0].Payload) != string(want.Frames[0].Payload) {
		t.Fatalf("the busy recipient's pickup answered %+v, want %+v", result.Frames, want.Frames)
	}
}

/*
================
TestCosPickupRefusedWhileTheOwnerIsBusy

A pet's pickup command whose owner is busy answers the 0x9C retry
class (the reference server's 0x189C) and leaves the item lying.
================
*/
func TestCosPickupRefusedWhileTheOwnerIsBusy(t *testing.T) {
	c := testCharacter()
	refs := testCosSource(testItems())
	refs.characters["PET"] = &enterworld.CharacterRef{Codename: "PET", RefObjID: 9, TidWord: 0x21c6, RunSpeed: 100}
	rt, _ := newTestRuntime(c, refs)
	rt.Now = func() time.Time { return time.UnixMilli(1000) }
	gid, _ := enterworld.CosObjectIDForCharacter(c)
	c.ActiveCOS = &enterworld.CharacterCOS{GID: gid, RefObjID: 9, Codename: "PET", CurrentHP: 100, Summoned: true,
		Container: &domain.COSContainer{Capacity: 2}}
	rt.BindPetSession(testDivision, c, 1)
	rt.TickHook()(1000)
	pose := rt.PetPresentation(testDivision, c.Name).World.LiveSpawnAt(1000)
	item := rt.Ground.Add(testDivision, grounditem.Item{GoldAmount: 50, Position: grounditem.Point{
		RegionID: pose.RegionID, X: float32(pose.X), Z: float32(pose.Z)}})
	holdArenaBusy(t, rt, c)
	before := goldOf(c)
	result := rt.handleCosPickupCommand(testDivision, c, wire.CosCommand{Tag: wire.CosCommandPickupTag, CosGid: gid, TargetGid: item.Gid})
	assertCosPickupAck(t, result.Frames, gid, item.Gid, false)
	if goldOf(c) != before || len(rt.Ground.All(testDivision)) != 1 {
		t.Fatal("a busy owner's pet picked the item up")
	}
	if result.Frames[len(result.Frames)-1].Payload[2] != cosPickupRetryBackoff {
		t.Fatalf("the busy owner's pickup answered code %#x, want 0x9C", result.Frames[len(result.Frames)-1].Payload[2])
	}
}
