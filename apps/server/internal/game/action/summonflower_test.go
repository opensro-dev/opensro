/*
===========================================================================

summonflower_test.go - the Magic POP summon flowers through the item-use door

A served flower spends one item, stands its structure kind where the player
clicked, plants the kind's field there and starts the row's reuse delay.
Every refusal spends nothing and starts no delay. The field holds its
recipients while they stand in it and lets go of whoever leaves or outlives
it.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"math"
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// The served flower's kind, its skill and the fixture's battlefield region.
const (
	summonFlowerTestKind   = "STRUCTURE_SUMMON_FLOWER_02"
	summonFlowerTestTaunt  = "STRUCTURE_SUMMON_FLOWER_01"
	summonFlowerTestSkill  = 61001
	summonFlowerTestRef    = 9970
	summonFlowerTestRegion = uint16(0x655e)
)

// summonFlowerTypeIDs is the flower family's TypeID word.
var summonFlowerTypeIDs = [4]int64{3, 3, 3, 20}

/*
================
summonFlowerItemRef

One flower item row: its first parameter description names the structure
kind, its COOLTIME descriptor is the ten-minute reuse delay.
================
*/
func summonFlowerItemRef(codename, kind string, refObjID uint32) *enterworld.ItemRef {
	ref := &enterworld.ItemRef{
		RefObjID: refObjID, Codename: codename, TypeIDs: summonFlowerTypeIDs, Country: 3,
		NativeFields: enterworld.NewNativeFields(map[string]float64{
			"canUse": 1, "useCooldownDuration528": 600000, "useCooldownGroup524": 0,
		}),
	}
	ref.ParamDescriptions[0] = kind
	return ref
}

/*
================
summonFlowerSkillRow

The kind's default skill as the loader would project it. The compiler is
covered by enterworld's own tests; here the row carries the compiled
projection the field owner reads.
================
*/
func summonFlowerSkillRow(selectWord, pulseMs uint32) enterworld.SkillRow {
	return enterworld.SkillRow{
		ID: summonFlowerTestSkill, Codename: "SKILL_SUMMON_FLOWER_TEST", Group: 7,
		EffectDurationMs: 600000,
		TimedEffect: enterworld.SkillTimedEffect{
			Pinned: true,
			Field: enterworld.SkillRecipientArea{
				Present: true, Radius: 200, MaxTargets: 8, Select: selectWord, PulseMs: pulseMs,
			},
		},
	}
}

/*
================
summonFlowerFixture

The combat fixture's character in an admitted population, holding two of
the flower, with its kind and its victim in the monster template. The kind's
field is the row the caller supplies.
================
*/
func summonFlowerFixture(t *testing.T, skill enterworld.SkillRow) (*Runtime, *fakeClock, *enterworld.Character, *enterworld.ItemRef) {
	t.Helper()
	return summonFlowerFixtureTuned(t, skill, nil)
}

/*
================
summonFlowerFixtureTuned

summonFlowerFixture with the victim's reference tuned first (nil: none).
================
*/
func summonFlowerFixtureTuned(t *testing.T, skill enterworld.SkillRow, tune func(*monster.MonsterRef)) (*Runtime, *fakeClock, *enterworld.Character, *enterworld.ItemRef) {
	t.Helper()
	return summonFlowerFixtureOf(t, skill, summonFlowerTestKind, tune)
}

