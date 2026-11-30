/*
===========================================================================

temple_trigger_test.go - the in-world engine through its runtime hooks

===========================================================================
*/
package action

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
)

/*
================
templeTriggerDocument

A staged projection for worlds 63-84. World 63 carries the five behaviours
the acceptance list names; every other world carries its entrance notice.
================
*/
func templeTriggerDocument() map[string]any {
	worlds := map[string]any{}
	for world := temple.FirstWorldID; world <= temple.LastWorldID; world++ {
		triggers := []any{map[string]any{
			"id": 370 + world, "codeName": "TRI_NOTICE", "repeat": true, "event": "WORLD_ENTRANCE",
			"actions": []any{
				map[string]any{"kind": "MESSAGE_NOTIFY_WINDOW", "delayMs": 20000,
					"text": "UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_MONSTER_KILL", "target": "EVENT_USER"},
				map[string]any{"kind": "MESSAGE_SYSTEM_WINDOW", "delayMs": 0,
					"text": "UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_MONSTER_KILL", "target": "EVENT_USER"},
			},
		}}
		if world == temple.FirstWorldID {
			triggers = append(triggers,
				map[string]any{
					"id": 17, "codeName": "TRI_HIVE", "repeat": false, "event": "MONSTER_KILL",
					"condition": map[string]any{"kind": "HIVE_KILL", "hive": 679},
					"actions":   []any{map[string]any{"kind": "ACTIVE_NEST", "delayMs": 0, "nest": 30115}},
				},
				map[string]any{
					"id": 20, "codeName": "TRI_GATE", "repeat": false, "event": "MONSTER_KILL",
					"condition": map[string]any{"kind": "HIVE_KILL", "hive": 684},
					"actions": []any{
						map[string]any{"kind": "SWITCH_EVENTZONE", "delayMs": 0,
							"zone": "POS_STRUCTURE_GOD_BIG_GATE_TOGUI_1", "open": true},
						map[string]any{"kind": "MESSAGE_NOTIFY_WINDOW", "delayMs": 0,
							"text": "UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR", "target": "ALL"},
						map[string]any{"kind": "MESSAGE_SYSTEM_WINDOW", "delayMs": 0,
							"text": "UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR", "target": "ALL"},
					},
				},
				map[string]any{
					"id": 30, "codeName": "TRI_BOSS", "repeat": false, "event": "MONSTER_KILL",
					"condition": map[string]any{"kind": "MONSTER_KILL", "codeName": "MOB_GOD_GHOST_UNDINE_BOSS"},
					"actions": []any{map[string]any{
						"kind": "LOAD_MONSTER", "delayMs": 0, "codeName": "MOB_GOD_GHOST_CURSE_A1",
						"count": 1, "unused": 6, "probability": 1, "target": "EVENT_USER",
					}},
				})
		}
		worlds[itoaWorld(world)] = triggers
	}
	return map[string]any{
		"format": "opensro-temple-trigger-source-v1", "sourceSHA256": "test", "worlds": worlds,
		"hives": map[string]any{
			"679": map[string]any{"nests": []any{30121}, "total": 1},
			"684": map[string]any{"nests": []any{30126}, "total": 1},
		},
		"zones": map[string]any{"POS_STRUCTURE_GOD_BIG_GATE_TOGUI_1": map[string]any{
			"id": 236, "structure": "STRUCTURE_GOD_BIG_GATE_TOGUI_1", "param1": 4, "param2": 2,
		}},
		"activeNests": []any{30115},
		"notices": []any{
			"UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_MONSTER_KILL",
			"UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR",
		},
	}
}

/*
================
itoaWorld
================
*/
func itoaWorld(value int) string {
	const digits = "0123456789"
	if value < 10 {
		return string(digits[value])
	}
	return string([]byte{digits[value/10], digits[value%10]})
}

/*
================
loadTempleTestDefinitions
================
*/
func loadTempleTestDefinitions(t *testing.T) *temple.Definitions {
	t.Helper()
	data, err := json.Marshal(templeTriggerDocument())
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "temple-triggers.json")
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	defs, err := temple.LoadDefinitions(path)
	if err != nil {
		t.Fatal(err)
	}
	return defs
}

