/*
===========================================================================

templeentry_test.go - Hole use and gate admission through the public handlers

The packet-preparation seam keeps these admission tests independent of
combat leveldata. Every world allocation, membership, item and keeper write
uses the normal action owner; no source text is inspected or patched.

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

const templeTestHoleSlot = 25

/*
================
templeEntryDeps
================
*/
type templeEntryDeps struct {
	Dependencies
}

/*
================
ReentryPackets
================
*/
func (d templeEntryDeps) ReentryPackets(string, string) ([]enterworld.Packet, bool) {
	return []enterworld.Packet{enterworld.NewPacket(enterworld.OpcodeResetClient, nil)}, true
}

/*
================
templeEntryFixture
================
*/
func templeEntryFixture(t *testing.T, worldID int) (*Runtime, *enterworld.Character, *enterworld.ItemRef, *fakeClock) {
	t.Helper()
	t.Setenv("SRO_FORGOTTEN_WORLD_ENTRY", "on")
	t.Setenv("SRO_CAP110_TEMPLE", "on")
	if err := instance.RegisterPortOnly(instance.TempleDefinitions()); err != nil {
		t.Fatal(err)
	}
	world, _, ok := temple.Entry(worldID)
	if !ok {
		t.Fatal("fixture world")
	}
	c := instanceWorldTestCharacter(21, "HoleOwner")
	c.Level = testInt64(int64(world.MinLevel))
	rt, clock := newInstanceWorldRuntime(t, c)
	ref := &enterworld.ItemRef{
		RefObjID:     60001,
		Codename:     "ITEM_ETC_TELEPORT_HOLE_TEST",
		Country:      3,
		TypeIDs:      [4]int64{3, 3, 12, 7},
		ReqQuadTypes: [4]int64{-1, -1, -1, -1},
		NativeFields: enterworld.NewNativeFields(map[string]float64{
			"canUse":          1,
			"maxStack":        10,
			"itemParam3_2a4":  float64(world.MinLevel),
			"itemParam4_2a8":  float64(world.MaxLevel),
			"itemParam10_2c0": float64(temple.CooldownMs),
		}),
	}
	ref.ParamDescriptions[1] = world.CodeName
	ref.ParamDescriptions[9] = "COOLTIME:0x00000071"
	items := testItems()
	items[ref.Codename] = ref
	rt.deps.(*enterworld.Deps).Items = testCosSource(items)
	rt.deps = templeEntryDeps{Dependencies: rt.deps}
	c.MissionInventory = append(c.MissionInventory, domain.InventoryRow{
		Slot:       templeTestHoleSlot,
		RefObjID:   ref.RefObjID,
		Codename:   ref.Codename,
		StackCount: 2,
		TypeFlags:  ref.TypeFlags(),
	})
	rt.portals = &portalCatalog{questGate: &questGateBuilding{ref: 19076, tid: 0x130, height: 16, radius: 10}}
	rt.questGates.roll = func() float64 { return 0 }
	admitInstanceWorldCharacter(t, rt, c, 1, simulation.ChinaStartProfile())
	return rt, c, ref, clock
}

/*
================
templeUse
================
*/
func templeUse(rt *Runtime, c *enterworld.Character, ref *enterworld.ItemRef) OpResult {
	return rt.HandleItemUse(testDivision, c, wire.NewWriter(3).U8(templeTestHoleSlot).U16(ref.TypeFlags()).Payload())
}

/*
================
templeRaisedGate
================
*/
func templeRaisedGate(t *testing.T, rt *Runtime) questGate {
	t.Helper()
	rt.questGates.mu.Lock()
	defer rt.questGates.mu.Unlock()
	for _, gate := range rt.questGates.byGID {
		if gate.layer.ID != 0 {
			return gate
		}
	}
	t.Fatal("no entry gate")
	return questGate{}
}

/*
================
templeClick
================
*/
func templeClick(rt *Runtime, c *enterworld.Character, gate questGate) OpResult {
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(w *simulation.WorldState) { w.Spawn, w.SpawnSet = gate.spawn, true })
	rt.Selected.Set(testDivision, c.Name, gate.gid)
	return questGateTravel(rt, c, gate.gid, 0)
}

