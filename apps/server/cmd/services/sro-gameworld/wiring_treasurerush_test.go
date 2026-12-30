/*
===========================================================================

wiring_treasurerush_test.go - the Treasure Rush's files and world adapter

The development file runs the nominal rush and the local test file a
short one; both load with the shard's kinds, and every field and item
they name is one the shipped data holds (with game data). The adapter
pays a chest once, to its finder, and reads a destroyed chest as placed
until its settlement paid or the grace passed.

===========================================================================
*/
package main

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"opensro.online/server/internal/config"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/servermission"
	"opensro.online/server/internal/game/servermission/blacksmithblessing"
	"opensro.online/server/internal/game/servermission/enragedhunt"
	"opensro.online/server/internal/game/servermission/treasurerush"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/guidearea"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/townarea"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const treasureTestUnitsPerMetre = 10
const treasureTestTileMetres = guidearea.FieldPerTile * worldgeom.OutdoorRegionSize / treasureTestUnitsPerMetre

// serverMissionTreasureLocalTestFile is the Treasure Rush's in-game test
// file: a one-step test mission, a one-minute cooldown and preparation,
// and three one-minute waves of four chests with cheap potions inside.
const serverMissionTreasureLocalTestFile = "config/servermissions/servermissions.treasure-local-test.json"

// treasureRushRegions are the rush's regions (owner, 2026-12-13).
var treasureRushRegions = []string{"Jangan", "Donwhang", "Hotan", "Constantinople", "Samarkand"}

/*
================
devTreasureWorld

The boot's chests are the file's own; every field and item is accepted
(TestTreasureRushFilesNameShippedData checks them against the data).
================
*/
type devTreasureWorld struct {
	treasurerush.World
	chests []monster.TreasureChestSpec
}

/*
================
devTreasureWorldOf
================
*/
func devTreasureWorldOf(t *testing.T, data []byte) devTreasureWorld {
	t.Helper()
	chests, err := treasurerush.BootChests(data)
	if err != nil {
		t.Fatal(err)
	}
	return devTreasureWorld{chests: chests}
}

func (w devTreasureWorld) BootChests() []monster.TreasureChestSpec { return w.chests }
func (w devTreasureWorld) FieldKnown(string) bool                  { return true }
func (w devTreasureWorld) Grounds(string) []treasurerush.Ground {
	return []treasurerush.Ground{{Codename: "MOB_DEV_GROUND"}}
}
func (w devTreasureWorld) CheckItem(string, int) error { return nil }

/*
================
readMissionFile
================
*/
func readMissionFile(t *testing.T, name string) []byte {
	t.Helper()
	root, err := config.FindModuleRoot()
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(root, name))
	if err != nil {
		t.Fatal(err)
	}
	return data
}

/*
================
treasureParamsOf
================
*/
func treasureParamsOf(t *testing.T, events []servermission.EventDef) treasurerush.Params {
	t.Helper()
	for _, event := range events {
		if event.Kind != treasurerush.Kind {
			continue
		}
		var params treasurerush.Params
		if err := json.Unmarshal(event.Params, &params); err != nil {
			t.Fatal(err)
		}
		return params
	}
	t.Fatal("no Treasure Rush in the file")
	return treasurerush.Params{}
}

/*
================
regionNames
================
*/
func regionNames(params treasurerush.Params) []string {
	var names []string
	for _, region := range params.Regions {
		names = append(names, region.Name)
	}
	return names
}

/*
================
checkTreasureMapZone

A client without the guide draws a disc at the tile centre. Cover
the farthest corner with the smallest whole-metre radius.
================
*/
func checkTreasureMapZone(t *testing.T, params treasurerush.Params) {
	t.Helper()
	want := int(math.Ceil(treasureTestTileMetres / math.Sqrt2))
	if params.MapZone == nil || params.MapZone.RadiusMetres != want {
		t.Fatalf("treasure map zone = %+v, want %d metres", params.MapZone, want)
	}
}

