/*
===========================================================================

siege_engine_test.go - the catapult and the battering ram in a fortress war

The engines are fought with on the later fortress's own data
(later_fortress_war_e2e_test.go): the built item and character rows, the
gates and towers the siege world places, and the handlers a client reaches.
A tree built without the fortress or the engines skips.

===========================================================================
*/
package action

import (
	"bytes"
	"slices"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/clientdata"
)

const (
	ramScroll      = "ITEM_COS_P_FORTRESS_BATTERING"
	catapultScroll = "ITEM_COS_P_FORTRESS_CATAPULT"

	siegeScrollSlot = 30
	// siegeStrikeSteps outlasts the catapult's wait, wind-up and flight.
	siegeStrikeSteps = 200
	siegeRecipeID    = 134
	siegeRecipeCode  = "ITEM_MK_RC_FORTRESS_BATTERING"
	siegeRecipeLevel = 75

	siegeEnemyID    = 4
	siegeEnemyName  = "siege-enemy"
	siegeEnemyGuild = laterWarGuild + 1
)

/*
================
siegeWar

The Hotan war with its first guild inside and the engines on.
================
*/
func siegeWar(t *testing.T) *laterWar {
	t.Helper()
	tc := laterWarCases[0]
	clientdata.RequireGameDataImport(t, tc.importName)
	war := bootLaterWar(t, tc)
	if _, found := war.rt.deps.ItemReferences().ItemRefByCodename(ramScroll); !found {
		t.Skip("the built data has no siege engine")
	}
	war.rt.Alchemy = &alchemy.Catalog{Crafting: siegeRules()}
	war.rt.CombatRoll = func() (uint32, error) { return 0, nil }
	war.rt.BindPetSession(testDivision, war.master, 1)
	war.apply(t)
	// The war's begin sends everyone out of the fortress once.
	war.clock.now = war.clock.now.Add(fortressBeginDelayMs * time.Millisecond)
	war.rt.TickHook()(war.clock.NowMs())
	war.enter(t)
	return war
}

/*
================
siegeRules
================
*/
func siegeRules() *alchemy.CraftRules {
	return &alchemy.CraftRules{
		Recipes: map[uint32]alchemy.CraftRecipe{siegeRecipeID: {ID: siegeRecipeID, Code: siegeRecipeCode, Level: siegeRecipeLevel}},
		Scrolls: map[string]uint32{siegeRecipeCode: siegeRecipeID},
	}
}

/*
================
laterWar.useScroll

The master uses codename from the bag; the answer is the item use's.
================
*/
func (w *laterWar) useScroll(t *testing.T, codename string) []byte {
	t.Helper()
	ref, _ := w.rt.deps.ItemReferences().ItemRefByCodename(codename)
	w.master.MissionInventory = append(w.master.MissionInventory, enterworld.InventoryRow{Slot: siegeScrollSlot,
		RefObjID: ref.RefObjID, Codename: codename, TypeFlags: ref.TypeFlags(), StackCount: 1})
	result := w.rt.HandleItemUse(testDivision, w.master, wire.NewWriter(3).U8(siegeScrollSlot).U16(ref.TypeFlags()).Payload())
	if answer := craftAnswer(wire.OpItemUseResponse, result.Frames); answer != nil {
		return answer
	}
	t.Fatalf("%s was not answered: %+v", codename, result)
	return nil
}

/*
================
laterWar.ride
================
*/
func (w *laterWar) ride(t *testing.T, scroll string) {
	t.Helper()
	if answer := w.useScroll(t, scroll); answer[0] != 1 || w.master.ActiveCOS == nil || !w.master.ActiveCOS.Mounted {
		t.Fatalf("%s answered %x, vehicle %+v", scroll, answer, w.master.ActiveCOS)
	}
}

