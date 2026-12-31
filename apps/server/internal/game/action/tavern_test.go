package action

import (
	"encoding/json"
	"math"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"testing"
)

func TestTavernMenuIconsBeforeFirstPurchase(t *testing.T) {
	rt, _ := merchantFixture(t)
	refs := enterworld.NewTextdataItems(gamedatatest.TextdataDir(t))
	rt.deps.(*enterworld.Deps).Items = refs
	if err := stockTavern(rt.Commerce, refs); err != nil {
		t.Fatal(err)
	}
	rt.prepareCommerceReferences()
	icons := map[uint32]string{}
	for _, frame := range rt.CommerceReferenceSeed() {
		var body struct {
			Items []struct {
				RefObjID uint32
				Icon     string
			}
		}
		if err := json.Unmarshal(frame.Payload, &body); err != nil {
			t.Fatal(err)
		}
		for _, row := range body.Items {
			icons[row.RefObjID] = row.Icon
		}
	}
	for _, dish := range enterworld.TavernMenu {
		if icons[dish.ID] == "" {
			t.Errorf("missing menu icon for %s", dish.Name)
		}
	}
}

func TestTavernMenu(t *testing.T) {
	refs := enterworld.NewTextdataItems(gamedatatest.TextdataDir(t))
	for i, d := range enterworld.TavernMenu {
		rt, c := merchantFixture(t)
		if err := stockTavern(rt.Commerce, refs); err != nil {
			t.Fatal(err)
		}
		rt.NpcRoster[0].NpcTalkStoreGroups[0].Tabs[0].TabID = enterworld.TavernTab
		ref, ok := refs.ItemRefByCodename(enterworld.TavernPrefix + d.Code)
		if !ok || ref.RefObjID != d.ID || ref.TypeIDs[2] != 1 || ref.TypeIDs[3] != int64(1+i/2) || ref.Icon == "" {
			t.Fatal(d)
		}
		rt.deps.(*enterworld.Deps).Items = refs
		before := goldOf(c)
		r := trade(t, rt, c, wire.ItemMoveRequest{MovementType: 8, NpcGID: 17, ShopSlot: uint8(i), Quantity: 1})
		if goldOf(c) != before-d.Price || len(c.MissionInventory) != 2 || c.MissionInventory[1].RefObjID != d.ID {
			t.Fatalf("%v: gold %d frames %d", d, goldOf(c), len(r.Frames))
		}
		hp, mp := int64(10), int64(10)
		c.CurrentHP = &hp
		c.CurrentMP = &mp
		row := c.MissionInventory[1]
		flags := ref.TypeFlags()
		rt.HandleItemUse(testDivision, c, []byte{byte(row.Slot), byte(flags), byte(flags >> 8)})
		if len(c.MissionInventory) != 1 || i < 2 && *c.CurrentHP <= 10 || i >= 2 && *c.CurrentMP <= 10 {
			t.Fatalf("%s not consumed: %v hp=%d mp=%d", d.Code, admittedItemUseFamily(ref), *c.CurrentHP, *c.CurrentMP)
		}
	}
}
func TestWaitressDelivery(t *testing.T) {
	refs := enterworld.NewTextdataItems(gamedatatest.TextdataDir(t))
	rt, c := merchantFixture(t)
	rt.deps.(*enterworld.Deps).Items = refs
	if err := stockTavern(rt.Commerce, refs); err != nil {
		t.Fatal(err)
	}
	npc := &rt.NpcRoster[0]
	npc.ObjectID = enterworld.TavernTab
	npc.Codename = "NPC_TAVERN_BRAM"
	npc.NpcTalkStoreGroups[0].Tabs[0].TabID = enterworld.TavernTab
	seat := func(x float64, sitting bool) {
		rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name), func() simulation.WorldState { return simulation.SeedWorldState(c) }, func(w *simulation.WorldState) {
			w.Sitting = sitting
			w.Spawn = simulation.NormalizeSpawnFrame(simulation.Spawn{RegionID: 0x609c, X: 140 + (x+10)*5/math.Sqrt2, Z: 30 + (x-10)*5/math.Sqrt2, Y: 230})
		})
	}
	before := goldOf(c)
	q := wire.ItemMoveRequest{MovementType: 8, NpcGID: waitressGID, ShopSlot: 3, Quantity: 1}
	seat(-20.82, false)
	trade(t, rt, c, q)
	seat(-35.82, true)
	trade(t, rt, c, q)
	seat(-20.82, true)
	q.Quantity = 2
	trade(t, rt, c, q)
	if goldOf(c) != before {
		t.Fatal("invalid table sale")
	}
	q.Quantity = 1
	trade(t, rt, c, q)
	if goldOf(c) != before {
		t.Fatal("unrequested purchase")
	}
	line := &rt.fleet(testDivision).service
	p := patron{enterworld.ObjectIDForCharacter(c), c.ID, 10}
	seated := map[uint32]patron{p.gid: p}
	now := rt.Now().UnixMilli() - 60000
	line.command(p, 0, now)
	line.step(now, seated)
	line.step(line.trip.Due, seated)
	line.command(p, 5, line.trip.Start)
	line.step(line.trip.Due, seated)
	line.step(rt.Now().UnixMilli(), seated)
	if line.trip.Stage != "pay" {
		t.Fatal(line.trip)
	}
	r := trade(t, rt, c, q)
	trade(t, rt, c, q)
	if line.trip.Stage != "served" || goldOf(c) != before-400 || len(c.MissionInventory) != 2 || c.MissionInventory[1].RefObjID != 61004 || r.Frames[1].Opcode != 12 {
		t.Fatalf("missing tea delivery, %d frames", len(r.Frames))
	}
}
