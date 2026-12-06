/*
===========================================================================

partysummonscroll_test.go - the party Monster Summon Scroll's kind and
refusals

===========================================================================
*/
package action

import (
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestPartySummonKindFollowsTheUsersLevel

The native table by the user's level, 30 to 110 (above 110 the top
row); nothing below 30; a kind the shard does not hold falls to the
nearest lower row it holds.
================
*/
func TestPartySummonKindFollowsTheUsersLevel(t *testing.T) {
	all := func(string) bool { return true }
	for level, want := range map[int64]string{
		30: "MOB_WC_HYEONGCHEON", 59: "MOB_KK_YETI", 60: "MOB_KK_YETI_CLON", 80: "MOB_RM_WINGTRIBE",
		100: "MOB_TQ_MANGNYANG", 110: "MOB_SD_SOPEDU", 130: "MOB_SD_SOPEDU",
	} {
		if got, ok := partySummonKind(level, all); !ok || got != want {
			t.Fatalf("level %d: %q, want %q", level, got, want)
		}
	}
	if _, ok := partySummonKind(29, all); ok {
		t.Fatal("level 29 summoned")
	}
	// A v1.150 shard without the Qin-Shi tomb floors or Egypt: the level-
	// 110 user falls to the highest row it holds (level 87's).
	native := func(codename string) bool {
		return codename[:7] != "MOB_TQ_" && codename[:7] != "MOB_SD_"
	}
	if got, ok := partySummonKind(110, native); !ok || got != "MOB_RM_WINGTRIBESPEAR" {
		t.Fatalf("fallback %q", got)
	}
	if _, ok := partySummonKind(90, func(string) bool { return false }); ok {
		t.Fatal("a shard without any kind summoned")
	}
	if len(partySummonKinds) != 81 {
		t.Fatalf("%d rows, want the native 81", len(partySummonKinds))
	}
}

/*
================
TestPartySummonScrollRefusesBeforeSpending

Out of So-Ok's Christmas Gift's mode, and below level 30, the scroll is
refused and stays in the bag; the scroll is one of So-Ok's gifts.
================
*/
func TestPartySummonScrollRefusesBeforeSpending(t *testing.T) {
	c := testCharacter()
	c.MissionInventory = []enterworld.InventoryRow{{Slot: 20, RefObjID: 10148, Codename: PartySummonScrollItem,
		TypeFlags: wire.PackTypeFlags(3, 3, 15, 2), StackCount: 2}}
	use := persistentSummonUse{division: testDivision, character: c, row: 0, request: wire.ItemUseRequest{Slot: 20}}

	rt := sookChristmasRuntime(t, c, true)
	t.Setenv(progression.EnvChristmasEventMode, string(progression.ChristmasModeWinter))
	rt.SoOkChristmas = progression.SoOkChristmasFromEnv()
	var result OpResult
	if rt.usePartySummonScroll(use, &result) || bagCount(c, PartySummonScrollItem) != 2 {
		t.Fatal("winter mode: the scroll was served")
	}

	rt = sookChristmasRuntime(t, c, false)
	if !rt.SoOkChristmas.Selected() {
		t.Fatal("the mode selects the event even with the switch off")
	}
	result = OpResult{}
	if rt.usePartySummonScroll(use, &result) || bagCount(c, PartySummonScrollItem) != 2 {
		t.Fatal("a level-1 user spent the scroll")
	}

	found := false
	for _, gift := range progression.SoOkChristmasDefaultGifts() {
		found = found || gift.Codename == PartySummonScrollItem
	}
	if !found {
		t.Fatal("the scroll is not one of So-Ok's gifts")
	}
	if family := admittedItemUseFamily(&enterworld.ItemRef{Codename: PartySummonScrollItem, TypeIDs: [4]int64{3, 3, 15, 2}}); family != itemUsePartySummonScroll {
		t.Fatalf("the scroll is admitted as family %d", family)
	}
}