/*
================
laterWar.structure

The first standing structure of kind, or an unbuilt one, with the master
beside it.
================
*/
func (w *laterWar) structure(t *testing.T, kind uint8) monster.Instance {
	t.Helper()
	rows := w.rt.Monsters.WorldStructures(testDivision, w.inside)
	at := slices.IndexFunc(rows, func(row monster.Instance) bool { return row.Ref.TypeID4 == kind && row.CurrentHP != 0 })
	if at < 0 {
		at = slices.IndexFunc(rows, func(row monster.Instance) bool { return row.Ref.TypeID4 == kind })
	}
	if at < 0 {
		t.Fatalf("no structure of kind %d", kind)
	}
	spawn := rows[at].Spawn
	styriaStandAt(w.rt, w.master, simulation.Spawn{RegionID: spawn.RegionID, X: spawn.X, Y: spawn.Y, Z: spawn.Z})
	return rows[at]
}

/*
================
TestSiegeEnginesThroughAWar

One war, in order: what the scrolls refuse, each engine against the
structures, the ram gone when its rider leaves or an enemy destroys it and the
catapult when the war ends.
================
*/
func TestSiegeEnginesThroughAWar(t *testing.T) {
	war := siegeWar(t)
	war.refusesTheField(t)
	war.ride(t, ramScroll)
	war.strikesOnly(t, structureKindGate, 11295, 13020)
	war.refusesOpenGate(t)
	war.dismount(t)
	war.leavesEngine(t)
	war.ride(t, ramScroll)
	war.losesEngineToAnEnemy(t)
	war.ride(t, catapultScroll)
	war.strikesOnly(t, structureKindGuardTower, 6777, 7812)
	war.sparesOwnTower(t)
	war.refusesSwitchedOff(t)
	war.endRetiresEngine(t)
	war.keepsScroll(t, repairOutsideWar)
}

/*
================
laterWar.strikesOnly

The ridden engine is refused every structure but its prey, hits that for the
damage its own attack row gives, and brings a worn one down.
================
*/
func (w *laterWar) strikesOnly(t *testing.T, prey uint8, low, high uint32) {
	t.Helper()
	for kind := range w.kinds {
		refusal := w.rt.companionMonsterRefusal(testDivision, w.master, w.master.ActiveCOS, w.structure(t, kind), w.clock.NowMs())
		if kind == prey && refusal != 0 || kind != prey && refusal != structureRefusedCompanion {
			t.Fatalf("kind %d is answered %#x", kind, refusal)
		}
	}
	target := w.structure(t, prey)
	w.strike(t, target)
	live, _ := w.rt.Monsters.Get(testDivision, target.Gid)
	if dealt := target.CurrentHP - live.CurrentHP; dealt < low || dealt > high {
		t.Fatalf("one hit took %d of the structure, want %d to %d", dealt, low, high)
	}
	if _, ok := w.rt.Monsters.ApplyDamageBatch(testDivision, []simulation.MonsterDamagePlan{{GID: target.Gid,
		ExpectedHP: live.CurrentHP, Damage: live.CurrentHP - 1, CreditGID: enterworld.ObjectIDForCharacter(w.master)}}); !ok {
		t.Fatal("the structure was not worn down")
	}
	live, _ = w.rt.Monsters.Get(testDivision, target.Gid)
	w.strike(t, live)
	if live, found := w.rt.Monsters.Get(testDivision, target.Gid); found && live.CurrentHP != 0 {
		t.Fatalf("the worn structure stands with %d HP", live.CurrentHP)
	}
}

/*
================
laterWar.strike

One order, until the structure loses HP.
================
*/
func (w *laterWar) strike(t *testing.T, target monster.Instance) {
	t.Helper()
	order := petAttackOrder(w.master.ActiveCOS.GID, target.Gid)
	if result := w.rt.HandleCosCommand(testDivision, w.master, order); result.DiagnosticRefusal != "" {
		t.Fatalf("the order was refused: %s", result.DiagnosticRefusal)
	}
	tickPetCombat(t, w.rt, w.clock, siegeStrikeSteps, func() bool {
		live, found := w.rt.Monsters.Get(testDivision, target.Gid)
		return !found || live.CurrentHP < target.CurrentHP
	})
}

