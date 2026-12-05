/*
===========================================================================

templeentry_gate_test.go - native refusal order, allocation reuse and expiry

===========================================================================
*/
package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
)

/*
================
assertTempleGateRefusal
================
*/
func assertTempleGateRefusal(t *testing.T, rt *Runtime, c *enterworld.Character, gate questGate, code uint8) {
	t.Helper()
	before := c.InstanceGroupCooldowns[temple.Group]
	out := templeClick(rt, c, gate)
	if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, portalFailure(code).Frames[0].Payload) {
		t.Fatalf("gate refusal %+v, want %02x", out.Frames, code)
	}
	if domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance || c.InstanceGroupCooldowns[temple.Group] != before {
		t.Fatal("refused gate moved or charged the character")
	}
}

/*
================
TestTempleGateRefusalsInNativeOrder

Start with every condition failing, then remove failures from the front.
Job suits and PvP capes share slot eight, so swap the suit to a cape
when proving the level/ride/trade checks precede the cape check.
================
*/
func TestTempleGateRefusalsInNativeOrder(t *testing.T) {
	rt, c, ref, clock := templeEntryFixture(t, 63)
	templeUse(rt, c, ref)
	gate := templeRaisedGate(t, rt)
	items := rt.deps.ItemReferences().(cosTestItemSource).staticItemSource
	job := &enterworld.ItemRef{RefObjID: 60002, Codename: "ENTRY_JOB", TypeIDs: [4]int64{3, 1, 7, 1}}
	cape := &enterworld.ItemRef{RefObjID: 60003, Codename: "ENTRY_CAPE", TypeIDs: [4]int64{3, 1, 7, 5},
		NativeFields: enterworld.NewNativeFields(map[string]float64{freeBattleGroupField: 1})}
	items[job.Codename], items[cape.Codename] = job, cape
	c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{Slot: domain.JobSuitSlot,
		RefObjID: job.RefObjID, Codename: job.Codename, TypeFlags: job.TypeFlags(), StackCount: 1})
	c.Level = testInt64(1)
	c.ActiveCOS = &enterworld.CharacterCOS{GID: 70001, RefObjID: 3914, Codename: "COS_T_DHORSE3",
		Summoned: true, Mounted: true, CurrentHP: 100}
	c.InstanceGroupCooldowns = map[string]domain.InstanceGroupCooldown{temple.Group: {
		Layer: uint32(gate.layer.ID), Allocation: rt.instanceAllocation(testDivision, gate.layer) ^ 1,
		ExpiryUnixMs: clock.NowMs() + temple.CooldownMs,
	}}
	const firstGuestGID = 80001
	for i := uint32(0); i < 4; i++ {
		if status := rt.Monsters.AdmitPopulationPC(testDivision, gate.layer, firstGuestGID+i, false); status != instance.Success {
			t.Fatal(status)
		}
	}
	assertTempleGateRefusal(t, rt, c, gate, templeEnterFull)
	for i := uint32(0); i < 4; i++ {
		rt.Monsters.LeavePopulationPC(testDivision, gate.layer, firstGuestGID+i)
	}
	assertTempleGateRefusal(t, rt, c, gate, templeEnterOutfit)
	row := &c.MissionInventory[len(c.MissionInventory)-1]
	row.RefObjID, row.Codename, row.TypeFlags = cape.RefObjID, cape.Codename, cape.TypeFlags()
	assertTempleGateRefusal(t, rt, c, gate, templeEnterLevel)
	c.Level = testInt64(35)
	assertTempleGateRefusal(t, rt, c, gate, templeEnterRide)
	c.ActiveCOS.Mounted = false
	assertTempleGateRefusal(t, rt, c, gate, templeEnterTrade)
	c.ActiveCOS.Summoned = false
	assertTempleGateRefusal(t, rt, c, gate, templeEnterOutfit)
	c.MissionInventory = c.MissionInventory[:len(c.MissionInventory)-1]
	assertTempleGateRefusal(t, rt, c, gate, templeEnterCooldown)
	c.InstanceGroupCooldowns[temple.Group] = domain.InstanceGroupCooldown{}
	templeClick(rt, c, gate)
	if domain.CharacterWorldInstance(c) != uint32(gate.layer.ID) {
		t.Fatal("qualified character did not enter")
	}
}

