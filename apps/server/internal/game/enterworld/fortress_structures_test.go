package enterworld

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/temple"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestJanganFortressStartsWithItsStructures

The shipped event zones place Jangan's fort stone (zone 84), its three
guard towers and its three gates in INS_FORT_JA, and every placed
defensive and headquarters site its level-0 structure; the barricade
sites (kind 2) hold nothing.
================
*/
func TestJanganFortressStartsWithItsStructures(t *testing.T) {
	clientdata.RequireGameData(t)
	textdata := gamedatatest.TextdataDir(t)
	template, err := appendFortressStructures(monster.LoadTemplate(textdata), textdata,
		filepath.Join(gamedatatest.WorldAuthorityDir(t), "structure-zones.json"))
	if err != nil {
		t.Fatal(err)
	}
	byZone := map[uint32]monster.NestRow{}
	for _, nest := range template.Nests {
		if nest.EventStructID != 0 {
			byZone[nest.EventStructID] = nest
		}
	}
	stone, ok := byZone[84]
	if !ok || stone.WorldCode != "INS_FORT_JA" || template.Refs[stone.RefObjID].Codename != "STRUCTURE_FORT_STONE_JA_01" {
		t.Fatalf("fort stone nest %+v", stone)
	}
	if !template.Refs[stone.RefObjID].Structure || stone.MaxCount != 1 || stone.Respawn {
		t.Fatalf("fort stone is not a single, permanent structure: %+v", stone)
	}
	for _, zone := range []uint32{85, 86, 87, 88, 89, 90} {
		if _, ok := byZone[zone]; !ok {
			t.Errorf("zone %d holds no structure", zone)
		}
	}
	// A defensive site and a headquarters site hold their level-0
	// structure, which has no hit points but stands: the v1.188 shard
	// registers each with HP 0 (_SiegeFortressStruct) and its spawn runs no
	// HP test. A barricade site's nest starts vacant until construction
	// places its barricade.
	for zone, code := range map[uint32]string{97: "STRUCTURE_BIG_DEFENSIVE_POSITION_00", 127: "STRUCTURE_HEADQUARTERS_00"} {
		site, ok := byZone[zone]
		ref := template.Refs[site.RefObjID]
		if !ok || site.StartVacant || !ref.Structure || ref.Codename != code || ref.MaxHP != 0 {
			t.Errorf("zone %d should stand its level-0 %s: ref %q vacant %v hp %d", zone, code, ref.Codename, site.StartVacant, ref.MaxHP)
		}
	}
	// The six wall sites the wall meshes name themselves (*_R0 rows) stand
	// their small base; zone 107 (DEFENSIVE_17) has no place at all.
	for _, zone := range []uint32{91, 92, 93, 94, 95, 96} {
		site, ok := byZone[zone]
		if code := template.Refs[site.RefObjID].Codename; !ok || site.StartVacant || code != "STRUCTURE_SMALL_DEFENSIVE_POSITION_00" {
			t.Errorf("wall site %d: nest %v vacant %v structure %q", zone, ok, site.StartVacant, code)
		}
	}
	if _, ok := byZone[107]; ok {
		t.Error("zone 107 has no placement and should hold nothing")
	}
	if barricade, ok := byZone[109]; !ok || !barricade.StartVacant || template.Refs[barricade.RefObjID].TypeID4 != 6 {
		t.Errorf("zone 109 should be a vacant barricade site: %+v", barricade)
	}
}

/*
================
TestSwitchedOffFortressWorlds

#5322: each fortress switch closes exactly its own siege world (the
gameworld row naming its fortress codename); the defaults close every
fortress world but Jangan's.
================
*/
func TestSwitchedOffFortressWorlds(t *testing.T) {
	defaultFortressSwitches(t)
	off := switchedOffFortressWorlds()
	if off["INS_FORT_JA"] || !off["INS_FORT_BJ"] || !off["INS_FORT_HT"] || !off["INS_FORT_CT"] {
		t.Fatalf("defaults: closed worlds %v", off)
	}
	t.Setenv(monster.EnvJanganFortress, "off")
	t.Setenv(monster.EnvBanditFortress, "on")
	t.Setenv(monster.EnvHotanFortress, "on")
	t.Setenv(monster.EnvConstantinople, "on")
	off = switchedOffFortressWorlds()
	if !off["INS_FORT_JA"] || off["INS_FORT_BJ"] || off["INS_FORT_HT"] || off["INS_FORT_CT"] {
		t.Fatalf("switched: closed worlds %v", off)
	}
}