/*
================
newTempleTriggerRuntime

One character in layer 1 of world 63 with a hive mob, a dormant nest, a
gate structure and a codename boss.
================
*/
func newTempleTriggerRuntime(t *testing.T) (*Runtime, *fakeClock, instance.Lease) {
	return newTempleTriggerRuntimeWithEntry(t, true)
}

/*
================
newTempleTriggerRuntimeWithEntry

The same fixture with the entry switch explicitly on or off. Off loads no
trigger data, so a SpawnType 1 nest stays armed and kills fire nothing.
================
*/
func newTempleTriggerRuntimeWithEntry(t *testing.T, entry bool) (*Runtime, *fakeClock, instance.Lease) {
	t.Helper()
	if entry {
		t.Setenv(monster.EnvForgottenWorldEntry, "on")
	} else {
		t.Setenv(monster.EnvForgottenWorldEntry, "off")
	}
	t.Setenv(monster.EnvCap110Temple, "on")
	if err := instance.RegisterPortOnly(instance.TempleDefinitions()); err != nil {
		t.Fatal(err)
	}
	var defs *temple.Definitions
	if entry {
		defs = loadTempleTestDefinitions(t)
	}
	world, _, ok := temple.Entry(temple.FirstWorldID)
	if !ok {
		t.Fatal("world fixture")
	}
	c := instanceWorldTestCharacter(21, "TriggerHero")
	c.Level = testInt64(int64(world.MinLevel))
	rt, clock := newInstanceWorldRuntime(t, c)
	refs := map[uint32]monster.MonsterRef{
		1: {RefObjID: 1, Codename: "MOB_GOD_TOGUI_HIVE", MaxHP: 100, Level: uint8(world.MinLevel)},
		2: {RefObjID: 2, Codename: "MOB_GOD_TOGUI_DORMANT", MaxHP: 100, Level: uint8(world.MinLevel)},
		3: {RefObjID: 3, Codename: "STRUCTURE_GOD_BIG_GATE_TOGUI_1", MaxHP: 100, Structure: true, TypeID4: 4},
		4: {RefObjID: 4, Codename: "MOB_GOD_GHOST_UNDINE_BOSS", MaxHP: 100, Level: uint8(world.MinLevel)},
		5: {RefObjID: 5, Codename: "MOB_GOD_GHOST_CURSE_A1", MaxHP: 100, Level: uint8(world.MinLevel)},
	}
	point := func(ref uint32) monster.SpawnPoint {
		return monster.SpawnPoint{RefObjID: ref, RegionID: 32484, X: 1063, Y: 693, Z: 1125}
	}
	nests := []monster.NestRow{
		{NestID: 30121, WorldCode: world.CodeName, SpawnPoint: point(1), MaxCount: 1, PolicyPinned: true},
		{NestID: 30126, WorldCode: world.CodeName, SpawnPoint: point(1), MaxCount: 1, PolicyPinned: true},
		{NestID: 30115, WorldCode: world.CodeName, SpawnPoint: point(2), MaxCount: 1, PolicyPinned: true, SpawnType: 1},
		{NestID: 30116, WorldCode: "INS_GOD_TOGUI_35_50_LEVEL_2", SpawnPoint: point(2), MaxCount: 1, PolicyPinned: true, SpawnType: 1},
		{NestID: 90000, WorldCode: world.CodeName, SpawnPoint: point(3), MaxCount: 1, PolicyPinned: true, EventStructID: 236},
	}
	template := monster.TemplateFromParts(refs, nests)
	if entry {
		template.TempleTriggers = defs
	}
	rt.Monsters = simulation.NewMonsterState(template)
	rt.Monsters.SetTimeSource(clock.Now)
	rt.Monsters.SetRandomSource(func() float64 { return 0.5 })
	admitInstanceWorldCharacter(t, rt, c, 1, simulation.ChinaStartProfile())
	lease, status := rt.OpenInstanceWorld(InstanceOpenRequest{Division: testDivision, Definition: instance.DefinitionID(world.ID)})
	if status != instance.Success {
		t.Fatalf("open world: status %d", status)
	}
	if status := rt.TransferCharacterToInstance(testDivision, c, lease, simulation.Spawn{RegionID: 32484, X: 1063, Y: 693, Z: 1125}); status != instance.Success {
		t.Fatalf("transfer: status %d", status)
	}
	rt.Monsters.AdvancePopulation(clock.NowMs() + monster.NestHiveTickMs)
	return rt, clock, lease
}

