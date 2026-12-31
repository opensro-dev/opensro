/*
===========================================================================

itemreuse_test.go - the COOLTIME an item's row declares holds in every family

Quest traps and quest tools (group 0: the clock is the item type's own), and
the Berserk and recovery items that declare one.

===========================================================================
*/
package action

import (
	"bytes"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	reuseTestItem  = "ITEM_TEST_REUSE"
	reuseTestRef   = 900100
	reuseTestMs    = 60000
	reuseFirstSlot = 21
	reuseNextSlot  = 22
)

/*
================
reuseItemFixture

Two stacks of one item type that declares a 60 s COOLTIME in group 0, and
the 0xB5BD answer of a use of either.
================
*/
func reuseItemFixture(t *testing.T, typeIDs [4]int64, fields map[string]float64) (*Runtime, *fakeClock, *enterworld.Character, func(slot byte) []byte) {
	t.Helper()
	c := testCharacter()
	hp := int64(1)
	c.CurrentHP = &hp
	native := map[string]float64{"canUse": 1, "maxStack": 50, "useCooldownDuration528": reuseTestMs}
	for name, value := range fields {
		native[name] = value
	}
	ref := &enterworld.ItemRef{RefObjID: reuseTestRef, Codename: reuseTestItem, TypeIDs: typeIDs, Country: 3,
		RecoveryHP: 20, NativeFields: enterworld.NewNativeFields(native)}
	items := testItems()
	items[reuseTestItem] = ref
	c.MissionInventory = nil
	for _, slot := range []int64{reuseFirstSlot, reuseNextSlot} {
		c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{Slot: slot, RefObjID: reuseTestRef,
			Codename: reuseTestItem, TypeFlags: ref.TypeFlags(), VarianceBits: "0", StackCount: 5})
	}
	rt, clock := newTestRuntime(c, items)
	flags := ref.TypeFlags()
	return rt, clock, c, func(slot byte) []byte {
		t.Helper()
		out := rt.HandleItemUse(testDivision, c, []byte{slot, byte(flags), byte(flags >> 8)})
		answer, ok := findFrame(out.Frames, wire.OpItemUseResponse)
		if !ok {
			t.Fatalf("the use was not answered: %+v", out)
		}
		return answer.Payload
	}
}

/*
================
reuseUnits
================
*/
func reuseUnits(c *enterworld.Character) int64 {
	units := int64(0)
	for _, row := range c.MissionInventory {
		units += row.StackCount
	}
	return units
}

/*
================
TestDeclaredReuseDelayHoldsInEveryFamily

A second use inside the wait is refused with the reuse code and spends
nothing, from the same stack or another; the wait's end allows it again.
================
*/
func TestDeclaredReuseDelayHoldsInEveryFamily(t *testing.T) {
	families := []struct {
		name    string
		typeIDs [4]int64
		fields  map[string]float64
	}{
		{"quest tool", [4]int64{3, 3, 9, 0}, nil},
		{"berserk", [4]int64{3, 3, 1, 8}, map[string]float64{"itemParam1_29c": 1}},
		{"recovery", [4]int64{3, 3, 1, 1}, nil},
	}
	delayed := wire.EncodeItemUseError(wire.ErrCodeItemReuseDelay)
	for _, family := range families {
		t.Run(family.name, func(t *testing.T) {
			rt, clock, c, use := reuseItemFixture(t, family.typeIDs, family.fields)
			rt.UseQuestItem = func(*enterworld.Character, string, simulation.Spawn, int64) ([]wire.Frame, bool) { return nil, true }
			if first := use(reuseFirstSlot); first[0] != 1 {
				t.Fatalf("first use refused: %x", first)
			}
			clock.Advance((reuseTestMs - 1) * time.Millisecond)
			for _, slot := range []byte{reuseFirstSlot, reuseNextSlot} {
				if early := use(slot); !bytes.Equal(early, delayed) {
					t.Errorf("slot %d inside the wait: %x, want %x", slot, early, delayed)
				}
			}
			if units := reuseUnits(c); units != 9 {
				t.Errorf("%d units left, want 9", units)
			}
			clock.Advance(time.Millisecond)
			if again := use(reuseNextSlot); again[0] != 1 {
				t.Errorf("refused after the wait: %x", again)
			}
		})
	}
}