/*
================
laterWar.refusesOpenGate
================
*/
func (w *laterWar) refusesOpenGate(t *testing.T) {
	t.Helper()
	gate := w.structure(t, structureKindGate)
	gate.StructureState = laterWarGateOpen
	if got := w.rt.companionMonsterRefusal(testDivision, w.master, w.master.ActiveCOS, gate, w.clock.NowMs()); got != structureRefusedOpenGate {
		t.Fatalf("an open gate is answered %#x", got)
	}
	if got := w.rt.companionMonsterRefusal(testDivision, w.master, w.master.ActiveCOS, monster.Instance{}, w.clock.NowMs()); got != structureRefusedCompanion {
		t.Fatalf("a monster is answered %#x", got)
	}
}

/*
================
laterWar.sparesOwnTower
================
*/
func (w *laterWar) sparesOwnTower(t *testing.T) {
	t.Helper()
	tower := w.structure(t, structureKindGuardTower)
	w.capture(t)
	if got := w.rt.companionMonsterRefusal(testDivision, w.master, w.master.ActiveCOS, tower, w.clock.NowMs()); got != structureRefusedOwnStructure {
		t.Fatalf("the own tower is answered %#x", got)
	}
}

/*
================
laterWar.dismount

The engine stays where its rider steps off.
================
*/
func (w *laterWar) dismount(t *testing.T) {
	t.Helper()
	w.rt.HandleCosRide(testDivision, w.master, wire.NewWriter(5).U8(0).U32(w.master.ActiveCOS.GID).Payload())
	w.rt.TickHook()(w.clock.NowMs())
	if w.master.ActiveCOS == nil || w.master.ActiveCOS.Mounted {
		t.Fatalf("after the dismount the engine is %+v", w.master.ActiveCOS)
	}
}

/*
================
laterWar.endRetiresEngine
================
*/
func (w *laterWar) endRetiresEngine(t *testing.T) {
	t.Helper()
	w.rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, false)
	tickPetCombat(t, w.rt, w.clock, siegeStrikeSteps, func() bool { return w.master.ActiveCOS == nil })
	if w.rt.PetPresentation(testDivision, w.master.Name) != nil {
		t.Fatal("others still see the engine")
	}
}

/*
================
laterWar.refusesTheField
================
*/
func (w *laterWar) refusesTheField(t *testing.T) {
	t.Helper()
	field, inner := w.rt.fieldGates(w.code)[0], w.rt.worldGates(w.inside.Definition(), gateKindFortressGate)[0]
	w.teleport(t, inner, field)
	w.keepsScroll(t, repairOutsideFortress)
	w.teleport(t, field, inner)
}

/*
================
laterWar.leavesEngine

Nobody takes an engine out of the fortress, and the way back in brings none.
================
*/
func (w *laterWar) leavesEngine(t *testing.T) {
	t.Helper()
	field, inner := w.rt.fieldGates(w.code)[0], w.rt.worldGates(w.inside.Definition(), gateKindFortressGate)[0]
	w.teleport(t, inner, field)
	// The client enters the field anew, and its engine with it.
	w.rt.BindPetSession(testDivision, w.master, 2)
	tickPetCombat(t, w.rt, w.clock, siegeStrikeSteps, func() bool { return w.master.ActiveCOS == nil })
	w.teleport(t, field, inner)
}

/*
================
laterWar.losesEngineToAnEnemy

A player of another guild takes an engine's last HP: it is gone for good, and
its rider is unhurt and on foot.
================
*/
func (w *laterWar) losesEngineToAnEnemy(t *testing.T) {
	t.Helper()
	enemy := w.enemyBesideTheMaster(t)
	engine := w.master.ActiveCOS
	engine.CurrentHP = 1
	health := *w.master.CurrentHP
	out := w.rt.HandleTargetInteract(testDivision, enemy, wire.BasicAttackEngage{TargetGid: engine.GID}.Encode())
	if _, struck := findFrame(out.Frames, wire.OpSkillCastResult); !struck || w.master.ActiveCOS != nil {
		t.Fatalf("the engine stands with %d HP: %+v (%s)", engine.CurrentHP, out.Frames, out.DiagnosticRefusal)
	}
	assertVehicleUnmounted(t, engine)
	if *w.master.CurrentHP != health {
		t.Fatalf("the rider has %d HP of %d", *w.master.CurrentHP, health)
	}
	// The hit put the rider in battle, where no vehicle can be called: let it end.
	w.master.BattleUntilMs = 0
}

