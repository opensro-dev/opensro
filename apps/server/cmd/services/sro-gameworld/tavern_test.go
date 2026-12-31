package main

import (
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"testing"
)

func TestTavernResidents(t *testing.T) {
	r := simulation.LoadNpcWorldRoster(gamedatatest.TextdataDir(t))
	v := movement.NewAuthorityValidator(gamedatatest.WorldAuthorityDir(t))
	all := tavernRoster(r)
	if len(all) != len(r)+3 {
		t.Fatal("missing tavern staff")
	}
	for _, npc := range all[len(r):] {
		p := npc.Spawn
		h, ok := v.WalkableSpawnHeightAt(p.RegionID, p.X, p.Y, p.Z)
		t.Log(npc.Name, h, ok)
		if !ok || h > p.Y || p.Y != map[uint32]float64{289601: 230, 289602: 234.3, 289603: 230}[npc.ObjectID] || npc.TalkFlags&simulation.NpcTalkFlagTalk == 0 || (npc.TalkFlags&simulation.NpcTalkFlagShop != 0) != (npc.ObjectID == 289601) {
			t.Fatalf("invalid placement %v", npc.Name)
		}
		for _, old := range r {
			if old.ObjectID == npc.ObjectID {
				t.Fatal("duplicate id")
			}
		}
	}
}
