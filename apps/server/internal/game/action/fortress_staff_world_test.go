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
	"bytes"
	"encoding/binary"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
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
	packed := fortressWorldOf(t)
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

/*
================
TestHolderThroughTheFortressGateGetsTheManagerRows

The path a player takes outside the war: the master of Jangan's holder
goes through GATE_JA_FORT_GATE1 into INS_FORT_JA and talks to the
administrator. The client rebuilds its fortress state from the gate's
re-entry, and its manager rows need the holder's name for the player's
fortress (client 5D7AD0), so the re-entry must carry the fortress list
as a login does; the manager then answers its rows in that world.
Red before #5399: the re-entry carried no list.
================
*/
func TestHolderThroughTheFortressGateGetsTheManagerRows(t *testing.T) {
	const holderGuild, holderName = int64(7), "Holders"
	rt, c := fortressPortalFixture(t, testFieldFortGate)
	var jangan uint32
	for _, record := range rt.Fortresses.Records(testDivision) {
		if record.CodeName == "FORTRESS_JANGAN" {
			jangan = record.ID
		}
	}
	rt.Fortresses.Occupy(testDivision, jangan, holderGuild)
	guild := holderGuild
	c.GuildID = &guild
	lane, err := siege.NewLane(siege.LaneConfig{
		Division:   testDivision,
		Fortresses: rt.Fortresses,
		Holder: func(id int64) siege.FortressHolder {
			if id == holderGuild {
				return siege.FortressHolder{Name: holderName, GuildID: uint32(id)}
			}
			return siege.FortressHolder{GuildID: uint32(id)}
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.FortressList, rt.WarGuilds = lane.FortressList, lane.WarGuilds
	roster, worldNpcs, err := simulation.SplitNestWorldNpcs(simulation.LoadNpcWorldRoster(gamedatatest.TextdataDir(t)))
	if err != nil {
		t.Fatal(err)
	}
	rt.worldNpcs = worldNpcs
	var manager simulation.NpcDef
	for _, worldNpc := range worldNpcs {
		if worldNpc.Npc.Codename == fortressStaffManager {
			manager = worldNpc.Npc
		}
	}
	for _, npc := range roster {
		if npc.Codename == fortressStaffManager {
			t.Fatalf("%s stands in the field roster", fortressStaffManager)
		}
	}

	out := usePortal(rt, c, testFieldFortGate, 43)
	if len(out.Frames) == 0 || out.Frames[0].Opcode != enterworld.OpcodeResetClient {
		t.Fatalf("fortress gate did not enter: %+v", out)
	}
	want := lane.FortressList(holderGuild)
	if !bytes.Contains(want, []byte(holderName)) {
		t.Fatalf("the list names no holder: % X", want)
	}
	listed := false
	for _, frame := range out.Frames {
		listed = listed || frame.Opcode == opFortressWarState && bytes.Equal(frame.Payload, want)
	}
	if !listed {
		t.Fatal("the gate's re-entry carries no fortress list: the client knows no holder")
	}

	styriaStandAt(rt, c, manager.Spawn)
	selected := rt.HandleObjectSelect(testDivision, c, selectBody(manager.ObjectID))
	if selected.Selected != manager.ObjectID || len(selected.Frames) != 1 {
		t.Fatalf("select in %s = %+v", fortressStaffWorld, selected)
	}
	flags := binary.LittleEndian.Uint32(selected.Frames[0].Payload[selectResultFlagsOffset:])
	if flags&simulation.NpcTalkFlagFortressManager == 0 {
		t.Fatalf("select flags = 0x%X, want the manager rows", flags)
	}

	// Back to the field, then a GM move to the manager: a relocation's
	// re-entry carries the list too, and lands in the fortress world.
	if out := usePortal(rt, c, testInnerFortGate, 40); len(out.Frames) == 0 || out.Frames[0].Opcode != enterworld.OpcodeResetClient {
		t.Fatalf("return gate did not enter: %+v", out)
	}
	var pushed []wire.Frame
	rt.PushCharacterFrames = func(_, _ string, frames []wire.Frame) { pushed = append(pushed, frames...) }
	c.GMPrivilege = true
	if !rt.MoveToNpcGM(testDivision, c.Name, fortressStaffManager) {
		t.Fatalf("GM move to %s refused", fortressStaffManager)
	}
	if instance.ID(domain.CharacterWorldInstance(c)).Definition() != instance.ID(fortressWorldOf(t)).Definition() {
		t.Fatalf("GM move landed in world %08x", domain.CharacterWorldInstance(c))
	}
	listed = false
	for _, frame := range pushed {
		listed = listed || frame.Opcode == opFortressWarState && bytes.Equal(frame.Payload, want)
	}
	if !listed {
		t.Fatal("the GM move's re-entry carries no fortress list")
	}
}

/*
================
fortressWorldOf

The packed first layer of INS_FORT_JA.
================
*/
func fortressWorldOf(t *testing.T) uint32 {
	t.Helper()
	for _, definition := range instance.Shipped() {
		if definition.CodeName == fortressStaffWorld {
			return uint32(instance.Pack(definition.ID, portalWorldLayer))
		}
	}
	t.Fatalf("%s is not a shipped world", fortressStaffWorld)
	return 0
}