/*
================
TestTempleHoleUseRefusals
================
*/
func TestTempleHoleUseRefusals(t *testing.T) {
	cases := []struct {
		name   string
		world  int
		change func(*Runtime, *enterworld.Character, *enterworld.ItemRef)
		code   uint8
	}{
		{"off", 63, func(_ *Runtime, _ *enterworld.Character, _ *enterworld.ItemRef) {
			t.Setenv("SRO_FORGOTTEN_WORLD_ENTRY", "off")
		}, wire.ErrCodeInvalidRequest},
		{"instance before unknown world", 63, func(_ *Runtime, c *enterworld.Character, ref *enterworld.ItemRef) {
			setCharacterWorld(c, instance.Pack(10, 1))
			ref.ParamDescriptions[1] = "unknown"
		}, templeUseInInstance},
		{"unknown world before level", 63, func(_ *Runtime, c *enterworld.Character, ref *enterworld.ItemRef) {
			ref.ParamDescriptions[1] = "unknown"
			c.Level = testInt64(1)
		}, templeUseWorld},
		{"low level", 63, func(_ *Runtime, c *enterworld.Character, _ *enterworld.ItemRef) { c.Level = testInt64(34) }, templeUseLevel},
		{"high level", 63, func(_ *Runtime, c *enterworld.Character, _ *enterworld.ItemRef) { c.Level = testInt64(51) }, templeUseLevel},
		{"Flame low level", 69, func(_ *Runtime, c *enterworld.Character, _ *enterworld.ItemRef) { c.Level = testInt64(1) }, templeUseLevel},
		{"cooldown", 63, func(rt *Runtime, c *enterworld.Character, _ *enterworld.ItemRef) {
			c.ItemGroupCooldowns = map[uint32]int64{0x71: rt.Now().UnixMilli() + 1}
		}, wire.ErrCodeItemReuseDelay},
		{"all layers occupied", 63, func(rt *Runtime, _ *enterworld.Character, _ *enterworld.ItemRef) {
			definition, _ := instance.Lookup(63)
			for i := uint16(0); i < definition.LayerLimit; i++ {
				openInstanceWorldOrFail(t, rt, definition.ID, 0)
			}
		}, templeUseFull},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rt, c, ref, _ := templeEntryFixture(t, tc.world)
			tc.change(rt, c, ref)
			before := c.Snapshot()
			out := templeUse(rt, c, ref)
			if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, wire.EncodeItemUseError(tc.code)) {
				t.Fatalf("use refusal %+v, want %02x", out.Frames, tc.code)
			}
			if c.MissionInventory[len(c.MissionInventory)-1].StackCount != 2 || len(rt.questGates.byGID) != 0 ||
				c.ItemGroupCooldowns[0x71] != before.ItemGroupCooldowns[0x71] {
				t.Fatal("refusal changed inventory, cooldown or gates")
			}
		})
	}
}

/*
================
TestTempleHoleUseOutsideTownOpensGate

Native: the Hole's only location rule is the instance-world refusal, so a
Hole used in the open world outside a town allocates its layer and raises
its gate like one used in town (v1.188 trace, Forgotten World hole
location finding).
================
*/
func TestTempleHoleUseOutsideTownOpensGate(t *testing.T) {
	rt, c, ref, _ := templeEntryFixture(t, 63)
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(w *simulation.WorldState) { w.Spawn, w.SpawnSet = partySummonFieldPose, true })
	out := templeUse(rt, c, ref)
	replies := 0
	for _, frame := range out.Frames {
		if frame.Opcode == wire.OpItemUseResponse && bytes.Equal(frame.Payload,
			wire.EncodeItemUseSuccess(templeTestHoleSlot, 1, ref.TypeFlags())) {
			replies++
		}
	}
	if replies != 1 {
		t.Fatalf("open-world use: %+v", out.Frames)
	}
	gate := templeRaisedGate(t, rt)
	if gate.ownerID != c.ID || gate.spawn.RegionID != partySummonFieldPose.RegionID {
		t.Fatalf("open-world gate %+v", gate)
	}
	if _, open := rt.Monsters.PopulationLease(testDivision, gate.layer.ID); !open {
		t.Fatal("open-world use did not allocate its layer")
	}
}