/*
================
TestTempleEntryDifferentAllocationAndRestart

The persisted keeper is copied into a new runtime, not a process-local
lease generation. A reused packed ID cannot become the old allocation.
================
*/
func TestTempleEntryDifferentAllocationAndRestart(t *testing.T) {
	rt, c, ref, _ := templeEntryFixture(t, 63)
	templeUse(rt, c, ref)
	gate := templeRaisedGate(t, rt)
	templeClick(rt, c, gate)
	keeper := c.InstanceGroupCooldowns[temple.Group]
	if rt.ReturnCharacterFromInstance(testDivision, c) != instance.Success {
		t.Fatal("return")
	}
	// A concurrent layer, even in the same world, is a different destination.
	other := openInstanceWorldOrFail(t, rt, 63, 0)
	otherGate := gate
	otherGate.layer = other
	if got := rt.templeGateRefusal(testDivision, c, otherGate, rt.Now().UnixMilli()); got != templeEnterCooldown {
		t.Fatalf("different layer = %02x", got)
	}
	rt.CloseInstanceWorld(testDivision, gate.layer)
	if _, exists := rt.questGates.byGID[gate.gid]; exists {
		t.Fatal("closed allocation retained gate")
	}
	c.ItemGroupCooldowns = nil
	templeUse(rt, c, ref)
	reused := templeRaisedGate(t, rt)
	if reused.layer.ID != gate.layer.ID || rt.instanceAllocation(testDivision, reused.layer) == keeper.Allocation {
		t.Fatal("fixture did not reuse the slot with a fresh allocation")
	}
	assertTempleGateRefusal(t, rt, c, reused, templeEnterCooldown)

	restarted, restored, hole, clock := templeEntryFixture(t, 63)
	restored.InstanceGroupCooldowns = map[string]domain.InstanceGroupCooldown{temple.Group: keeper}
	templeUse(restarted, restored, hole)
	fresh := templeRaisedGate(t, restarted)
	if fresh.layer.ID != gate.layer.ID {
		t.Fatal("restart fixture must choose the same packed slot")
	}
	assertTempleGateRefusal(t, restarted, restored, fresh, templeEnterCooldown)
	clock.Advance(time.Duration(temple.CooldownMs) * time.Millisecond)
	restarted.CloseInstanceWorld(testDivision, fresh.layer)
	restored.ItemGroupCooldowns = nil
	templeUse(restarted, restored, hole)
	fresh = templeRaisedGate(t, restarted)
	templeClick(restarted, restored, fresh)
	if domain.CharacterWorldInstance(restored) != uint32(fresh.layer.ID) || restored.InstanceGroupCooldowns[temple.Group].Allocation == keeper.Allocation {
		t.Fatal("expired keeper prevented a new allocation")
	}
}

/*
================
TestTempleEntryKeeperFollowsTheCooldownSetting

Port-only SRO_FORGOTTEN_WORLD_COOLDOWN_MINUTES (#5690): a named length
replaces the native 300 minutes in the keeper a successful entry
stamps; the Hole rows carry the same length from the build.
================
*/
func TestTempleEntryKeeperFollowsTheCooldownSetting(t *testing.T) {
	t.Setenv(temple.EnvCooldownMinutes, "30")
	rt, c, ref, clock := templeEntryFixture(t, 63)
	templeUse(rt, c, ref)
	gate := templeRaisedGate(t, rt)
	templeClick(rt, c, gate)
	if got := c.InstanceGroupCooldowns[temple.Group].ExpiryUnixMs; got != clock.NowMs()+30*60*1000 {
		t.Fatalf("keeper expiry %d, want %d", got, clock.NowMs()+30*60*1000)
	}
}