/*
================
TestServerMissionsDevelopmentTreasureRush

The nominal rush: an hour, five waves ten minutes apart of 5 HP chests
drawing 1, 2 and 3 items, at 1, 1.2 and 1.5 times their model, a 60
second reservation, over the five field regions; each wave 20 Bronze, 15
Silver and 5 Golden over 4 hunting grounds (owner, 2026-12-22).
================
*/
func TestServerMissionsDevelopmentTreasureRush(t *testing.T) {
	data := readMissionFile(t, serverMissionDevFile)
	parsed, err := servermission.ParseConfig(data, serverMissionHandlers(serverMissionWorlds{treasure: devTreasureWorldOf(t, data),
		enraged: devEnragedWorld{scaling: mustBootScaling(t, data)}}, blacksmithblessing.NewBoard()))
	if err != nil {
		t.Fatal(err)
	}
	params := treasureParamsOf(t, parsed.Events)
	checkTreasureMapZone(t, params)
	if params.DurationMinutes != 60 || params.Waves != 5 || params.WaveIntervalMinutes != 10 || params.ReservationSeconds != 60 ||
		!slices.Equal(regionNames(params), treasureRushRegions) || params.HuntingGrounds == nil || params.HuntingGrounds.PerWave != 4 {
		t.Fatalf("development rush = %+v", params)
	}
	for _, want := range []struct {
		chest          treasurerush.ChestParams
		perWave, draws int
		scale          float64
	}{{params.Chests.Bronze, 20, 1, 1}, {params.Chests.Silver, 15, 2, 1.2}, {params.Chests.Golden, 5, 3, 1.5}} {
		if want.chest.PerWave != want.perWave || want.chest.Draws != want.draws || want.chest.ModelScale != want.scale ||
			want.chest.HP != 5 || want.chest.Ring != nil {
			t.Fatalf("development chest = %+v", want.chest)
		}
	}
}

/*
================
mustBootScaling
================
*/
func mustBootScaling(t *testing.T, data []byte) *monster.EnragedScaling {
	t.Helper()
	scaling, err := enragedhunt.BootScaling(data)
	if err != nil {
		t.Fatal(err)
	}
	return scaling
}

/*
================
TestServerMissionsTreasureLocalTestFile
================
*/
func TestServerMissionsTreasureLocalTestFile(t *testing.T) {
	data := readMissionFile(t, serverMissionTreasureLocalTestFile)
	parsed, err := servermission.ParseConfig(data, serverMissionHandlers(serverMissionWorlds{treasure: devTreasureWorldOf(t, data)}, blacksmithblessing.NewBoard()))
	if err != nil {
		t.Fatal(err)
	}
	if parsed.CooldownMinutes != 1 || len(parsed.Missions) != 1 || parsed.Missions[0].Target != 1 || len(parsed.Events) != 1 ||
		parsed.Events[0].PreparationMinutes == nil || *parsed.Events[0].PreparationMinutes != 1 ||
		serverMissionTreasureLocalTestFile == servermission.DefaultFile {
		t.Fatalf("local test file = %+v", parsed)
	}
	params := treasureParamsOf(t, parsed.Events)
	checkTreasureMapZone(t, params)
	if params.WaveIntervalMinutes != 1 || params.Waves > 3 || !slices.Equal(regionNames(params), treasureRushRegions) ||
		params.HuntingGrounds == nil || params.HuntingGrounds.PerWave != 4 {
		t.Fatalf("local test rush = %+v", params)
	}
	dev := readMissionFile(t, serverMissionDevFile)
	devChests, err := treasurerush.BootChests(dev)
	if err != nil {
		t.Fatal(err)
	}
	// One boot builds one set of chests: the test file must not need
	// another (a restart would refuse the event).
	if !slices.EqualFunc(devTreasureWorldOf(t, data).chests, devChests, func(a, b monster.TreasureChestSpec) bool { return a == b }) {
		t.Fatal("the local test file's chests are not the development file's")
	}
}

/*
================
TestTreasureRushFilesNameShippedData

Every field the files name is in regioninfo.txt, and every item in the
item data, within its stack and allowed to drop under the live profile's
rules: one refused item refuses the whole mission file at boot.
================
*/
func TestTreasureRushFilesNameShippedData(t *testing.T) {
	// The rewards name the later pets a release ships.
	clientdata.RequireGameDataImport(t, "pets")
	t.Setenv(progression.EnvElixirDropsOff, "on")
	t.Setenv(progression.EnvBetaShopOnlyDegree9, "on")
	textdata := gamedatatest.TextdataDir(t)
	fields, err := townarea.LoadFields(textdata)
	if err != nil {
		t.Fatal(err)
	}
	items := enterworld.NewTextdataItems(textdata)
	for _, name := range []string{servermission.DefaultFile, serverMissionDevFile, serverMissionTreasureLocalTestFile} {
		data := readMissionFile(t, name)
		parsed, err := servermission.ParseConfig(data, serverMissionHandlers(serverMissionWorlds{
			treasure: devTreasureWorldOf(t, data), enraged: devEnragedWorld{scaling: mustBootScaling(t, data)}}, blacksmithblessing.NewBoard()))
		if err != nil {
			t.Fatal(err)
		}
		params := treasureParamsOf(t, parsed.Events)
		for _, region := range params.Regions {
			if fields[region.Field] == nil {
				t.Fatalf("%s: region %s names an unknown field %q", name, region.Name, region.Field)
			}
		}
		for _, chest := range []treasurerush.ChestParams{params.Chests.Bronze, params.Chests.Silver, params.Chests.Golden} {
			checkShippedLoot(t, name, items, chest.Loot, params.Pools)
		}
	}
}