/*
================
laterWar.enemyBesideTheMaster
================
*/
func (w *laterWar) enemyBesideTheMaster(t *testing.T) *enterworld.Character {
	t.Helper()
	enemy := rebirthTestCharacter(laterWarLevel, 1000)
	guild := siegeEnemyGuild
	enemy.ID, enemy.Name, enemy.GuildID = siegeEnemyID, siegeEnemyName, &guild
	// Bare fists: the fixture's sword is not the built data's.
	enemy.MissionInventory, enemy.MaxLevel = nil, enemy.Level
	skills := w.rt.deps.SkillData().(enterworld.SkillCodenameSource)
	for _, codename := range enterworld.DefaultSkillCodenames(enterworld.ResolveCharacterRaceKey(enemy)) {
		if row, ok := skills.SkillByCodename(codename); ok {
			enemy.Skills = append(enemy.Skills, row.ID)
		}
	}
	deps := w.rt.deps.(*enterworld.Deps)
	deps.Characters = enterworld.StaticCharacterSource{testDivision: {w.master, enemy}}
	if err := w.rt.AdmitCharacterSession(testDivision, enemy.Name, 1); err != nil {
		t.Fatal(err)
	}
	// A login starts outside: the enemy joins the war after it.
	world := *w.master.World
	enemy.World = &world
	at := w.rt.liveSpawn(simulation.WorldKey(testDivision, w.master.Name), w.master, w.clock.NowMs())
	styriaStandAt(w.rt, enemy, at)
	return enemy
}

/*
================
laterWar.keepsScroll

The ram's scroll is refused with code and stays in the bag.
================
*/
func (w *laterWar) keepsScroll(t *testing.T, code uint8) {
	t.Helper()
	answer := w.useScroll(t, ramScroll)
	row, held := inventoryRowAt(w.master, siegeScrollSlot)
	if answer[0] != 2 || answer[1] != code || w.master.ActiveCOS != nil || !held {
		t.Fatalf("answered %x, want %#x; held %t", answer, code, held)
	}
	w.master.MissionInventory = slices.DeleteFunc(w.master.MissionInventory, func(r enterworld.InventoryRow) bool { return r.Slot == row.Slot })
}

/*
================
laterWar.refusesSwitchedOff
================
*/
func (w *laterWar) refusesSwitchedOff(t *testing.T) {
	t.Helper()
	rules := w.rt.Alchemy.Crafting
	w.rt.Alchemy.Crafting = nil
	ref, _ := w.rt.deps.ItemReferences().ItemRefByCodename(ramScroll)
	now := w.clock.NowMs()
	live := w.rt.liveSpawn(simulation.WorldKey(testDivision, w.master.Name), w.master, now)
	if _, refusal, admitted := w.rt.vehicleSummonAdmission(testDivision, w.master, ref, live, now); admitted || refusal != 0 {
		t.Fatalf("with the switch off the scroll is answered %#x, admitted %t", refusal, admitted)
	}
	w.rt.Alchemy.Crafting = rules
}