/*
================
TestTempleEntryGateIsOwnerOnly
================
*/
func TestTempleEntryGateIsOwnerOnly(t *testing.T) {
	rt, owner, ref, _ := templeEntryFixture(t, 63)
	templeUse(rt, owner, ref)
	gate := templeRaisedGate(t, rt)
	visitor := instanceWorldTestCharacter(22, "Visitor")
	visitor.Level = testInt64(35)
	deps := rt.deps.(templeEntryDeps).Dependencies.(*enterworld.Deps)
	deps.Characters = enterworld.StaticCharacterSource{testDivision: {owner, visitor}}
	admitInstanceWorldCharacter(t, rt, visitor, 2, gate.spawn)
	// Native: an eligible party-free visitor cannot learn the gate through
	// publication and cannot select or enter it by forged gid (gate access
	// finding: the gate admits only the character who used the Hole).
	roster := rt.QuestGateNpcs(testDivision, domain.DefaultWorldInstance)
	for _, c := range []*enterworld.Character{owner, visitor} {
		frames := simulation.NpcScopeFrames(roster, simulation.SessionSnapshot{
			CharacterID: c.ID, NpcsEnabled: true, PublishedObjects: []uint32{},
			World: simulation.WorldState{Spawn: gate.spawn, SpawnSet: true},
		}, rt.Now().UnixMilli())
		want := 0
		if c == owner {
			want = 1
		}
		if len(frames) != want || want != 0 && (frames[0].ScopeGID != gate.gid || !frames[0].ScopeVisible) {
			t.Fatalf("%s publication %+v", c.Name, frames)
		}
	}
	rt.Selected.Clear(testDivision, visitor.Name)
	out := rt.HandleObjectSelect(testDivision, visitor, wire.NewWriter(4).U32(gate.gid).Payload())
	unknown := rt.HandleObjectSelect(testDivision, visitor, wire.NewWriter(4).U32(gate.gid+1).Payload())
	if len(out.Frames) != 1 || len(unknown.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, unknown.Frames[0].Payload) {
		t.Fatal("non-owner select did not refuse like an unknown gid")
	}
	if _, selected := rt.Selected.Get(testDivision, visitor.Name); selected {
		t.Fatal("private gate became the visitor's selection")
	}
	// Native (claim 3): the gate runs its access rule first, so a use by
	// another character is the access refusal 0x1C2F; it is not moved.
	assertTempleGateRefusal(t, rt, visitor, gate, errCodeGateNoRight)
	rt.Selected.Clear(testDivision, visitor.Name)
	forged := rt.HandlePortal(testDivision, visitor, wire.NewWriter(6).U32(gate.gid).U8(gateInstanceTravel).U8(0).Payload())
	if len(forged.Frames) != 1 || !bytes.Equal(forged.Frames[0].Payload, portalFailure(errCodeGateNoRight).Frames[0].Payload) {
		t.Fatalf("forged use %+v, want the access refusal", forged.Frames)
	}
	if domain.CharacterWorldInstance(visitor) != domain.DefaultWorldInstance {
		t.Fatal("the refused use moved the visitor")
	}
	if got := rt.templeGateRefusal(testDivision, visitor, gate, rt.Now().UnixMilli()); got != errCodeGateNoRight {
		t.Fatalf("direct gate admission answered %02x, want the access refusal", got)
	}
	templeClick(rt, owner, gate)
	if domain.CharacterWorldInstance(owner) != uint32(gate.layer.ID) {
		t.Fatal("owner without a party could not enter")
	}
}

