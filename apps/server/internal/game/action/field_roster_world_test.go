/*
===========================================================================

field_roster_world_test.go - every roster object stands in its one world

The static npcpos roster is the field world's population (INS_DEFAULT).
A Hwan soul-ritual layer lies over the field regions where the Exorcist
and the witch stand, yet neither stands in it. Jangan's gate pulleys and
inner gates stand in INS_FORT_JA, as their own table rows say
(eventzonedata's gate world, teleportdata's world 2), not in the field.
The runtime is the one the boot composes from the shipped tables, so
every link the code depends on is the production one (#5392).

===========================================================================
*/
package action

import (
	"path/filepath"
	"slices"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/arabia"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// The Hwan soul rituals' solo layers (gameworlddata rows 32 and 33).
	hwanRitualChina  = instance.DefinitionID(32)
	hwanRitualEurope = instance.DefinitionID(33)
	// fieldWorldPortal is teleportdata 40, GATE_CH_FORT_GATE1 in the field:
	// the inner gate's way out.
	fieldWorldPortal = uint32(40)
)

/*
================
shippedRosterRuntime

A runtime over the shipped tables as the boot composes them, portals
bound, with a character standing in the field world and one in world.
================
*/
func shippedRosterRuntime(t *testing.T, world instance.ID) (*Runtime, *enterworld.Character, *enterworld.Character) {
	t.Helper()
	paths := gamedatatest.Paths(t)
	textdata, err := enterworld.LoadTextdataCatalogs(paths.TextdataDir)
	if err != nil {
		t.Fatal(err)
	}
	deps, err := enterworld.NewDevDeps(enterworld.DevPaths{
		RosterPath:  filepath.Join(paths.CharacterAuthorityDir, "catalog.json"),
		TextdataDir: paths.TextdataDir,
		NpcSpawns:   enterworld.NpcSpawnConfig{Enabled: true},
	}, textdata)
	if err != nil {
		t.Fatal(err)
	}
	field := testCharacter()
	field.ID, field.Name = 1, "FieldPlayer"
	inside := testCharacter()
	inside.ID, inside.Name = 2, "WorldPlayer"
	packed := uint32(world)
	inside.World = &enterworld.CharacterWorld{PackedInstance: &packed}
	deps.Characters = enterworld.StaticCharacterSource{testDivision: {field, inside}}
	rt := NewRuntime(deps, nil)
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	if err := rt.ConfigurePortals(paths.TextdataDir); err != nil {
		t.Fatal(err)
	}
	return rt, field, inside
}

/*
================
rosterNpcNamed
================
*/
func rosterNpcNamed(t *testing.T, rt *Runtime, codename string) simulation.NpcDef {
	t.Helper()
	for _, npc := range rt.NpcRoster {
		if npc.Codename == codename {
			return npc
		}
	}
	t.Fatalf("%s is not in the shipped field roster", codename)
	return simulation.NpcDef{}
}

/*
================
selects

Whether the character, standing at the NPC, selects it and reaches it
through the NPC request lookup.
================
*/
func selects(rt *Runtime, c *enterworld.Character, npc simulation.NpcDef) bool {
	styriaStandAt(rt, c, npc.Spawn)
	outcome := rt.HandleObjectSelect(testDivision, c, selectBody(npc.ObjectID))
	_, requestable := rt.npcForCurrentViewer(testDivision, c, npc.ObjectID)
	return outcome.Selected == npc.ObjectID && requestable
}

/*
================
TestFieldNpcsStandOutsideTheHwanRituals

Red before #5392: the Exorcist and the witch answered select and the NPC
requests inside the ritual layers laid over their field regions.
================
*/
func TestFieldNpcsStandOutsideTheHwanRituals(t *testing.T) {
	clientdata.RequireNativeGameData(t)
	for _, row := range []struct {
		npc   string
		world instance.DefinitionID
	}{
		{"NPC_CH_SHAMAN", hwanRitualChina},
		{"NPC_EU_WITCH", hwanRitualEurope},
	} {
		layer := instance.Pack(row.world, portalWorldLayer)
		rt, field, ritual := shippedRosterRuntime(t, layer)
		npc := rosterNpcNamed(t, rt, row.npc)
		if !selects(rt, field, npc) {
			t.Fatalf("%s does not answer a field player", row.npc)
		}
		if selects(rt, ritual, npc) {
			t.Fatalf("%s answers a player in ritual world %d", row.npc, row.world)
		}
		for _, other := range rt.WorldNpcs(testDivision, uint32(layer)) {
			if other.ObjectID == npc.ObjectID {
				t.Fatalf("%s is published to ritual world %d", row.npc, row.world)
			}
		}
	}
}