/*
================
TestASwitchedOffFortressStandsNoStructures

#5322: with Jangan's switch off its siege world stands no structure
from the built tables; on again, every zone stands as before.
================
*/
func TestASwitchedOffFortressStandsNoStructures(t *testing.T) {
	clientdata.RequireGameData(t)
	textdata := gamedatatest.TextdataDir(t)
	zones := filepath.Join(gamedatatest.WorldAuthorityDir(t), "structure-zones.json")
	janganStructures := func() int {
		template, err := appendFortressStructures(monster.LoadTemplate(textdata), textdata, zones)
		if err != nil {
			t.Fatal(err)
		}
		count := 0
		for _, nest := range template.Nests {
			if nest.EventStructID != 0 && nest.WorldCode == "INS_FORT_JA" {
				count++
			}
		}
		return count
	}
	defaultFortressSwitches(t)
	on := janganStructures()
	if on == 0 {
		t.Fatal("jangan on: no structures")
	}
	t.Setenv(monster.EnvJanganFortress, "off")
	if got := janganStructures(); got != 0 {
		t.Fatalf("jangan off: %d structures", got)
	}
	t.Setenv(monster.EnvJanganFortress, "on")
	if got := janganStructures(); got != on {
		t.Fatalf("jangan on again: %d structures, want %d", got, on)
	}
}

/*
================
TestDefaultSiegeFortressRowsMatchShippedTextdata

The bootstrap's fortress rows are a hand projection of siegefortress.txt
(client 7F22D0 case 0x36); every enabled row must agree with the shipped file,
including the column 10 tax target mask the tax management window ticks.
================
*/
func TestDefaultSiegeFortressRowsMatchShippedTextdata(t *testing.T) {
	clientdata.RequireNativeGameData(t)
	rows := ReadTextdataFile(filepath.Join(gamedatatest.TextdataDir(t), "siegefortress.txt"))
	defaults := DefaultSiegeFortressDataRows()
	enabled := 0
	for _, r := range rows {
		if len(r) < 14 || r[0] != "1" {
			continue
		}
		if enabled >= len(defaults) {
			t.Fatalf("shipped row %v has no bootstrap projection", r)
		}
		row := defaults[enabled]
		enabled++
		if strconv.FormatUint(uint64(row.FortressID), 10) != r[1] || row.CodeName != r[2] || row.NameStrID != r[4] ||
			strconv.FormatUint(uint64(row.TaxTargets), 10) != r[10] ||
			strconv.FormatUint(row.RequestFee, 10) != r[11] || row.OfficialNpcCode != r[13] {
			t.Fatalf("bootstrap row %+v differs from shipped %v", row, r)
		}
	}
	if enabled != len(defaults) {
		t.Fatalf("%d shipped rows, %d bootstrap rows", enabled, len(defaults))
	}
}

/*
================
forgottenWorldGateFixture

The real-shaped eventzonedata and placement file: a god zone whose world
column is "xxx", and a fortress zone with its own world.
================
*/
func forgottenWorldGateFixture(t *testing.T) (monster.Template, string, string) {
	t.Helper()
	dir := t.TempDir()
	writeSetTable(t, dir, "eventzonedata.txt", [][]string{
		{"1", "236", "POS_STRUCTURE_GOD_BIG_GATE_TOGUI_1", "OBJECT", "4", "2", "0", "0", "0",
			"STRUCTURE_GOD_BIG_GATE_TOGUI_1", "xxx"},
		{"1", "84", "STRUCTURE_POS_JA_FORT_STONE_01", "FORT_STONE", "1", "0", "0", "0", "0",
			"STRUCTURE_FORT_STONE_JA_01", "INS_FORT_JA"},
	})
	zones := map[string]any{
		"format": "sro-server-structure-zones", "version": 1,
		"zones": []any{
			map[string]any{"name": "POS_STRUCTURE_GOD_BIG_GATE_TOGUI_1", "regionId": 32484, "x": 1, "y": 2, "z": 3},
			map[string]any{"name": "STRUCTURE_POS_JA_FORT_STONE_01", "regionId": 17991, "x": 4, "y": 5, "z": 6},
		},
	}
	zonesPath := filepath.Join(dir, "structure-zones.json")
	data, _ := json.Marshal(zones)
	if err := os.WriteFile(zonesPath, data, 0o600); err != nil {
		t.Fatal(err)
	}
	return monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: "STRUCTURE_GOD_BIG_GATE_TOGUI_1", MaxHP: 100, Structure: true, TypeID4: 4},
		2: {RefObjID: 2, Codename: "STRUCTURE_FORT_STONE_JA_01", MaxHP: 100, Structure: true, TypeID4: 1},
	}, nil), dir, zonesPath
}