/*
================
TestTempleHoleUseAndGateEntry
================
*/
func TestTempleHoleUseAndGateEntry(t *testing.T) {
	// One world per area with the native _RefInstance_World_Start_Pos row
	// its worlds start at (entry finding claim 7.2), written out here rather
	// than read back through temple.Entry: Togui, Flame Mountain (its
	// interior 0x8012 ships since #4890) and the Shipwreck.
	areas := []struct {
		worldID int
		start   temple.StartPosition
	}{
		{63, temple.StartPosition{RegionID: 32484, X: 1063, Y: 693, Z: 1125}},
		{69, temple.StartPosition{RegionID: 0x8012, X: 10897, Y: 165, Z: -6110}},
		{77, temple.StartPosition{RegionID: 29427, X: 264, Y: -770, Z: 1745}},
	}
	for _, area := range areas {
		worldID, start := area.worldID, area.start
		t.Run(templeTestWorldName(worldID), func(t *testing.T) {
			rt, c, ref, clock := templeEntryFixture(t, worldID)
			out := templeUse(rt, c, ref)
			// The use answers one item-use success; the consumed stack's
			// inventory push may follow it, so the reply is found, not indexed.
			replies := 0
			for _, frame := range out.Frames {
				if frame.Opcode == wire.OpItemUseResponse {
					replies++
					if !bytes.Equal(frame.Payload, wire.EncodeItemUseSuccess(templeTestHoleSlot, 1, ref.TypeFlags())) {
						t.Fatalf("item-use reply % x", frame.Payload)
					}
				}
			}
			if replies != 1 || c.MissionInventory[len(c.MissionInventory)-1].StackCount != 1 {
				t.Fatalf("successful use: %d item-use replies, frames %d", replies, len(out.Frames))
			}
			if c.ItemGroupCooldowns[0x71] != clock.NowMs()+temple.CooldownMs {
				t.Fatal("P10 item cooldown missing")
			}
			repeat := templeUse(rt, c, ref)
			if len(repeat.Frames) != 1 || !bytes.Equal(repeat.Frames[0].Payload, wire.EncodeItemUseError(wire.ErrCodeItemReuseDelay)) ||
				c.MissionInventory[len(c.MissionInventory)-1].StackCount != 1 || c.ItemGroupCooldowns[0x71] != clock.NowMs()+temple.CooldownMs {
				t.Fatal("group cooldown did not refuse a second Hole without mutation")
			}
			if len(c.InstanceGroupCooldowns) != 0 {
				t.Fatal("Hole use started the entry keeper")
			}
			gate := templeRaisedGate(t, rt)
			if gate.owner != c.Name || gate.division != testDivision || int(gate.layer.ID.Definition()) != worldID {
				t.Fatalf("gate %+v", gate)
			}
			out = templeClick(rt, c, gate)
			if domain.CharacterWorldInstance(c) != uint32(gate.layer.ID) || c.World.InstanceReturn == nil {
				t.Fatalf("entry failed: %+v", out)
			}
			_, entryStart, placed := temple.Entry(worldID)
			if !placed || entryStart != start {
				t.Fatalf("temple.Entry start %+v, want the native row %+v", entryStart, start)
			}
			pose := rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, clock.NowMs())
			if pose.RegionID != start.RegionID || pose.X != start.X || pose.Y != start.Y || pose.Z != start.Z {
				t.Fatalf("arrival %+v, want %+v", pose, start)
			}
			keeper := c.InstanceGroupCooldowns[temple.Group]
			if keeper.Layer != uint32(gate.layer.ID) || keeper.Allocation == 0 || keeper.ExpiryUnixMs != clock.NowMs()+temple.CooldownMs {
				t.Fatalf("keeper %+v", keeper)
			}
			if rt.ReturnCharacterFromInstance(testDivision, c) != instance.Success {
				t.Fatal("return")
			}
			clock.Advance(time.Minute)
			templeClick(rt, c, gate)
			if c.InstanceGroupCooldowns[temple.Group] != keeper || domain.CharacterWorldInstance(c) != uint32(gate.layer.ID) {
				t.Fatal("same allocation refused or refreshed the keeper")
			}
		})
	}
}

/*
================
templeTestWorldName
================
*/
func templeTestWorldName(id int) string {
	code, _ := temple.CodeName(id)
	return code
}

/*
================
TestShipwreckFrom90AdmitsTheLevelCap

Port-only SRO_SHIPWRECK_FROM_90: off, a level-90 character's 91-100
Shipwreck Hole answers the native level refusal; on, the Hole opens its
gate and the gate admits the character. The 101-110 Shipwreck keeps
refusing a character below 101 either way.
================
*/
func TestShipwreckFrom90AdmitsTheLevelCap(t *testing.T) {
	cases := []struct {
		name    string
		setting string
		world   int
		level   int64
		admits  bool
	}{
		{"off refuses 90", "off", 77, 90, false},
		{"on admits 90", "on", 77, 90, true},
		{"on keeps 89 out", "on", 77, 89, false},
		{"on keeps the upper band", "on", 81, 100, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(temple.EnvShipwreckFrom90, tc.setting)
			rt, c, ref, _ := templeEntryFixture(t, tc.world)
			c.Level = testInt64(tc.level)
			out := templeUse(rt, c, ref)
			if !tc.admits {
				if len(out.Frames) != 1 || !bytes.Equal(out.Frames[0].Payload, wire.EncodeItemUseError(templeUseLevel)) {
					t.Fatalf("use %+v, want the level refusal", out.Frames)
				}
				return
			}
			gate := templeRaisedGate(t, rt)
			templeClick(rt, c, gate)
			if domain.CharacterWorldInstance(c) != uint32(gate.layer.ID) {
				t.Fatal("the gate refused a level-90 character")
			}
		})
	}
}