/*
================
TestRefusedQuestToolStartsNoReuse
================
*/
func TestRefusedQuestToolStartsNoReuse(t *testing.T) {
	rt, _, c, use := reuseItemFixture(t, [4]int64{3, 3, 9, 0}, nil)
	admitted := false
	rt.UseQuestItem = func(*enterworld.Character, string, simulation.Spawn, int64) ([]wire.Frame, bool) {
		return nil, admitted
	}
	if refused := use(reuseFirstSlot); refused[0] == 1 || len(c.ItemRefCooldowns) != 0 || reuseUnits(c) != 10 {
		t.Fatalf("refused use: %x, clocks %v, %d units", refused, c.ItemRefCooldowns, reuseUnits(c))
	}
	admitted = true
	if used := use(reuseFirstSlot); used[0] != 1 {
		t.Fatalf("a refused use held the next one: %x", used)
	}
}

/*
================
TestQuestTrapWaitsOutItsReuseDelay

A trap refused by its quest or by another trap close by neither spends the
item nor starts the wait. A placed one holds every stack of its type, also
where nothing stands in the way, until the wait ends.
================
*/
func TestQuestTrapWaitsOutItsReuseDelay(t *testing.T) {
	rt, clock, c, request := statItemFixture(t, enterworld.SkillTimedEffect{})
	ref, _ := rt.deps.ItemReferences().ItemRefByCodename("TEST_STAT_ITEM")
	ref.NativeFields = enterworld.NewNativeFields(map[string]float64{"canUse": 1, "useCooldownDuration528": reuseTestMs})
	c.MissionInventory[0].StackCount = 5
	next := c.MissionInventory[0]
	next.Slot = reuseNextSlot
	c.MissionInventory = append(c.MissionInventory, next)
	skills := rt.deps.(*enterworld.Deps).Skills.(namedItemSkills)
	skill := skills.staticSkillSource[100]
	skill.CastGate = questTrapGate(enterworld.SkillQuestTrap{Present: true, DurationMs: 300000, ScanMs: 300, Radius: 20})
	skills.staticSkillSource[100] = skill
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	rt.Monsters.SetTimeSource(clock.Now)
	if err := rt.admitPopulationSession(testDivision, c.Name, 1); err != nil {
		t.Fatal(err)
	}
	admitted := false
	rt.CanPlaceQuestTrap = func(*enterworld.Character, string) ([]wire.Frame, bool) { return nil, admitted }
	rt.CaptureQuestTrap = func(*enterworld.Character, string, string, func() bool) ([]wire.Frame, bool) { return nil, false }
	place := func(slot byte) []byte {
		t.Helper()
		request[0] = slot
		answer, ok := findFrame(rt.HandleItemUse(testDivision, c, request).Frames, wire.OpItemUseResponse)
		if !ok {
			t.Fatal("the placement was not answered")
		}
		return answer.Payload
	}
	clearTraps := func() {
		for _, object := range rt.SkillObjects.Snapshot() {
			rt.SkillObjects.Remove(object.Spawn.GID)
		}
	}
	unspent := func(when string) {
		t.Helper()
		if len(c.ItemRefCooldowns) != 0 || reuseUnits(c) != 10 {
			t.Fatalf("%s: clocks %v, %d units", when, c.ItemRefCooldowns, reuseUnits(c))
		}
	}
	place(reuseFirstSlot)
	unspent("refused by the quest")

	admitted = true
	if placed := place(reuseFirstSlot); placed[0] != 1 {
		t.Fatalf("placement refused: %x", placed)
	}
	c.ItemRefCooldowns, c.MissionInventory[0].StackCount = nil, 5
	place(reuseFirstSlot)
	unspent("refused by the trap close by")

	clearTraps()
	if placed := place(reuseFirstSlot); placed[0] != 1 {
		t.Fatalf("placement refused: %x", placed)
	}
	clearTraps()
	clock.Advance((reuseTestMs - 1) * time.Millisecond)
	delayed := wire.EncodeItemUseError(wire.ErrCodeItemReuseDelay)
	for _, slot := range []byte{reuseFirstSlot, reuseNextSlot} {
		if early := place(slot); !bytes.Equal(early, delayed) || len(rt.SkillObjects.Snapshot()) != 0 {
			t.Errorf("slot %d inside the wait: %x, want %x", slot, early, delayed)
		}
	}
	if units := reuseUnits(c); units != 9 {
		t.Errorf("%d units left, want 9", units)
	}
	clock.Advance(time.Millisecond)
	if again := place(reuseNextSlot); again[0] != 1 {
		t.Errorf("refused after the wait: %x", again)
	}
}
