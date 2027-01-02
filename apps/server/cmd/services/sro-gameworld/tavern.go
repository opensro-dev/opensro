// Port-only riverside tavern. Keep the existing actor references and
// animations, but give each resident a separate identity and talk service.
package main

import (
	"math"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/simulation"
)

func tavernRoster(roster []simulation.NpcDef) []simulation.NpcDef {
	for _, seat := range []struct {
		gid, ref   uint32
		name, code string
		x, y, z    float64
	}{
		{289601, 7508, "Barman Bram", "TAVERN_BRAM", -29, 230, -24.8},
		{289603, 2011, "Harbourmaster Lin", "TAVERN_LIN", 21, 230, 8},
		{289602, 5907, "Courtesan Kali", "TAVERN_KALI", 39, 234.3, -19},
	} {
		for _, actor := range roster {
			if actor.RefObjID != seat.ref {
				continue
			}
			roster = append(roster, simulation.NpcDef{
				ObjectID: seat.gid, RefObjID: actor.RefObjID, TidWord: actor.TidWord, ModelPath: actor.ModelPath,
				WalkSpeed: actor.WalkSpeed, RunSpeed: actor.RunSpeed, ScaleDenom: actor.ScaleDenom, Level: actor.Level, MaxHP: actor.MaxHP,
				Name: seat.name, Codename: "NPC_" + seat.code, BaseSpeechSymbol: "SN_" + seat.code,
				TalkFlags: simulation.NpcTalkFlagTalk, AuthoredSpawn: true,
				Spawn: simulation.NormalizeSpawnFrame(simulation.Spawn{RegionID: 0x609c, X: 140 + (seat.x-seat.z)*5/math.Sqrt2, Y: seat.y, Z: 30 + (seat.x+seat.z)*5/math.Sqrt2, Angle: 24576}),
			})
			if seat.gid == 289603 {
				roster[len(roster)-1].Spawn.Angle = 40960
			}
			if seat.gid == 289601 {
				bram := &roster[len(roster)-1]
				bram.TalkFlags |= simulation.NpcTalkFlagShop
				bram.NpcTalkStoreGroups = []simulation.NpcTalkStoreGroup{{StoreGroupID: actor.RefObjID, Tabs: []simulation.NpcTalkStoreTab{{TabID: enterworld.TavernTab, LabelSymbol: "Food & Drinks"}}}}
			}
			break
		}
	}
	return roster
}