/*
================
summonFlowerFixtureOf

summonFlowerFixtureTuned for a named structure kind: the item names it and
the template carries it.
================
*/
func summonFlowerFixtureOf(t *testing.T, skill enterworld.SkillRow, flowerKind string, tune func(*monster.MonsterRef)) (*Runtime, *fakeClock, *enterworld.Character, *enterworld.ItemRef) {
	t.Helper()
	rt, clock, c, victim := newCombatTestRuntimeMonsterTuned(t, 5000, 1, 0, tune)
	region := int64(summonFlowerTestRegion)
	c.World.Spawn.RegionID = &region
	// The live pose comes from the world store, seeded before this fixture
	// moved the character: move it there too.
	rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
		func() simulation.WorldState { return simulation.SeedWorldState(c) },
		func(world *simulation.WorldState) {
			world.Spawn = simulation.Spawn{RegionID: summonFlowerTestRegion, X: 960, Y: 20, Z: 458}
		})
	ref := summonFlowerItemRef("ITEM_ETC_SUMMON_FLOWER_02", flowerKind, summonFlowerTestRef)
	rt.deps.ItemReferences().(staticItemSource)[ref.Codename] = ref
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
		Slot: 23, RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 2,
	})
	rt.deps.SkillData().(staticSkillSource)[skill.ID] = skill

	kind := monster.MonsterRef{RefObjID: 2, Codename: flowerKind, Name: flowerKind,
		TidWord: 0xc6, TypeID4: 8, Level: 1, MaxHP: 100000, WalkSpeed: 0, RunSpeed: 0,
		DefaultSkillIDs: [10]uint32{skill.ID}}
	victimRef := victim.Ref
	monsters := simulation.NewMonsterState(monster.TemplateFromParts(
		map[uint32]monster.MonsterRef{victimRef.RefObjID: victimRef, kind.RefObjID: kind},
		[]monster.NestRow{{
			SpawnPoint: monster.SpawnPoint{
				RefObjID: victimRef.RefObjID, RegionID: summonFlowerTestRegion, X: 963, Y: 20, Z: 458,
			},
			MaxCount: 1,
		}},
	))
	monsters.SetTimeSource(clock.Now)
	monsters.StartDivision(testDivision)
	monsters.AdvancePopulation(monsters.CurrentTimeMillis())
	rt.Monsters = monsters
	// The replaced population needs the context NewRuntime installs on the
	// one it was handed, so field statuses resolve their source as a hit's do.
	monsters.SetAbnormalContext(monsterAbnormalContext{rt})
	if err := rt.admitPopulationSession(testDivision, c.Name, 1); err != nil {
		t.Fatal(err)
	}
	return rt, clock, c, ref
}

/*
================
summonFlowerBody

The 0x75BD body: the three native bytes and the 14-byte placement tail.
================
*/
func summonFlowerBody(slot uint8, typeFlags uint16, point simulation.Spawn) []byte {
	body := make([]byte, 3+summonFlowerTailBytes)
	body[0] = slot
	binary.LittleEndian.PutUint16(body[1:3], typeFlags)
	binary.LittleEndian.PutUint16(body[3:5], point.RegionID)
	binary.LittleEndian.PutUint32(body[5:9], math.Float32bits(float32(point.X)))
	binary.LittleEndian.PutUint32(body[9:13], math.Float32bits(float32(point.Y)))
	binary.LittleEndian.PutUint32(body[13:17], math.Float32bits(float32(point.Z)))
	return body
}

/*
================
flowerClickPoint

The fixture's live pose plus an offset, as the client would pick it.
================
*/
func flowerClickPoint(rt *Runtime, c *enterworld.Character, dx, dy float64) simulation.Spawn {
	at := rt.liveSpawn(simulation.WorldKey(testDivision, c.Name), c, rt.Now().UnixMilli())
	at.X += dx
	at.Y += dy
	return at
}

/*
================
summonFlowerSuccess

Whether result is the ordinary success answer for the slot.
================
*/
func summonFlowerSuccess(result OpResult, slot uint8) bool {
	return len(result.Frames) != 0 && result.Frames[0].Opcode == wire.OpItemUseResponse &&
		result.Frames[0].Payload[0] == wire.ResultSuccess && result.Frames[0].Payload[1] == slot
}

/*
================
summonFlowerActor

The one live actor of a codename in the division.
================
*/
func summonFlowerActor(t *testing.T, rt *Runtime, codename string) monster.Instance {
	t.Helper()
	for _, actor := range rt.Monsters.MaterializedInstances(testDivision) {
		if actor.Ref.Codename == codename {
			return actor
		}
	}
	t.Fatalf("no live %s", codename)
	return monster.Instance{}
}