/*
================
TestTempleEntryLifetimeAndGateRemoval
================
*/
func TestTempleEntryLifetimeAndGateRemoval(t *testing.T) {
	rt, c, ref, clock := templeEntryFixture(t, 63)
	templeUse(rt, c, ref)
	gate := templeRaisedGate(t, rt)
	templeClick(rt, c, gate)
	clock.Advance(time.Duration(temple.DurationMs) * time.Millisecond)
	rt.tickInstanceWorlds(clock.NowMs())
	if domain.CharacterWorldInstance(c) != domain.DefaultWorldInstance || c.World.InstanceReturn != nil || len(rt.questGates.byGID) != 0 {
		t.Fatal("deadline did not evacuate and remove gate")
	}
	if _, open := rt.Monsters.PopulationLease(testDivision, gate.layer.ID); open {
		t.Fatal("deadline retained layer")
	}
	if !templeOwnerDespawnQueued(rt, c.ID, gate.gid) {
		t.Fatal("removed gate was not despawned for its owner")
	}
}

/*
================
templeOwnerDespawnQueued

Whether the owner's private batch carries the removed gate's object
despawn: the gate stands in the persistent world, where the scope pass
alone never retires an object that left its roster.
================
*/
func templeOwnerDespawnQueued(rt *Runtime, ownerID int64, gid uint32) bool {
	rt.monsterLegRecipientsMu.Lock()
	defer rt.monsterLegRecipientsMu.Unlock()
	want := wire.ObjectDespawn{Gid: gid}.Encode()
	for _, batch := range rt.monsterLegRecipients {
		if batch.OnlyCharacterID != ownerID {
			continue
		}
		for _, frame := range batch.Frames {
			if frame.Opcode == wire.OpObjectDespawn && bytes.Equal(frame.Payload, want) {
				return true
			}
		}
	}
	return false
}

/*
================
TestTempleEntryEmptyRemain
================
*/
func TestTempleEntryEmptyRemain(t *testing.T) {
	for _, entered := range []bool{false, true} {
		rt, c, ref, clock := templeEntryFixture(t, 63)
		templeUse(rt, c, ref)
		gate := templeRaisedGate(t, rt)
		if entered {
			templeClick(rt, c, gate)
			clock.Advance(time.Minute)
			if rt.ReturnCharacterFromInstance(testDivision, c) != instance.Success {
				t.Fatal("return")
			}
		}
		clock.Advance(time.Duration(temple.EmptyRemainMs-1) * time.Millisecond)
		rt.tickInstanceWorlds(clock.NowMs())
		if _, open := rt.Monsters.PopulationLease(testDivision, gate.layer.ID); !open {
			t.Fatal("empty layer closed early")
		}
		clock.Advance(time.Millisecond)
		rt.tickInstanceWorlds(clock.NowMs())
		if _, open := rt.Monsters.PopulationLease(testDivision, gate.layer.ID); open || len(rt.questGates.byGID) != 0 {
			t.Fatal("empty-remain did not release layer and gate")
		}
	}
}

/*
================
TestTempleEntryFailedRelocationKeepsKeeper
================
*/
func TestTempleEntryFailedRelocationKeepsKeeper(t *testing.T) {
	for _, existing := range []bool{false, true} {
		rt, c, ref, clock := templeEntryFixture(t, 63)
		templeUse(rt, c, ref)
		gate := templeRaisedGate(t, rt)
		if existing {
			c.InstanceGroupCooldowns = map[string]domain.InstanceGroupCooldown{temple.Group: {
				Layer: uint32(gate.layer.ID), Allocation: 123, ExpiryUnixMs: clock.NowMs() - 1,
			}}
		}
		rt.deps = portalRejectEntry{Dependencies: rt.deps}
		assertTempleGateRefusal(t, rt, c, gate, errCodeGateMoveFailed)
		if c.World.InstanceReturn != nil || !existing && c.InstanceGroupCooldowns != nil {
			t.Fatal("failed transfer left an anchor or a new keeper map")
		}
	}
}