/*
================
triggerWorldsFixture

Worlds 63-84, each with a notice; worlds 63 and 64 also switch the gate.
================
*/
func triggerWorldsFixture(t *testing.T, dir string) *temple.Definitions {
	t.Helper()
	worlds := map[string]any{}
	for world := 63; world <= 84; world++ {
		actions := []any{map[string]any{"kind": "MESSAGE_SYSTEM_WINDOW", "delayMs": 0,
			"text": "UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR", "target": "ALL"}}
		if world == 63 || world == 64 {
			actions = append(actions, map[string]any{"kind": "SWITCH_EVENTZONE", "delayMs": 0,
				"zone": "POS_STRUCTURE_GOD_BIG_GATE_TOGUI_1", "open": true})
		}
		worlds[strconv.Itoa(world)] = []any{map[string]any{"id": world, "codeName": "TRI_GATE",
			"repeat": false, "event": "MONSTER_KILL", "actions": actions}}
	}
	defsDocument := map[string]any{
		"format": "opensro-temple-trigger-source-v1", "sourceSHA256": "test", "worlds": worlds,
		"hives": map[string]any{}, "zones": map[string]any{"POS_STRUCTURE_GOD_BIG_GATE_TOGUI_1": map[string]any{
			"id": 236, "structure": "STRUCTURE_GOD_BIG_GATE_TOGUI_1", "param1": 4, "param2": 2}},
		"activeNests": []any{}, "notices": []any{"UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR"},
	}
	raw, _ := json.Marshal(defsDocument)
	defsPath := filepath.Join(dir, "temple-triggers.json")
	if err := os.WriteFile(defsPath, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	defs, err := temple.LoadDefinitions(defsPath)
	if err != nil {
		t.Fatal(err)
	}
	return defs
}

/*
================
TestForgottenWorldGatesUseTriggerWorlds

The pinned VSRO rows put "xxx" in the world column: a god zone's worlds come
from the triggers that switch it, so one zone lands in both tier worlds, and
the fortress rows keep their own world column.
================
*/
func TestForgottenWorldGatesUseTriggerWorlds(t *testing.T) {
	template, dir, zonesPath := forgottenWorldGateFixture(t)
	template.TempleTriggers = triggerWorldsFixture(t, dir)
	got, err := appendFortressStructures(template, dir, zonesPath)
	if err != nil {
		t.Fatal(err)
	}
	gates, fort := []string{}, ""
	for _, nest := range got.Nests {
		switch nest.EventStructID {
		case 236:
			gates = append(gates, nest.WorldCode)
		case 84:
			fort = nest.WorldCode
		}
	}
	if len(gates) != 2 || gates[0] != "INS_GOD_TOGUI_35_50_LEVEL_1" || gates[1] != "INS_GOD_TOGUI_35_50_LEVEL_2" {
		t.Fatalf("god gate worlds = %v", gates)
	}
	if fort != "INS_FORT_JA" {
		t.Fatalf("fortress world = %q", fort)
	}
}

/*
================
TestForgottenWorldGatesStayOffWithTheSwitch

With SRO_FORGOTTEN_WORLD_ENTRY off there is no trigger data, so no god gate
zone is placed; the fortress zones still land.
================
*/
func TestForgottenWorldGatesStayOffWithTheSwitch(t *testing.T) {
	t.Setenv(monster.EnvForgottenWorldEntry, "off")
	template, dir, zonesPath := forgottenWorldGateFixture(t)
	got, err := appendFortressStructures(template, dir, zonesPath)
	if err != nil {
		t.Fatal(err)
	}
	fort := ""
	for _, nest := range got.Nests {
		if nest.EventStructID == 236 {
			t.Fatalf("god gate placed with the switch off: %+v", nest)
		}
		if nest.EventStructID == 84 {
			fort = nest.WorldCode
		}
	}
	if fort != "INS_FORT_JA" {
		t.Fatalf("fortress world = %q", fort)
	}
}

/*
================
TestFortressGatesFaceTheirZoneYaw

Jangan's three gate zones carry yaws 0, -pi/2 and +pi/2. The client draws a
spawn at its heading plus a quarter turn (client 853012 -> 8535A0), so each
gate's nest heading must bring the model back to its zone's yaw, the yaw the
map editor placed big_gate_ja.bsr at.
================
*/
func TestFortressGatesFaceTheirZoneYaw(t *testing.T) {
	dir := t.TempDir()
	yaws := map[string]float64{
		"STRUCTURE_POS_JA_GATE_01": 0,
		"STRUCTURE_POS_JA_GATE_02": -math.Pi / 2,
		"STRUCTURE_POS_JA_GATE_03": math.Pi / 2,
	}
	var rows [][]string
	var zones []any
	id := 87
	for _, name := range []string{"STRUCTURE_POS_JA_GATE_01", "STRUCTURE_POS_JA_GATE_02", "STRUCTURE_POS_JA_GATE_03"} {
		rows = append(rows, []string{"1", strconv.Itoa(id), name, "GATE", "3", "0", "0", "0", "0",
			"STRUCTURE_BIG_GATE_JA_01", "INS_FORT_JA"})
		zones = append(zones, map[string]any{"name": name, "regionId": 17479, "x": 1, "y": 2, "z": 3, "yaw": yaws[name]})
		id++
	}
	writeSetTable(t, dir, "eventzonedata.txt", rows)
	zonesPath := filepath.Join(dir, "structure-zones.json")
	data, _ := json.Marshal(map[string]any{"format": "sro-server-structure-zones", "version": 1, "zones": zones})
	if err := os.WriteFile(zonesPath, data, 0o600); err != nil {
		t.Fatal(err)
	}
	template, err := appendFortressStructures(monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: "STRUCTURE_BIG_GATE_JA_01", MaxHP: 100, Structure: true, TypeID4: 3},
	}, nil), dir, zonesPath)
	if err != nil {
		t.Fatal(err)
	}
	if len(template.Nests) != len(yaws) {
		t.Fatalf("gates stood %d nests, want %d", len(template.Nests), len(yaws))
	}
	for i, nest := range template.Nests {
		want := yaws[rows[i][2]]
		drawn := float64(monster.InitialDirRadians(nest.InitialDir)) + math.Pi/2
		if d := math.Remainder(drawn-want, 2*math.Pi); math.Abs(d) > 1e-3 {
			t.Errorf("%s: heading word %d draws yaw %.4f, want %.4f", rows[i][2], nest.InitialDir, drawn, want)
		}
	}
}