/*
================
materializedNest
================
*/
func materializedNest(t *testing.T, rt *Runtime, lease instance.Lease, nestID uint32) monster.Instance {
	t.Helper()
	for _, actor := range rt.Monsters.PopulationInstances(testDivision, lease, []uint16{32484}) {
		if actor.Nest.NestID == nestID {
			return actor
		}
	}
	return monster.Instance{}
}

/*
================
TestTempleTriggerActivateNestAndHiveTotal
================
*/
func TestTempleTriggerActivateNestAndHiveTotal(t *testing.T) {
	rt, clock, lease := newTempleTriggerRuntime(t)
	if dormant := materializedNest(t, rt, lease, 30115); dormant.Gid != 0 {
		t.Fatal("dormant nest spawned before its trigger")
	}
	if rt.Monsters.ActivateNest(testDivision, lease, 30116) {
		t.Fatal("activated a nest from another world")
	}
	hive := materializedNest(t, rt, lease, 30121)
	if hive.Gid == 0 {
		t.Fatal("hive monster did not spawn")
	}
	killer := rt.findCharacter(testDivision, "TriggerHero")
	rt.triggerTempleKill(testDivision, killer, hive, clock.NowMs())
	rt.Monsters.AdvancePopulation(clock.NowMs() + 2*monster.NestHiveTickMs)
	if dormant := materializedNest(t, rt, lease, 30115); dormant.Gid == 0 {
		t.Fatal("activated nest did not spawn")
	}
}

/*
================
TestTempleTriggerGateNoticesAndFireOnce
================
*/
func TestTempleTriggerGateNoticesAndFireOnce(t *testing.T) {
	rt, clock, lease := newTempleTriggerRuntime(t)
	killer := rt.findCharacter(testDivision, "TriggerHero")
	hive := materializedNest(t, rt, lease, 30126)
	if hive.Gid == 0 {
		t.Fatal("second hive monster did not spawn")
	}
	gate := materializedNest(t, rt, lease, 90000)
	if gate.Gid == 0 || gate.StructureState != 0 {
		t.Fatalf("gate fixture %+v", gate)
	}
	rt.triggerTempleKill(testDivision, killer, hive, clock.NowMs())
	opened, live := rt.Monsters.Get(testDivision, gate.Gid)
	if !live || opened.StructureState&2 == 0 {
		t.Fatal("gate did not open")
	}
	frames := rt.drainMonsterLegRecipients()
	var zone, notify, system bool
	for _, batch := range frames {
		for _, frame := range batch.Frames {
			switch {
			case frame.Opcode == 0x351E:
				zone = true
			case frame.Opcode == 0x300C && len(frame.Payload) > 2 && frame.Payload[2] == 1:
				notify = true
			case frame.Opcode == 0x300C && len(frame.Payload) > 2 && frame.Payload[2] == 2:
				system = true
			}
		}
	}
	if !zone || !notify || !system {
		t.Fatalf("gate frames zone=%v notify=%v system=%v", zone, notify, system)
	}
	rt.Monsters.AdvancePopulation(clock.NowMs())
	rt.triggerTempleKill(testDivision, killer, hive, clock.NowMs())
	if again := rt.drainMonsterLegRecipients(); len(again) != 0 {
		t.Fatalf("non-repeat trigger fired twice: %+v", again)
	}
}

/*
================
TestTempleTriggerEntrance
================
*/
func TestTempleTriggerEntrance(t *testing.T) {
	rt, clock, lease := newTempleTriggerRuntime(t)
	c := rt.findCharacter(testDivision, "TriggerHero")
	immediate := rt.triggerTempleEntrance(testDivision, c, lease, clock.NowMs())
	if len(immediate) != 1 || immediate[0].Opcode != 0x300C || immediate[0].Payload[2] != 2 {
		t.Fatalf("entrance system frame %+v", immediate)
	}
	rt.advanceTempleTriggers(clock.NowMs() + 20000)
	frames := rt.drainMonsterLegRecipients()
	if len(frames) != 1 || len(frames[0].Frames) != 1 || frames[0].Frames[0].Opcode != 0x300C {
		t.Fatalf("delayed notify %+v", frames)
	}
	if frames[0].Frames[0].Payload[2] != 1 {
		t.Fatalf("delayed frame is not the notify window: %x", frames[0].Frames[0].Payload)
	}
}