/*
================
TestSummonEventItemsServedByTheV1696MagicPop

Out of So-Ok's Christmas Gift's mode, a loaded v1.696 catalog serves the
summon-event items it pays (its lose set holds the party scroll and
Pandora's Box) and nothing else; the v1.150 machine serves none.
================
*/
func TestSummonEventItemsServedByTheV1696MagicPop(t *testing.T) {
	t.Setenv(progression.EnvChristmasEventMode, string(progression.ChristmasModeWinter))
	t.Setenv(EnvMagicPopV1696, "on")
	rt, _ := v1696Fixture(t, true)
	rt.SoOkChristmas = progression.SoOkChristmasFromEnv()
	paid := rt.GachaCatalog.RewardCodenames()
	if len(paid) == 0 {
		t.Fatal("the v1.696 catalog pays nothing")
	}
	for _, name := range paid {
		if !rt.summonEventItemServed(name) {
			t.Fatalf("%s is paid by the v1.696 catalog but not served", name)
		}
	}
	if rt.summonEventItemServed(PartySummonScrollItem) {
		t.Fatal("the scroll is served by a catalog that does not pay it")
	}

	legacy, _ := v1696Fixture(t, false)
	legacy.SoOkChristmas = progression.SoOkChristmasFromEnv()
	for _, name := range legacy.GachaCatalog.RewardCodenames() {
		if legacy.summonEventItemServed(name) {
			t.Fatalf("the v1.150 machine served %s", name)
		}
	}
}

/*
================
TestAttendancePartySummonScrollIsServed

Attendance pays the sibling scroll, not the _A the Christmas and Magic
POP sources pay: the tier's scroll is admitted to the party-summon
family, served while attendance is on (the same source serves
attendance's Pandora's Box), and refused unspent while it is off.
================
*/
func TestAttendancePartySummonScrollIsServed(t *testing.T) {
	const scroll = PartySummonScrollAttendanceItem
	ref := &enterworld.ItemRef{Codename: scroll, RefObjID: 10124, TypeIDs: [4]int64{3, 3, 9, 0}}
	if family := admittedItemUseFamily(ref); family != itemUsePartySummonScroll {
		t.Fatalf("the attendance scroll is admitted as family %d", family)
	}
	c := testCharacter()
	level := int64(30)
	c.Level, c.MaxLevel = &level, &level
	regionID, x, y, z := int64(waveTestRegion), 900.0, 85.0, 900.0
	c.World = &domain.CharacterWorld{Spawn: &domain.WorldSpawn{RegionID: &regionID, X: &x, Y: &y, Z: &z}}
	c.MissionInventory = []enterworld.InventoryRow{{Slot: 20, RefObjID: 10124, Codename: scroll,
		TypeFlags: wire.PackTypeFlags(3, 3, 9, 0), StackCount: 2}}
	refs := testItems()
	refs[scroll] = ref
	rt, _ := newTestRuntime(c, refs)
	kind := monster.MonsterRef{RefObjID: 2, Codename: "MOB_WC_HYEONGCHEON", Name: "MOB_WC_HYEONGCHEON", TidWord: 0xc6,
		Level: 30, MaxHP: 50000, WalkSpeed: 8, RunSpeed: 20}
	nests := []monster.NestRow{{SpawnPoint: monster.SpawnPoint{RefObjID: 2, RegionID: waveTestRegion, X: 900, Y: 85, Z: 900}, SightRange: 77}}
	rt.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{2: kind}, nests))
	rt.Monsters.SetRandomSource(func() float64 { return 0.5 })
	rt.Monsters.StartDivision(testDivision)
	if err := rt.admitPopulationSession(testDivision, c.Name, 1); err != nil {
		t.Fatal(err)
	}
	use := persistentSummonUse{division: testDivision, character: c, ref: ref, row: 0,
		request: wire.ItemUseRequest{Slot: 20}, nowMs: rt.Now().UnixMilli()}

	t.Setenv(EnvAttendance, "off")
	var result OpResult
	if rt.usePartySummonScroll(use, &result) || bagCount(c, scroll) != 2 {
		t.Fatal("attendance off: the scroll was served")
	}
	if rt.summonEventItemServed(PandoraBoxItem) {
		t.Fatal("attendance off: its Pandora's Box was served")
	}
	if len(detachedActors(rt)) != 0 {
		t.Fatal("attendance off: a monster landed")
	}

	t.Setenv(EnvAttendance, "on")
	if !rt.summonEventItemServed(scroll) || !rt.summonEventItemServed(PandoraBoxItem) {
		t.Fatal("attendance on: what it pays is not served")
	}
	result = OpResult{}
	if !rt.usePartySummonScroll(use, &result) {
		t.Fatalf("attendance on: refused: %q", result.DiagnosticRefusal)
	}
	if bagCount(c, scroll) != 1 {
		t.Fatal("the scroll was not spent once")
	}
	actors := detachedActors(rt)
	if len(actors) != 1 || actors[0].Ref.Codename != "MOB_WC_HYEONGCHEON" {
		t.Fatalf("landed %+v, want one MOB_WC_HYEONGCHEON", actors)
	}
}