/*
================
summonFlowerVictim

The nest-bred fixture monster in the flower's region.
================
*/
func summonFlowerVictim(t *testing.T, rt *Runtime) monster.Instance {
	t.Helper()
	instances := rt.Monsters.InstancesInRegions(testDivision, []uint16{summonFlowerTestRegion})
	for _, actor := range instances {
		if !strings.HasPrefix(actor.Ref.Codename, summonFlowerKindPrefix) {
			return actor
		}
	}
	t.Fatal("the fixture has no victim monster")
	return monster.Instance{}
}

/*
================
summonFlowerRefused

One use that must answer the ordinary failure, with nothing spent.
================
*/
func summonFlowerRefused(t *testing.T, rt *Runtime, c *enterworld.Character, ref *enterworld.ItemRef, point simulation.Spawn) {
	t.Helper()
	got := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), point))
	if !itemUseRefused(got) {
		t.Fatalf("refusal answered %+v (%q)", got.Frames, got.DiagnosticRefusal)
	}
}

/*
================
TestSummonFlowerAdmissionIsTheTypeID

The flower family is the TypeID 3/3/3/20, never a codename or a reference.
================
*/
func TestSummonFlowerAdmissionIsTheTypeID(t *testing.T) {
	ref := &enterworld.ItemRef{Codename: "ITEM_ANY", TypeIDs: summonFlowerTypeIDs}
	if got := admittedItemUseFamily(ref); got != itemUseSummonFlower {
		t.Fatalf("3/3/3/20 admitted as %d, want the flower family", got)
	}
	neighbour := &enterworld.ItemRef{Codename: "ITEM_ANY", TypeIDs: [4]int64{3, 3, 3, 21}}
	if got := admittedItemUseFamily(neighbour); got == itemUseSummonFlower {
		t.Fatal("3/3/3/21 admitted as a flower")
	}
}

/*
================
TestSummonFlowerUseSpawnsSpendsAndStartsTheDelay

A valid point within 10 m spends one item, stands the kind there, plants
its field at the flower and answers success. The second use of the same
row is refused inside the delay without spending.
================
*/
func TestSummonFlowerUseSpawnsSpendsAndStartsTheDelay(t *testing.T) {
	rt, _, c, ref := summonFlowerFixture(t, summonFlowerSkillRow(enterworld.SelectCaster|enterworld.SelectParty, 0))
	point := flowerClickPoint(rt, c, 3, 0)
	result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), point))
	if !summonFlowerSuccess(result, 23) {
		t.Fatalf("use refused: %q %+v", result.DiagnosticRefusal, result.Frames)
	}
	flower := summonFlowerActor(t, rt, summonFlowerTestKind)
	if flower.BodyStatus != summonFlowerBodyStatus || flower.Nest.Aggressive || flower.Nest.HasControls ||
		flower.Nest.NativeTacticsFlags != 0 || flower.Ref.DefaultSkillIDs != [10]uint32{} {
		t.Fatalf("the flower is not inert scenery: body %d tactics %+v", flower.BodyStatus, flower.Nest)
	}
	if math.Abs(flower.Spawn.X-point.X) > 0.01 || math.Abs(flower.Spawn.Z-point.Z) > 0.01 {
		t.Fatalf("landed at %+v, want the picked point %+v", flower.Spawn, point)
	}
	objects := rt.SkillObjects.Snapshot()
	if len(objects) != 1 || !objects[0].Program.Field || objects[0].AnchorGID != flower.Gid ||
		objects[0].Spawn.Region != point.RegionID || objects[0].Program.Radius != 200 ||
		objects[0].Program.MaxTargets != 8 || objects[0].Program.DurationMs != 600000 {
		t.Fatalf("the flower's field %+v", objects)
	}
	if held := summonScrollRowLeft(c, ref.Codename); held != 1 {
		t.Fatalf("held %d flowers after one use, want 1", held)
	}
	// The same row inside its delay: refused, nothing spent.
	retry := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), point))
	if len(retry.Frames) != 1 || retry.Frames[0].Payload[0] != wire.ResultError ||
		retry.Frames[0].Payload[1] != wire.ErrCodeItemReuseDelay {
		t.Fatalf("second use answered %+v, want the reuse delay", retry.Frames)
	}
	if held := summonScrollRowLeft(c, ref.Codename); held != 1 {
		t.Fatalf("the refused reuse spent a flower: %d left", held)
	}
}