/*
================
TestTempleTriggerLoadMonster
================
*/
func TestTempleTriggerLoadMonster(t *testing.T) {
	rt, clock, lease := newTempleTriggerRuntime(t)
	c := rt.findCharacter(testDivision, "TriggerHero")
	gid, spawned := rt.Monsters.SpawnQuestMonsterGID(simulation.QuestMonsterSpawn{
		Division: testDivision, Population: lease, Codename: "MOB_GOD_GHOST_UNDINE_BOSS",
		Position: simulation.Spawn{RegionID: 32484, X: 1063, Y: 693, Z: 1125}, FixedPosition: true, NowMs: clock.NowMs(),
	})
	if !spawned {
		t.Fatal("boss fixture")
	}
	boss, _ := rt.Monsters.Get(testDivision, gid)
	rt.triggerTempleKill(testDivision, c, boss, clock.NowMs())
	found := false
	expected := rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, clock.NowMs())
	for _, actor := range rt.Monsters.PopulationInstances(testDivision, lease, []uint16{32484}) {
		if actor.Ref.Codename == "MOB_GOD_GHOST_CURSE_A1" {
			found = true
			if actor.Spawn.RegionID != expected.RegionID || actor.Spawn.X != expected.X ||
				actor.Spawn.Y != expected.Y || actor.Spawn.Z != expected.Z {
				t.Fatalf("curse ghost at %+v, want the target player %+v", actor.Spawn, expected)
			}
		}
	}
	if !found {
		t.Fatal("load-monster spawned no curse ghost")
	}
}

/*
================
TestTempleTriggerSecondLayerUnaffected
================
*/
func TestTempleTriggerSecondLayerUnaffected(t *testing.T) {
	rt, clock, first := newTempleTriggerRuntime(t)
	second, status := rt.OpenInstanceWorld(InstanceOpenRequest{Division: testDivision, Definition: first.ID.Definition()})
	if status != instance.Success {
		t.Fatalf("second layer: status %d", status)
	}
	rt.Monsters.AdvancePopulation(clock.NowMs() + monster.NestHiveTickMs)
	killer := rt.findCharacter(testDivision, "TriggerHero")
	firstHive := materializedNest(t, rt, first, 30126)
	secondGate := materializedNest(t, rt, second, 90000)
	if firstHive.Gid == 0 || secondGate.Gid == 0 {
		t.Fatal("layer fixture")
	}
	rt.triggerTempleKill(testDivision, killer, firstHive, clock.NowMs())
	gate, live := rt.Monsters.Get(testDivision, secondGate.Gid)
	if !live || gate.StructureState != 0 {
		t.Fatal("first layer's trigger opened the second layer's gate")
	}
}

/*
================
TestTempleTriggerCompanionKill

A pet's fatal blow reaches the general settlement path with no player
actor; the winning representative (the pet's owner) is the event user.
================
*/
func TestTempleTriggerCompanionKill(t *testing.T) {
	rt, clock, lease := newTempleTriggerRuntime(t)
	c := rt.findCharacter(testDivision, "TriggerHero")
	hive := materializedNest(t, rt, lease, 30126)
	gate := materializedNest(t, rt, lease, 90000)
	if hive.Gid == 0 || gate.Gid == 0 {
		t.Fatal("layer fixture")
	}
	roster := rt.monsterRewardRoster(testDivision, c, clock.NowMs())
	roster.companionKill = true
	owner := enterworld.ObjectIDForCharacter(c)
	impact := simulation.MonsterDamageResult{Instance: hive, Fatal: true, Population: lease,
		Contributions: []simulation.MonsterContribution{{CreditGID: owner, Damage: 100}}}
	rt.settleMonsterInsideDoor(testDivision, nil, roster, impact, monster.Pose{RegionID: 32484, X: 1063, Y: 693, Z: 1125}, clock.NowMs())
	row, live := rt.Monsters.Get(testDivision, gate.Gid)
	if !live || row.StructureState&2 == 0 {
		t.Fatal("a companion kill did not advance the layer's trigger")
	}
}