/*
================
TestDungeonGatesFaceTheirEditorYaw

Flame Mountain's big gate 3 (region 0x8012) has objectstring yaw 0 while its
doorway cells name the editor's yaw 90 ("..._flame_3_r90"); drawn at 0 the
gate stood along the corridor (#6108). A dungeon row is turned the quarter
turn it lacks, and a field row (the Wreck blue gate, "_r30") keeps its yaw.
================
*/
func TestDungeonGatesFaceTheirEditorYaw(t *testing.T) {
	for _, probe := range []struct {
		zone structureZone
		want float64
	}{
		{structureZone{Name: "POS_STRUCTURE_GOD_BIG_GATE_FLAME_3", RegionID: 0x8012, Yaw: 0}, math.Pi / 2},
		{structureZone{Name: "POS_STRUCTURE_GOD_SMALL_GATE_FLAME_C_3", RegionID: 0x8012, Yaw: -math.Pi / 2}, 0},
		{structureZone{Name: "POS_STRUCTURE_GOD_BIG_GATE_WRECK_1F_BLUE_1", RegionID: 0x70e3, Yaw: math.Pi / 6}, math.Pi / 6},
	} {
		word := structureInitialDir(zoneEditorYaw(probe.zone))
		drawn := float64(monster.InitialDirRadians(word)) + math.Pi/2
		if d := math.Remainder(drawn-probe.want, 2*math.Pi); math.Abs(d) > 1e-3 {
			t.Errorf("%s: heading word %d draws yaw %.4f, want %.4f", probe.zone.Name, word, drawn, probe.want)
		}
	}
}

/*
================
TestPlacedStructureZonesReadsMeshNames

A "_R<degrees>" row stands under its name without the suffix; a row that
carries the plain name keeps it.
================
*/
func TestPlacedStructureZonesReadsMeshNames(t *testing.T) {
	placed := placedStructureZones([]structureZone{
		{Name: "SITE_01_R0", X: 1}, {Name: "SITE_02_R90", X: 2}, {Name: "SITE_02", X: 3}, {Name: "GATE_OUT", X: 4},
	})
	for name, x := range map[string]float64{"SITE_01": 1, "SITE_02": 3, "GATE_OUT": 4} {
		if got, ok := placed[name]; !ok || got.X != x {
			t.Errorf("%s: placed %v at %v, want %v", name, ok, got.X, x)
		}
	}
}