/*
================
TestJanganPulleysAndInnerGatesStandInTheFortressWorld

Red before #5392: the pulleys and the inner gates stood in the field
roster, reaching INS_FORT_JA only because that roster reached every
world. Each now stands in INS_FORT_JA only; an inner gate keeps its
teleport and takes a player inside back to the field.
================
*/
func TestJanganPulleysAndInnerGatesStandInTheFortressWorld(t *testing.T) {
	clientdata.RequireNativeGameData(t)
	packed := fortressWorldOf(t)
	rt, field, inside := shippedRosterRuntime(t, instance.ID(packed))
	want := map[string]bool{
		"STRUCTURE_GATE_PULLEY_JA_01": true, "STRUCTURE_GATE_PULLEY_JA_02": true, "STRUCTURE_GATE_PULLEY_JA_03": true,
		"STORE_JA_FORT_GATE1": true, "STORE_JA_FORT_GATE2": true, "STORE_JA_FORT_GATE3": true,
		"STORE_JA_CHARGE_GATE": true, "STORE_JA_GLORY_GATE": true, "STORE_JA_REVIVAL_GATE": true,
	}
	for _, npc := range rt.NpcRoster {
		if want[npc.Codename] {
			t.Fatalf("%s stands in the field roster", npc.Codename)
		}
	}
	// The field side of the fortress gates stays in the field.
	rosterNpcNamed(t, rt, "STORE_CH_FORT_GATE1")
	standing := map[string]simulation.NpcDef{}
	for _, npc := range rt.WorldNpcs(testDivision, packed) {
		if want[npc.Codename] {
			standing[npc.Codename] = npc
		}
	}
	if len(standing) != len(want) {
		t.Fatalf("%s holds %d of the %d Jangan objects: %v", fortressStaffWorld, len(standing), len(want), standing)
	}
	pulley := standing["STRUCTURE_GATE_PULLEY_JA_01"]
	if !selects(rt, inside, pulley) || selects(rt, field, pulley) {
		t.Fatalf("pulley select: inside %v, field %v; want only inside", selects(rt, inside, pulley), selects(rt, field, pulley))
	}

	gate := standing["STORE_JA_FORT_GATE1"]
	if !gate.Services.Has(simulation.NpcServiceTeleport) {
		t.Fatal("the inner gate lost its teleport rows in the fortress world")
	}
	if err := rt.AdmitCharacterSession(testDivision, inside.Name, 1); err != nil {
		t.Fatal(err)
	}
	rt.NpcSpawn.AtPlayer = true
	styriaStandAt(rt, inside, gate.Spawn)
	rt.Selected.Set(testDivision, inside.Name, gate.ObjectID)
	out := rt.HandlePortal(testDivision, inside, wire.NewWriter(9).U32(gate.ObjectID).U8(2).U32(fieldWorldPortal).Payload())
	if len(out.Frames) == 0 || out.Frames[0].Opcode != enterworld.OpcodeResetClient {
		t.Fatalf("the inner gate did not take the player out: %+v", out)
	}
	if domain.CharacterWorldInstance(inside) != domain.DefaultWorldInstance {
		t.Fatalf("the inner gate left the player in world %08x", domain.CharacterWorldInstance(inside))
	}
}

/*
================
TestBaghdadDungeonPortalsStandInsideIt

The portals at both ends of the dungeon and the one out of Kalia's lair
answer a player inside only. They stood in the field: the worlds joined the
catalogue after the roster was read.
================
*/
func TestBaghdadDungeonPortalsStandInsideIt(t *testing.T) {
	clientdata.RequireGameDataImport(t, "arabia")
	t.Setenv(monster.EnvBaghdadDungeon, "on")
	for _, row := range []struct {
		portal string
		world  instance.DefinitionID
	}{
		{"STORE_ARABIA_DUNGEON_START_GATE", arabia.DungeonWorldID},
		{"STORE_ARABIA_DUNGEON_END_GATE", arabia.DungeonWorldID},
		{"STORE_BOSS_TO_MONG_GATE", arabia.HideoutWorldID},
	} {
		layer := instance.Pack(row.world, portalWorldLayer)
		rt, field, inside := shippedRosterRuntime(t, layer)
		named := func(npc simulation.NpcDef) bool { return npc.Codename == row.portal }
		standing := rt.WorldNpcs(testDivision, uint32(layer))
		at := slices.IndexFunc(standing, named)
		if at < 0 {
			t.Fatalf("%s is not in its world; in the field: %v", row.portal, slices.ContainsFunc(rt.NpcRoster, named))
		}
		if !standing[at].Services.Has(simulation.NpcServiceTeleport) {
			t.Fatalf("%s offers no way on", row.portal)
		}
		if !selects(rt, inside, standing[at]) || selects(rt, field, standing[at]) {
			t.Fatalf("%s must answer a player inside and no one in the field", row.portal)
		}
	}
}