/*
================
checkShippedLoot

Every item a table may hand out, its pools' models included, is a
shipped item whose quantity lands within the stacks one chest pick may
drop (action.TreasurePilesMax).
================
*/
func checkShippedLoot(t *testing.T, name string, items enterworld.ItemRefSource, loot []treasurerush.LootEntry, pools map[string][]string) {
	t.Helper()
	for _, entry := range loot {
		models := pools[entry.Pool]
		if entry.Pool == "" {
			models = []string{entry.Codename}
		}
		for _, model := range models {
			ref, ok := items.ItemRefByCodename(model)
			if !ok || entry.Quantity > max(int(ref.NativeFields.Get("maxStack")), 1)*action.TreasurePilesMax {
				t.Fatalf("%s: %s x%d is not a shipped item within %d stacks", name, model, entry.Quantity, action.TreasurePilesMax)
			}
			if liveRulesRefuse(ref) {
				t.Fatalf("%s: the live drop rules refuse %s", name, model)
			}
		}
	}
}

/*
================
liveRulesRefuse

The type rules the live profile turns on (action.dropRefused).
================
*/
func liveRulesRefuse(ref *enterworld.ItemRef) bool {
	class := int(ref.NativeFields.Get("itemClass"))
	return progression.ElixirDropsFromEnv().Excludes(ref.Codename, ref.TypeIDs) ||
		progression.BetaShopOnlyDegree9FromEnv().Excludes(ref.TypeIDs, class)
}

/*
================
treasureAdapterFixture

The adapter over a population with the three chests, its clock at now.
================
*/
func treasureAdapterFixture(t *testing.T, now *int64) *treasureWorld {
	t.Helper()
	template := monster.TemplateFromParts(map[uint32]monster.MonsterRef{
		1933: {RefObjID: 1933, Codename: "MOB_EVENT_PANDORA", TidWord: 0xc6, MaxHP: 54, BodyRadius: 6},
	}, nil)
	var specs []monster.TreasureChestSpec
	for _, rarity := range monster.TreasureRarities {
		specs = append(specs, monster.TreasureChestSpec{Rarity: rarity, Name: rarity.Label() + " Treasure Chest", MaxHP: 5,
			Model: "MOB_EVENT_PANDORA", ModelScale: 1})
	}
	built, err := monster.AppendTreasureChests(template, specs)
	if err != nil {
		t.Fatal(err)
	}
	monsters := simulation.NewMonsterState(built)
	monsters.SetTimeSource(func() time.Time { return time.UnixMilli(*now) })
	monsters.StartDivision(testMissionDivision)
	if _, ok := monsters.PopulationLease(testMissionDivision, instance.ID(domain.DefaultWorldInstance)); !ok {
		t.Fatal("no open world population")
	}
	return &treasureWorld{monsters: monsters, placed: map[treasureKey]*treasureChest{}, byGid: map[treasureGid]treasureKey{}}
}

/*
================
TestTreasureWorldPaysOnceAfterTheDestruction
================
*/
func TestTreasureWorldPaysOnceAfterTheDestruction(t *testing.T) {
	now := int64(100_000)
	world := treasureAdapterFixture(t, &now)
	world.Spawn(testMissionDivision, treasurerush.SpawnRequest{Key: "tr1:0", RefObjID: monster.TreasureChestRefID(monster.TreasureGolden),
		At: treasurerush.Placement{RegionID: 0x60a8, X: 1000, Y: 20, Z: 1000}, ReservationMs: 60_000, NowMs: now, Honor: 2,
		Contents: []treasurerush.Reward{{Codename: "ITEM_ETC_HP_POTION_01", Quantity: 3}}})
	chest, ok := world.chestOf(testMissionDivision, "tr1:0")
	if !ok || chest.gid == 0 {
		t.Fatal("the chest was not placed")
	}
	if fate := world.Fate(testMissionDivision, "tr1:0"); fate.State != treasurerush.FatePlaced {
		t.Fatalf("a standing chest reads %+v", fate)
	}
	plans := make([]simulation.MonsterDamagePlan, 5)
	for i := range plans {
		plans[i] = simulation.MonsterDamagePlan{GID: chest.gid, CreditGID: 1, Damage: 1}
	}
	if results := world.monsters.ApplyDamageSequence(testMissionDivision, chest.gid, 5, plans); len(results) != 5 || !results[4].Fatal {
		t.Fatalf("five hits = %+v", results)
	}
	if fate := world.Fate(testMissionDivision, "tr1:0"); fate.State != treasurerush.FatePlaced {
		t.Fatalf("an unpaid destruction reads %+v before the grace", fate)
	}
	kill := action.TreasureChestKill{Division: testMissionDivision, Gid: chest.gid, Winner: "Rebrax", NowMs: now}
	paid := world.destroyed(kill)
	if len(paid.Items) != 1 || paid.Items[0].Count != 3 || paid.Reservation != time.Minute ||
		paid.Honor != 2 || paid.HonorRef != "treasure-rush:tr1:0" {
		t.Fatalf("payment = %+v", paid)
	}
	if again := world.destroyed(kill); len(again.Items) != 0 || again.Honor != 0 {
		t.Fatalf("a second answer paid %+v", again)
	}
	if fate := world.Fate(testMissionDivision, "tr1:0"); fate.State != treasurerush.FateDestroyed || fate.Winner != "Rebrax" {
		t.Fatalf("a paid destruction reads %+v", fate)
	}
}