/*
================
TestTempleTriggerDelayedActionDropsWithClosedLayer
================
*/
func TestTempleTriggerDelayedActionDropsWithClosedLayer(t *testing.T) {
	rt, clock, lease := newTempleTriggerRuntime(t)
	c := rt.findCharacter(testDivision, "TriggerHero")
	rt.triggerTempleEntrance(testDivision, c, lease, clock.NowMs())
	rt.CloseInstanceWorld(testDivision, lease)
	rt.advanceTempleTriggers(clock.NowMs() + 20000)
	if frames := rt.drainMonsterLegRecipients(); len(frames) != 0 {
		t.Fatalf("closed layer received a delayed action: %+v", frames)
	}
}

/*
================
TestTempleTriggerDelayedActionDropsWithReusedSlot
================
*/
func TestTempleTriggerDelayedActionDropsWithReusedSlot(t *testing.T) {
	rt, clock, lease := newTempleTriggerRuntime(t)
	c := rt.findCharacter(testDivision, "TriggerHero")
	rt.triggerTempleEntrance(testDivision, c, lease, clock.NowMs())
	if !rt.Monsters.ReleasePopulation(testDivision, lease) {
		t.Fatal("release fixture")
	}
	reused, status := rt.OpenInstanceWorld(InstanceOpenRequest{Division: testDivision, Definition: lease.ID.Definition()})
	if status != instance.Success || reused.ID != lease.ID || reused == lease {
		t.Fatalf("slot reuse fixture: %+v %+v status %d", reused, lease, status)
	}
	rt.advanceTempleTriggers(clock.NowMs() + 20000)
	if frames := rt.drainMonsterLegRecipients(); len(frames) != 0 {
		t.Fatalf("reused slot received a stale action: %+v", frames)
	}
}

/*
================
TestTempleDormantNestStaysActiveWithEntryOff

Criterion 1: with the entry switch off no trigger data loads, so a SpawnType 1
temple nest is an ordinary nest and hatches on its first callback.
================
*/
func TestTempleDormantNestStaysActiveWithEntryOff(t *testing.T) {
	rt, _, lease := newTempleTriggerRuntimeWithEntry(t, false)
	if nest := materializedNest(t, rt, lease, 30115); nest.Gid == 0 {
		t.Fatal("SpawnType 1 temple nest stayed dormant with the entry switch off")
	}
}

/*
================
TestTempleKillFiresNothingWithEntryOff

Criterion 1: a hive-total kill in a temple layer queues no trigger frame and
leaves the gate closed when no trigger data is loaded.
================
*/
func TestTempleKillFiresNothingWithEntryOff(t *testing.T) {
	rt, clock, lease := newTempleTriggerRuntimeWithEntry(t, false)
	killer := rt.findCharacter(testDivision, "TriggerHero")
	hive := materializedNest(t, rt, lease, 30126)
	gate := materializedNest(t, rt, lease, 90000)
	if hive.Gid == 0 || gate.Gid == 0 {
		t.Fatal("layer fixture")
	}
	roster := rt.monsterRewardRoster(testDivision, killer, clock.NowMs())
	owner := enterworld.ObjectIDForCharacter(killer)
	impact := simulation.MonsterDamageResult{Instance: hive, Fatal: true, Population: lease,
		Contributions: []simulation.MonsterContribution{{CreditGID: owner, Damage: 100}}}
	rt.settleMonsterInsideDoor(testDivision, killer, roster, impact, monster.Pose{RegionID: 32484, X: 1063, Y: 693, Z: 1125}, clock.NowMs())
	row, live := rt.Monsters.Get(testDivision, gate.Gid)
	if !live || row.StructureState != 0 {
		t.Fatal("a kill opened the gate with the entry switch off")
	}
	for _, batch := range rt.drainMonsterLegRecipients() {
		for _, frame := range batch.Frames {
			if frame.Opcode == wire.OpEventZoneState || frame.Opcode == wire.OpEventNotice {
				t.Fatalf("a trigger frame was queued with the entry switch off: %+v", frame)
			}
		}
	}
}
