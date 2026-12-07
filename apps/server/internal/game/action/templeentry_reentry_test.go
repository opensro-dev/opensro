/*
===========================================================================

templeentry_reentry_test.go - Forgotten World gate re-entry after death

#5921: after dying inside a Forgotten World layer and reviving in town,
the Dimension Hole gate must still stand for its owner and must answer
the click - with entry, or with a refusal that shows its message. This
test drives the whole sequence through the public handlers so a silent
step anywhere in the chain fails here first.

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
)

/*
================
TestTempleGateReentryAfterTownRebirth

Open the Hole, walk in through the gate, die, take the town rebirth,
then click the same gate again. Same-layer re-entry is the native flow
behind the GROUP_INS_GOD keeper, so the second click must move the
character back into the very layer the first click opened.
================
*/
func TestTempleGateReentryAfterTownRebirth(t *testing.T) {
	rt, c, ref, _ := templeEntryFixture(t, 63)
	templeUse(rt, c, ref)
	gate := templeRaisedGate(t, rt)

	templeClick(rt, c, gate)
	if got := instance.ID(domain.CharacterWorldInstance(c)); got != gate.layer.ID {
		t.Fatalf("first gate click landed in %v, want layer %v", got, gate.layer.ID)
	}

	zero := int64(0)
	c.CurrentHP = &zero
	rebirth := rt.HandleLocalRebirth(testDivision, c, []byte{1})
	if len(rebirth.Frames) == 0 {
		t.Fatal("town rebirth answered with no frames")
	}
	if got := domain.CharacterWorldInstance(c); got != domain.DefaultWorldInstance {
		t.Fatalf("town rebirth left the character in %v, want the default world", got)
	}

	// The gate is raised for the layer's whole lifetime and shown only
	// to its owner: after the rebirth it must still be in the owner's
	// world roster, teleport service attached.
	ownerRows := rt.WorldNpcs(testDivision, domain.DefaultWorldInstance)
	found := false
	for _, row := range ownerRows {
		if row.ObjectID == gate.gid {
			found = true
			if row.Teleport == nil {
				t.Fatal("re-entry gate lost its teleport service")
			}
		}
	}
	if !found {
		t.Fatal("gate vanished from the owner's world roster after town rebirth")
	}
	if keeper := c.InstanceGroupCooldowns[temple.Group]; keeper.Layer != uint32(gate.layer.ID) {
		t.Fatalf("keeper after rebirth = %+v, want layer %v", keeper, gate.layer.ID)
	}

	templeClick(rt, c, gate)
	if got := instance.ID(domain.CharacterWorldInstance(c)); got != gate.layer.ID {
		t.Fatalf("post-death gate click landed in %v, want layer %v", got, gate.layer.ID)
	}
}

/*
================
TestTempleGateRepublishedToOwnerAfterRebirth

The publication half of #5921: after the rebirth scene replacement,
the owner's session holds only what the re-entry corpus published -
the gate is not in the corpus (it is a world NPC, not a roster row) -
so the tick's NPC scope pass must deliver its spawn when the owner
stands before it, as the 24-byte teleport-gate row the client picks,
and to no other character.
================
*/
func TestTempleGateRepublishedToOwnerAfterRebirth(t *testing.T) {
	rt, c, ref, _ := templeEntryFixture(t, 63)
	templeUse(rt, c, ref)
	gate := templeRaisedGate(t, rt)
	templeClick(rt, c, gate)

	zero := int64(0)
	c.CurrentHP = &zero
	if out := rt.HandleLocalRebirth(testDivision, c, []byte{1}); len(out.Frames) == 0 {
		t.Fatal("town rebirth answered with no frames")
	}

	roster := rt.WorldNpcs(testDivision, domain.DefaultWorldInstance)
	viewer := simulation.SeedWorldState(c)
	viewer.Spawn, viewer.SpawnSet = gate.spawn, true
	nowMs := rt.Now().UnixMilli()
	// The re-entry corpus published the local player and the static
	// neighbours, never the gate: its gid is absent here on purpose.
	corpus := []uint32{domain.PlayerGIDBase + 1}
	owner := simulation.SessionSnapshot{
		SessionID: "scene-after-rebirth", DivisionID: testDivision,
		CharacterID: c.ID, WorldInstance: domain.DefaultWorldInstance,
		PublishedObjects: corpus, World: viewer, NpcsEnabled: true,
	}
	frames := simulation.NpcScopeFrames(roster, owner, nowMs)
	spawns := 0
	for _, frame := range frames {
		if frame.ScopeGID != gate.gid {
			continue
		}
		spawns++
		if frame.Opcode != wire.OpSingleObjectSpawn || len(frame.Payload) != 24 {
			t.Fatalf("gate spawn = opcode %#x, %d bytes; want the 24-byte gate row", frame.Opcode, len(frame.Payload))
		}
	}
	if spawns != 1 {
		t.Fatalf("owner scope frames after rebirth = %+v, want one gate spawn", frames)
	}

	stranger := owner
	stranger.SessionID = "scene-stranger"
	stranger.CharacterID = c.ID + 1
	for _, frame := range simulation.NpcScopeFrames(roster, stranger, nowMs) {
		if frame.ScopeGID == gate.gid {
			t.Fatal("gate spawn leaked to a character who did not open the Hole")
		}
	}
}