/*
================
TestSummonFlowerDelayIsPerItemReference

Two flower rows (different RefObjIDs) share the kind and the skill; each
keeps its own reuse delay.
================
*/
func TestSummonFlowerDelayIsPerItemReference(t *testing.T) {
	rt, _, c, first := summonFlowerFixture(t, summonFlowerSkillRow(enterworld.SelectCaster|enterworld.SelectParty, 0))
	second := summonFlowerItemRef("ITEM_ETC_SUMMON_FLOWER_03", summonFlowerTestKind, summonFlowerTestRef+1)
	rt.deps.ItemReferences().(staticItemSource)[second.Codename] = second
	c.MissionInventory = append(c.MissionInventory, enterworld.InventoryRow{
		Slot: 24, RefObjID: second.RefObjID, Codename: second.Codename, TypeFlags: second.TypeFlags(), StackCount: 1,
	})
	point := flowerClickPoint(rt, c, 1, 0)
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, first.TypeFlags(), point)); !summonFlowerSuccess(result, 23) {
		t.Fatalf("first flower refused: %q", result.DiagnosticRefusal)
	}
	if result := rt.HandleItemUse(testDivision, c, summonFlowerBody(24, second.TypeFlags(), point)); !summonFlowerSuccess(result, 24) {
		t.Fatalf("the other flower was refused by the first row's delay: %q", result.DiagnosticRefusal)
	}
}

