/*
===========================================================================

fortress_staff_world_test.go - the fortress staff stand in their fortress world

The v1.188 nests put Jangan's staff (NPC_CH_FORTRESS_MANAGER1 and the
battle aide, smith and trainer) in INS_FORT_JA, and the client shows
their service rows only to a player whose own world is that fortress
world (client 5D7AD0). The runtime here is the one the boot composes from
the shipped tables (enterworld.NewDevDeps), so the test proves the
production roster: the manager answers a select with its manager rows
inside INS_FORT_JA, is published to that world's sessions, and stands
nowhere in the field world (#5389).

===========================================================================
*/
package action

import (
	"encoding/binary"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	// fortressStaffManager is Jangan's fortress administrator.
	fortressStaffManager = "NPC_CH_FORTRESS_MANAGER1"
	// fortressStaffWorld is the siege world its v1.188 nest names.
	fortressStaffWorld = "INS_FORT_JA"
	// selectResultFlagsOffset is the u32 capability word in an NPC select
	// result (wire.EncodeNpcObjectSelectResult).
	selectResultFlagsOffset = 6
)

/*
================
fortressStaffRuntime

A runtime over the shipped tables as the boot composes them, with the
two characters standing at the manager: one in the field world, one in
the first layer of INS_FORT_JA.
================
*/
func fortressStaffRuntime(t *testing.T) (*Runtime, simulation.NpcDef, uint32, [2]*enterworld.Character) {
	t.Helper()
	clientdata.RequireNativeGameData(t)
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
	var fortWorld instance.Definition
	for _, definition := range instance.Shipped() {
		if definition.CodeName == fortressStaffWorld {
			fortWorld = definition
		}
	}
	packed := uint32(instance.Pack(fortWorld.ID, portalWorldLayer))
	field := testCharacter()
	field.ID, field.Name = 1, "FieldPlayer"
	inside := testCharacter()
	inside.ID, inside.Name = 2, "FortPlayer"
	inside.World = &enterworld.CharacterWorld{PackedInstance: &packed}
	deps.Characters = enterworld.StaticCharacterSource{testDivision: {field, inside}}
	rt := NewRuntime(deps, nil)

	var manager simulation.NpcDef
	for _, worldNpc := range rt.worldNpcs {
		if worldNpc.Npc.Codename == fortressStaffManager {
			manager = worldNpc.Npc
		}
	}
	for _, npc := range rt.NpcRoster {
		if npc.Codename == fortressStaffManager {
			manager = npc
		}
	}
	if manager.ObjectID == 0 {
		t.Fatalf("%s stands nowhere in the shipped NPC world", fortressStaffManager)
	}
	for _, c := range []*enterworld.Character{field, inside} {
		styriaStandAt(rt, c, manager.Spawn)
	}
	return rt, manager, packed, [2]*enterworld.Character{field, inside}
}

/*
================
TestFortressManagerStandsInItsFortressWorld

Red before #5389: the manager stood in the field roster, published to and
selectable from every world, INS_DEFAULT included.
================
*/
func TestFortressManagerStandsInItsFortressWorld(t *testing.T) {
	rt, manager, packed, characters := fortressStaffRuntime(t)
	field, inside := characters[0], characters[1]

	// Every Jangan staff NPC leaves the field roster for INS_FORT_JA; the
	// official, where guilds apply, stays in the field (its nest is
	// INS_DEFAULT).
	staff := map[string]bool{fortressStaffManager: true, "NPC_CH_FORTRESS_BATTLEAIDE1": true,
		"NPC_CH_FORTRESS_SMITH1": true, "NPC_CH_FORTRESS_TRAINER1": true}
	official := false
	for _, npc := range rt.NpcRoster {
		if staff[npc.Codename] {
			t.Fatalf("%s is in the field roster, which stands in every world", npc.Codename)
		}
		official = official || npc.Codename == "NPC_CH_FORTRESS_OFFICIAL"
	}
	if !official {
		t.Fatal("the fortress official left the field roster")
	}
	for _, worldNpc := range rt.worldNpcs {
		if staff[worldNpc.Npc.Codename] && worldNpc.World == instance.ID(packed).Definition() {
			delete(staff, worldNpc.Npc.Codename)
		}
	}
	if len(staff) != 0 {
		t.Fatalf("staff not standing in %s: %v", fortressStaffWorld, staff)
	}
	published := func(world uint32) bool {
		for _, npc := range rt.WorldNpcs(testDivision, world) {
			if npc.ObjectID == manager.ObjectID {
				return true
			}
		}
		return false
	}
	if !published(packed) {
		t.Fatalf("%s is not published to an %s session", fortressStaffManager, fortressStaffWorld)
	}
	if published(domain.DefaultWorldInstance) {
		t.Fatalf("%s is published to an INS_DEFAULT session", fortressStaffManager)
	}

	// Inside the fortress world the select answers the manager rows.
	outcome := rt.HandleObjectSelect(testDivision, inside, selectBody(manager.ObjectID))
	if outcome.Refusal != "" || outcome.Selected != manager.ObjectID || len(outcome.Frames) != 1 {
		t.Fatalf("select in %s = %+v", fortressStaffWorld, outcome)
	}
	payload := outcome.Frames[0].Payload
	flags := binary.LittleEndian.Uint32(payload[selectResultFlagsOffset:])
	if flags&simulation.NpcTalkFlagFortressManager == 0 {
		t.Fatalf("select flags = 0x%X, want the manager rows 0x%X", flags, simulation.NpcTalkFlagFortressManager)
	}

	// From the field world the same object id names nothing.
	if outcome := rt.HandleObjectSelect(testDivision, field, selectBody(manager.ObjectID)); outcome.Selected == manager.ObjectID {
		t.Fatalf("select from INS_DEFAULT reached %s: %+v", fortressStaffManager, outcome)
	}

	// The GM move-to-NPC lookup lands in the fortress world.
	point, ok := rt.npcTeleportPoint(testDivision, fortressStaffManager)
	if !ok || point.world != instance.ID(packed) || point.spawn != manager.Spawn {
		t.Fatalf("GM point = %+v, %v; want %s at %+v", point, ok, fortressStaffWorld, manager.Spawn)
	}
}