/*
================
TestTreasureWorldGraceEndsAnUnpaidDestruction

A destruction no settlement answered (no player landed it) still ends
the chest once the grace passes.
================
*/
func TestTreasureWorldGraceEndsAnUnpaidDestruction(t *testing.T) {
	now := int64(100_000)
	world := treasureAdapterFixture(t, &now)
	world.Spawn(testMissionDivision, treasurerush.SpawnRequest{Key: "tr1:1", RefObjID: monster.TreasureChestRefID(monster.TreasureBronze),
		At: treasurerush.Placement{RegionID: 0x60a8, X: 1000, Y: 20, Z: 1000}, NowMs: now})
	chest, _ := world.chestOf(testMissionDivision, "tr1:1")
	plans := make([]simulation.MonsterDamagePlan, 5)
	for i := range plans {
		plans[i] = simulation.MonsterDamagePlan{GID: chest.gid, Damage: 1}
	}
	world.monsters.ApplyDamageSequence(testMissionDivision, chest.gid, 5, plans)
	now += treasureSettleGrace.Milliseconds() - 1
	if fate := world.Fate(testMissionDivision, "tr1:1"); fate.State != treasurerush.FatePlaced {
		t.Fatalf("before the grace: %+v", fate)
	}
	now++
	if fate := world.Fate(testMissionDivision, "tr1:1"); fate.State != treasurerush.FateDestroyed || fate.Winner != "" {
		t.Fatalf("after the grace: %+v", fate)
	}
}

/*
================
bootBuiltTreasureWorld

The chests as the boot really builds them, behind the real adapter:
the file's specs through AppendTreasureChests, read back by
treasureWorld.BootChests. Fields and items always pass.
================
*/
type bootBuiltTreasureWorld struct {
	*treasureWorld
}

func (w bootBuiltTreasureWorld) FieldKnown(string) bool { return true }
func (w bootBuiltTreasureWorld) Grounds(string) []treasurerush.Ground {
	return []treasurerush.Ground{{Codename: "MOB_DEV_GROUND"}}
}
func (w bootBuiltTreasureWorld) CheckItem(string, int) error { return nil }

/*
================
TestTreasureRushFilesAcceptTheChestsTheBootBuilt

Each shipped file validates against the chests its own boot built: the
size the boot keeps as a float32 (Silver x1.2) must not refuse it.
================
*/
func TestTreasureRushFilesAcceptTheChestsTheBootBuilt(t *testing.T) {
	for _, name := range []string{
		"config/servermissions/servermissions.dev.json",
		"config/servermissions/servermissions.treasure-local-test.json",
	} {
		data := readMissionFile(t, name)
		specs, err := treasurerush.BootChests(data)
		if err != nil {
			t.Fatal(err)
		}
		template := monster.TemplateFromParts(map[uint32]monster.MonsterRef{
			1933: {RefObjID: 1933, Codename: "MOB_EVENT_PANDORA", TidWord: 0xc6, MaxHP: 54, BodyRadius: 6},
		}, nil)
		built, err := monster.AppendTreasureChests(template, specs)
		if err != nil {
			t.Fatal(err)
		}
		world := bootBuiltTreasureWorld{&treasureWorld{monsters: simulation.NewMonsterState(built)}}
		var config struct {
			Events []servermission.EventDef `json:"events"`
		}
		if err := json.Unmarshal(data, &config); err != nil {
			t.Fatal(err)
		}
		handler := treasurerush.Handler{World: world}
		for _, def := range config.Events {
			if def.Kind != treasurerush.Kind {
				continue
			}
			if err := handler.Validate(def); err != nil {
				t.Errorf("%s: %v", name, err)
			}
		}
	}
}