/*
================
TestCraftScrollTeachesOnce
================
*/
func TestCraftScrollTeachesOnce(t *testing.T) {
	c := testCharacter()
	level := int64(siegeRecipeLevel - 1)
	c.Level = &level
	items := testItems()
	items[siegeRecipeCode] = &enterworld.ItemRef{RefObjID: 35657, Codename: siegeRecipeCode, TypeIDs: craftScrollTypeIDs,
		Country: 3, NativeFields: enterworld.NewNativeFields(map[string]float64{"canUse": 1, "maxStack": 1})}
	rt, _ := newTestRuntime(c, items)
	rt.Alchemy = &alchemy.Catalog{Crafting: siegeRules()}
	flags := items[siegeRecipeCode].TypeFlags()
	c.MissionInventory = append(c.MissionInventory,
		enterworld.InventoryRow{Slot: siegeScrollSlot, RefObjID: 35657, Codename: siegeRecipeCode, TypeFlags: flags, StackCount: 2})
	use := func() []wire.Frame {
		return rt.HandleItemUse(testDivision, c, wire.NewWriter(3).U8(siegeScrollSlot).U16(flags).Payload()).Frames
	}
	left := func() int64 { return craftStack(c, 35657) }
	if got := craftAnswer(alchemy.OpCraftLessonResult, use()); !bytes.Equal(got, refusedWith(alchemy.CraftErrLevel)) || left() != 2 {
		t.Fatalf("a low level is answered %x with %d scrolls left", got, left())
	}
	// The lesson's answer has the words; the item use ends without its own.
	if got := craftAnswer(wire.OpItemUseResponse, use()); !bytes.Equal(got, []byte{2, craftScrollRefused}) {
		t.Fatalf("the refused use is answered %x", got)
	}
	level++
	if got := craftAnswer(alchemy.OpCraftLessonResult, use()); len(got) == 0 || got[0] != 1 || left() != 1 || len(c.Recipes()) != 1 {
		t.Fatalf("the lesson is answered %x with %d scrolls left, recipes %v", got, left(), c.Recipes())
	}
	if got := craftAnswer(alchemy.OpCraftLessonResult, use()); !bytes.Equal(got, refusedWith(alchemy.CraftErrLearned)) || left() != 1 {
		t.Fatalf("a second scroll is answered %x with %d scrolls left", got, left())
	}
	rt.Alchemy.Crafting, c.LearnedRecipes = nil, nil
	if use(); left() != 1 || c.LearnedRecipes != nil {
		t.Fatal("the scroll was spent with the switch off")
	}
}

/*
================
TestCraftWaitHoldsTheRecipe

A recipe with a wait makes one piece however many were asked for, tells the
client the wait, and refuses until it is over.
================
*/
func TestCraftWaitHoldsTheRecipe(t *testing.T) {
	const wait = 60
	rt, c := craftRuntime()
	clock := &fakeClock{now: rt.Now()}
	rt.Now = clock.Now
	recipe := rt.Alchemy.Crafting.Recipes[craftTestRecipe]
	recipe.Wait = wait
	rt.Alchemy.Crafting.Recipes[craftTestRecipe] = recipe
	c.LearnRecipe(craftTestRecipe)
	rt.HandleCraft(testDivision, c, craftStart(craftTestPieces))
	frames := rt.advanceCompoundJob(compoundKey{testDivision, c.Name}, clock.NowMs()+craftTestSeconds*craftMsPerSecond)
	list := alchemy.CraftListFrame([]uint32{craftTestRecipe}, map[uint32]uint32{craftTestRecipe: wait})
	if !bytes.Equal(craftAnswer(alchemy.OpCraftLearned, frames), list.Payload) {
		t.Fatalf("the wait was not told: %+v", frames)
	}
	if more := craftTicks(rt, c, craftTestSeconds*craftTestPieces); more != nil || craftStack(c, craftTestResult) != 1 {
		t.Fatalf("%d pieces were made, more answers %x", craftStack(c, craftTestResult), more)
	}
	again := craftAnswer(alchemy.OpCraftResult, rt.HandleCraft(testDivision, c, craftStart(1)))
	if !bytes.Equal(again, refusedWith(alchemy.CraftErrWait)) {
		t.Fatalf("a craft during the wait is answered %x", again)
	}
	clock.now = clock.now.Add((craftTestSeconds + wait) * 1_000_000_000)
	if frames := rt.HandleCraft(testDivision, c, craftStart(1)); frames != nil {
		t.Fatalf("a craft after the wait is answered %+v", frames)
	}
}

/*
================
TestSiegeEngineBands
================
*/
func TestSiegeEngineBands(t *testing.T) {
	for band := range uint16(16) {
		want := band == domain.BatteringRamBand || band == domain.CatapultBand
		if domain.SiegeEngineBand(band) != want {
			t.Errorf("band %d is an engine: %t", band, !want)
		}
	}
}