/*
================
TestSummonFlowerRefusalsSpendNothing

Every rule before the spend answers the ordinary item-use failure and
leaves the flower and its delay untouched: a wrong tail length, a point out
of range or off in height, a cave plane, a town, flower 01, and a kind the
shard does not hold.
================
*/
func TestSummonFlowerRefusalsSpendNothing(t *testing.T) {
	cases := []struct {
		name string
		run  func(t *testing.T, rt *Runtime, c *enterworld.Character, ref *enterworld.ItemRef)
	}{
		{"short tail", func(t *testing.T, rt *Runtime, c *enterworld.Character, ref *enterworld.ItemRef) {
			body := summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, 0, 0))
			if got := rt.HandleItemUse(testDivision, c, body[:len(body)-1]); got.DiagnosticRefusal == "" {
				t.Fatalf("a short tail was admitted: %+v", got.Frames)
			}
		}},
		{"long tail", func(t *testing.T, rt *Runtime, c *enterworld.Character, ref *enterworld.ItemRef) {
			body := append(summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, 0, 0)), 0)
			if got := rt.HandleItemUse(testDivision, c, body); got.DiagnosticRefusal == "" {
				t.Fatalf("a long tail was admitted: %+v", got.Frames)
			}
		}},
		{"out of range", func(t *testing.T, rt *Runtime, c *enterworld.Character, ref *enterworld.ItemRef) {
			// 11 m: 10 native units are 1 m, so 110 units is past the 10 m rule.
			summonFlowerRefused(t, rt, c, ref, flowerClickPoint(rt, c, 110, 0))
		}},
		{"too high", func(t *testing.T, rt *Runtime, c *enterworld.Character, ref *enterworld.ItemRef) {
			// 11 m above the user.
			summonFlowerRefused(t, rt, c, ref, flowerClickPoint(rt, c, 1, 110))
		}},
		{"cave plane", func(t *testing.T, rt *Runtime, c *enterworld.Character, ref *enterworld.ItemRef) {
			point := flowerClickPoint(rt, c, 1, 0)
			point.RegionID = 0x8006
			summonFlowerRefused(t, rt, c, ref, point)
		}},
		{"cave user outdoors point", func(t *testing.T, rt *Runtime, c *enterworld.Character, ref *enterworld.ItemRef) {
			// The crafted tail of a caved user: the dungeon bit cleared, so
			// the point names an outdoor region with the same coordinates.
			const cave = uint16(0x8006)
			region := int64(cave)
			c.World.Spawn.RegionID = &region
			rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
				func() simulation.WorldState { return simulation.SeedWorldState(c) },
				func(world *simulation.WorldState) { world.Spawn.RegionID = cave })
			point := flowerClickPoint(rt, c, 1, 0)
			point.RegionID = summonFlowerTestRegion
			summonFlowerRefused(t, rt, c, ref, point)
		}},
		{"town", func(t *testing.T, rt *Runtime, c *enterworld.Character, ref *enterworld.ItemRef) {
			region := int64(thiefTown)
			c.World.Spawn.RegionID = &region
			rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
				func() simulation.WorldState { return simulation.SeedWorldState(c) },
				func(world *simulation.WorldState) { world.Spawn.RegionID = thiefTown })
			summonFlowerRefused(t, rt, c, ref, flowerClickPoint(rt, c, 1, 0))
		}},
		{"missing kind", func(t *testing.T, rt *Runtime, c *enterworld.Character, ref *enterworld.ItemRef) {
			ref.ParamDescriptions[0] = "STRUCTURE_NOBODY_HAS_THIS"
			got := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, 1, 0)))
			if got.DiagnosticRefusal == "" {
				t.Fatalf("a missing kind was admitted: %+v", got.Frames)
			}
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rt, _, c, ref := summonFlowerFixture(t, summonFlowerSkillRow(enterworld.SelectCaster|enterworld.SelectParty, 0))
			tc.run(t, rt, c, ref)
			if held := summonScrollRowLeft(c, ref.Codename); held != 2 {
				t.Fatalf("a refusal spent a flower: %d left", held)
			}
			if len(rt.SkillObjects.Snapshot()) != 0 || len(detachedActors(rt)) != 0 {
				t.Fatal("a refusal left a field or a flower behind")
			}
			ref.ParamDescriptions[0] = summonFlowerTestKind
			back := int64(summonFlowerTestRegion)
			c.World.Spawn.RegionID = &back
			rt.Worlds.Update(simulation.WorldKey(testDivision, c.Name),
				func() simulation.WorldState { return simulation.SeedWorldState(c) },
				func(world *simulation.WorldState) { world.Spawn.RegionID = summonFlowerTestRegion })
			// No delay: the same row is served at a good point afterwards.
			good := rt.HandleItemUse(testDivision, c, summonFlowerBody(23, ref.TypeFlags(), flowerClickPoint(rt, c, 1, 0)))
			if !summonFlowerSuccess(good, 23) {
				t.Fatalf("the refusal started a delay: %q", good.DiagnosticRefusal)
			}
		})
	}
}

/*
================
siegeDefinitionID

The shipped fortress world (INS_FORT_JA) the fortress authority resolves.
================
*/
func siegeDefinitionID(t *testing.T) instance.DefinitionID {
	t.Helper()
	for _, definition := range instance.Shipped() {
		if definition.CodeName == "INS_FORT_JA" {
			return definition.ID
		}
	}
	t.Fatal("the shipped world catalog has no INS_FORT_JA")
	return 0
}

/*
================
TestSummonFlowerRefusedInAFortressWar

A point inside a fortress world whose war runs refuses with nothing spent.
================
*/
func TestSummonFlowerRefusedInAFortressWar(t *testing.T) {
	rt, _, c, ref := summonFlowerFixture(t, summonFlowerSkillRow(enterworld.SelectCaster|enterworld.SelectParty, 0))
	if err := rt.ConfigurePortals(gamedatatest.TextdataDir(t)); err != nil {
		t.Fatal(err)
	}
	packed := uint32(siegeDefinitionID(t))
	c.World.PackedInstance = &packed
	if !rt.Fortresses.WarActive(testDivision) {
		rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
	}
	summonFlowerRefused(t, rt, c, ref, flowerClickPoint(rt, c, 1, 0))
	if held := summonScrollRowLeft(c, ref.Codename); held != 2 {
		t.Fatalf("a fortress-war refusal spent a flower: %d left", held)
	}
}
