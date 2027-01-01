/*
===========================================================================

wiring_caravanai_test.go - shipped caravan actors and feature boundaries

===========================================================================
*/
package main

import (
	"context"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"opensro.online/server/internal/testsupport/wait"
	"opensro.online/server/internal/transport"
)

/*
================
TestCaravanShippedActors
================
*/
func TestCaravanShippedActors(t *testing.T) {
	t.Setenv("SRO_MAX_LEVEL", "90")
	testCaravanShippedActors(t, 90)
}

/*
================
TestCaravanDegreeTenActors
================
*/
func TestCaravanDegreeTenActors(t *testing.T) {
	items := enterworld.NewTextdataItems(gamedatatest.TextdataDir(t))
	if _, ok := items.ItemRefByCodename("ITEM_CH_SPEAR_10_C"); !ok {
		t.Skip("D10 equipment is not installed")
	}
	t.Setenv("SRO_MAX_LEVEL", "100")
	testCaravanShippedActors(t, 100)
}

/*
================
testCaravanShippedActors
================
*/
func testCaravanShippedActors(t *testing.T, level int64) {
	for _, roster := range []string{"off", "on"} {
		t.Run("sun-roster-"+roster, func(t *testing.T) {
			t.Setenv(caravanai.EnvSunRoster, roster)
			checkCaravanShippedActors(t, level)
		})
	}
}

/*
================
checkCaravanShippedActors
================
*/
func checkCaravanShippedActors(t *testing.T, level int64) {
	paths := gamedatatest.Paths(t)
	authority, err := store.Open(t.TempDir(), store.Options{DefaultSkills: enterworld.DefaultSkillSeeder(enterworld.NewTextdataSkills(paths.TextdataDir))})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	roster, err := enterworld.LoadRoster(filepath.Join(paths.CharacterAuthorityDir, "catalog.json"))
	if err != nil {
		t.Fatal(err)
	}
	deps := &enterworld.Deps{Roster: roster, Characters: authority.Characters(), Items: enterworld.NewTextdataItems(paths.TextdataDir), Levels: enterworld.NewTextdataLevels(paths.TextdataDir), Skills: enterworld.NewTextdataSkills(paths.TextdataDir), MagicOptions: enterworld.NewTextdataMagicOptions(paths.TextdataDir), EquipItemsEnabled: true}
	deps.MutateCharacter = authority.MutateCharacter
	deps.UpdateCharacter = authority.UpdateCharacter
	deps.MutateCharacters = authority.MutateCharacters
	deps.UpdateCharacters = authority.UpdateCharacters
	deps.ReadCharacter = func(_ string, read func()) { authority.ReadState(read) }
	game := &gameplayPlane{divisionID: "caravan-test", deps: deps, items: action.NewRuntime(deps, nil), hub: &transport.Hub{}}
	game.water = movement.NewAuthorityValidator(paths.WorldAuthorityDir)
	game.movement = movement.NewRuntime(deps, game.items.Worlds)
	game.movement.Nav = game.water
	game.movement.PathGuard = movement.NewPathGuardFromEnv(game.water)
	game.movement.ClientClip = movement.NewClientClipFromEnv(game.water)
	if err := configureThiefCartTownAreas(game.items, game.movement, paths.TextdataDir); err != nil {
		t.Fatal(err)
	}
	game.items.NpcRoster = simulation.LoadNpcWorldRoster(paths.TextdataDir)
	if err := game.items.ConfigurePortals(paths.TextdataDir); err != nil {
		t.Fatal(err)
	}
	cfg := caravanai.Config{Enabled: true}
	if err := game.configureCaravanHighway(&cfg); err != nil {
		t.Fatal(err)
	}
	checkTownStands(t, game, cfg)
	game.caravanAgents = caravanai.NewRuntime(cfg, nil, nil, caravanai.WorldHooks{Move: game.caravanMove, Ferry: game.caravanFerry, PickUp: game.caravanPickUp})
	t.Cleanup(func() {
		if err := game.caravanAgents.Close(); err != nil {
			t.Error(err)
		}
	})
	if err := game.initCaravanActors(); err != nil {
		t.Fatal(err)
	}
	if len(game.caravanActors) != caravanai.RosterHunters+caravanai.RosterTraders+caravanai.RosterThieves {
		t.Fatalf("got %d actors", len(game.caravanActors))
	}
	for _, c := range game.caravanActors {
		checkCaravanGear(t, c, combat.Catalogs{Items: deps.Items, Skills: deps.Skills, MagicOptions: deps.MagicOptions})
		if *c.Level != level || *c.MaxLevel != level || len(c.MissionInventory) < 12 || len(game.caravanSkills[c.Name]) != 3 {
			t.Fatalf("incomplete max-level build: %s level=%d gear=%d skills=%v", c.Name, *c.Level, len(c.MissionInventory), game.caravanSkills[c.Name])
		}
		for _, row := range c.MissionInventory {
			if row.Slot == enterworld.JobSuitSlot || row.Codename == "ITEM_ETC_AMMO_ARROW_01" {
				continue
			}
			ref, ok := deps.Items.ItemRefByCodename(row.Codename)
			if row.Slot < 6 && int64(wire.InterfaceEquipmentSlotForTid(row.TypeFlags)) != row.Slot {
				t.Fatalf("%s has %s in the wrong slot %d", c.Name, row.Codename, row.Slot)
			}
			if !ok || enterworld.ItemDegree(ref) != int(level/10) {
				t.Fatalf("%s level %d wrong equipment %s", c.Name, level, row.Codename)
			}
		}
		if enterworld.ObjectIDForCharacter(c) >= domain.NPCGIDBase {
			t.Fatal("actor occupied a foreign object identity range")
		}
		// The ticker routes an actor's and its transport's frames to the
		// viewers that published them (Ticker.RuntimeObject).
		if !game.caravanObject(enterworld.ObjectIDForCharacter(c)) || (c.RuntimeTransportGID != 0 && !game.caravanObject(c.RuntimeTransportGID)) {
			t.Fatalf("%s is not a routed runtime object", c.Name)
		}
		if c.ActiveCOS != nil && (c.ActiveCOS.GID < domain.COSGIDBase || c.ActiveCOS.GID > domain.COSGIDLimit || c.ActiveCOS.Codename != "COS_T_BUFFALO_90" || c.ActiveCOS.Level == 0 || c.ActiveCOS.CurrentHP < 200_000) {
			t.Fatalf("transport identity or shipped reference invalid: %+v", c.ActiveCOS)
		}
		if !c.RuntimeOnly || c.AccountID != "" || enterworld.DressedJob(c) == 0 || deps.CharacterByID(game.divisionID, c.ID) != c {
			t.Fatalf("invalid combat actor %s", c.Name)
		}
		hp, maxHP, _, _ := game.items.GameplayVitals(game.divisionID, c)
		if hp <= 0 || hp != maxHP {
			t.Fatalf("%s has HP %d/%d", c.Name, hp, maxHP)
		}
	}
	for _, actor := range game.caravanActors {
		if actor.ActiveCOS == nil {
			continue
		}
		before := simulation.SeedWorldState(actor).Spawn
		game.items.SyncServerActor(game.divisionID, actor, before, false, 10, false)
		result := game.items.ServerActorRide(game.divisionID, actor.Name, true)
		if !actor.ActiveCOS.Mounted {
			t.Fatalf("shipped actor mount refused: %s %+v", actor.Name, result)
		}
		synced := game.items.SyncServerActor(game.divisionID, actor, before, false, 10, false)
		if !synced.ActiveCOS.Mounted {
			t.Fatal("mounted actor snapshot lost its ride state")
		}
		game.items.ServerActorRide(game.divisionID, actor.Name, false)
	}
	// Every agent keeps a force imbue, drinks the universal pill and
	// leaves town with its gear repaired.
	for _, actor := range game.caravanActors {
		imbue := game.caravanImbueSkill[actor.Name]
		if imbue == 0 || !slices.Contains(actor.Skills, imbue) {
			t.Fatalf("%s has no force imbue", actor.Name)
		}
		game.items.SyncServerActor(game.divisionID, actor, simulation.SeedWorldState(actor).Spawn, false, 10, false)
		game.items.HandleTargetInteract(game.divisionID, actor, wire.SkillAction{ActionId: imbue}.Encode())
		if !game.items.ServerActorImbued(game.divisionID, actor.Name, time.Now().UnixMilli()) {
			t.Fatalf("%s imbue %d did not go up", actor.Name, imbue)
		}
		if game.items.ServerActorNeedsCure(game.divisionID, actor.Name) {
			t.Fatalf("%s needs a cure unhurt", actor.Name)
		}
		if !action.ItemUsed(game.items.ServerActorUseItem(game.divisionID, actor.Name, caravanai.UniversalPillItem)) {
			t.Fatalf("%s cannot drink %s", actor.Name, caravanai.UniversalPillItem)
		}
		// Repaired to the native maximum (the row's variance), as at a blacksmith.
		deps.UpdateCharacter(actor, "wear", func() bool { actor.MissionInventory[0].Durability = 1; return true })
		game.items.ServerActorRepair(game.divisionID, actor.Name)
		if actor.MissionInventory[0].Durability <= 1 {
			t.Fatalf("%s weapon not repaired: %d", actor.Name, actor.MissionInventory[0].Durability)
		}
	}

	gold := int64(100)
	hunter := &enterworld.Character{Name: "escorthunter", Gold: &gold}
	for _, c := range game.caravanActors {
		if enterworld.DressedJob(c) == domain.JobHunter {
			hunter.MissionInventory = append([]domain.InventoryRow(nil), c.MissionInventory...)
			break
		}
	}
	if err := authority.CreateCharacter(game.divisionID, "escort-account", hunter); err != nil {
		t.Fatal(err)
	}
	// The daily cap is the runtime's (contracts_slice5_test.go); the door
	// pays a dressed, living Hunter, reports it, and refuses a balance
	// past caravanPurseMax (so the runtime gives the reserved slot back).
	if !game.caravanEscortReward(game.divisionID, hunter.Name, 1000, "trader") || *hunter.Gold != 1100 {
		t.Fatalf("escort reward: gold=%d, want 1100 and a reported payment", *hunter.Gold)
	}
	// A purse above wire.MaxGold (one gold move's ceiling, not a balance
	// cap) is still paid: a rich player loses no caravan gold.
	rich := int64(wire.MaxGold) * 10
	if !game.deps.Update(hunter, "test-rich", func() bool { hunter.Gold = &rich; return true }) {
		t.Fatal("could not set a rich purse")
	}
	if !game.caravanEscortReward(game.divisionID, hunter.Name, 1000, "trader") || *hunter.Gold != rich+1000 {
		t.Fatalf("an escort reward into a purse above wire.MaxGold: gold=%d, want %d", *hunter.Gold, rich+1000)
	}
	if !game.caravanHirePayout(game.divisionID, hunter.Name, 1000) || *hunter.Gold != rich+2000 {
		t.Fatalf("a payout into a purse above wire.MaxGold: gold=%d, want %d", *hunter.Gold, rich+2000)
	}
	full := caravanPurseMax - 10
	if !game.deps.Update(hunter, "test-fill", func() bool { hunter.Gold = &full; return true }) {
		t.Fatal("could not fill the purse")
	}
	if game.caravanEscortReward(game.divisionID, hunter.Name, 1000, "trader") || *hunter.Gold != full {
		t.Fatalf("an escort reward past caravanPurseMax moved gold or reported paid: %d, want %d", *hunter.Gold, full)
	}
	// The hirer's own sale fills the purse to the cap; only the excess is lost.
	if !game.caravanHirePayout(game.divisionID, hunter.Name, 1000) || *hunter.Gold != caravanPurseMax {
		t.Fatalf("a payout past caravanPurseMax: gold=%d, want the purse filled to %d", *hunter.Gold, caravanPurseMax)
	}
	if game.caravanHirePayout(game.divisionID, hunter.Name, 1000) || *hunter.Gold != caravanPurseMax {
		t.Fatalf("a payout into a full purse moved gold: %d", *hunter.Gold)
	}
	initial := game.caravanAgents.EnsureDivisionRoster(game.divisionID)[0]

	var moved *caravanai.AgentUnit
	for now := int64(1000); now <= 11000; now += 100 {
		_, moved, _ = game.caravanAgents.StepAgent(context.Background(), game.divisionID, initial.Name, nil, now)
		game.items.SyncServerActor(game.divisionID, game.caravanActors[0], simulation.Spawn{RegionID: moved.RegionID, X: float64(moved.X), Y: float64(moved.Y), Z: float64(moved.Z)}, false, moved.CargoStacks, false)
	}
	if moved.WaypointIndex == 0 || (moved.X == initial.X && moved.Z == initial.Z) {
		t.Fatalf("caravan stuck at its terminal: %+v", moved)
	}
	for now := int64(11100); now <= 3600000 && moved.OriginTown == caravanai.TownJangan; now += 100 {
		_, moved, _ = game.caravanAgents.StepAgent(context.Background(), game.divisionID, initial.Name, nil, now)
		game.items.SyncServerActor(game.divisionID, game.caravanActors[0], simulation.Spawn{RegionID: moved.RegionID, X: float64(moved.X), Y: float64(moved.Y), Z: float64(moved.Z)}, false, moved.CargoStacks, false)
	}
	if moved.OriginTown == caravanai.TownJangan {
		road := game.caravanRoads[initial.Name]
		if road != nil && road.route != nil {
			t.Logf("road status=%v probes=%d points=%d index=%d", road.route.Status(), road.route.Probes(), road.route.Len(), road.index)
			if road.index < road.route.Len() {
				t.Logf("next=%+v", road.route.Point(road.index))
			}
		}
		t.Fatalf("highway delivery did not finish: waypoint=%d region=%d x=%.1f z=%.1f", moved.WaypointIndex, moved.RegionID, moved.X, moved.Z)
	}
	shortcutTicks := 0
	maxRoadWait, roadSteps := 0, 0
	for variant, routes := range []map[[2]caravanai.TownID][]caravanai.Waypoint{cfg.Highway, cfg.Detours} {
		for pair, points := range routes {
			at := points[0]
			index := 1
			game.caravanRoads = nil
			wait := 0
			for frame := 0; frame < 36000 && index < len(points); frame++ {
				game.items.SyncServerActor(game.divisionID, game.caravanActors[0], simulation.Spawn{RegionID: at.RegionID, X: float64(at.X), Y: float64(at.Y), Z: float64(at.Z)}, false, 10, false)
				target := points[index]
				arrived := false
				if target.FerryTargetID != 0 {
					at, arrived = game.caravanFerry(game.divisionID, initial.Name, target.FerrySourceRef, target.FerryTargetID)
				} else {
					prev := at
					// Give the surveyed approaches a busy tick's share of the road
					// budget and walk at the Buffalo's actual speed.
					approach := target.RoadBend || points[index-1].RoadBend
					step := float32(5)
					if approach {
						game.caravanRoadBudgeted = true
						game.caravanRoadBudget, game.caravanRoadShare = 4, 4
						step = 4.2
						roadSteps++
					}
					at, arrived = game.caravanMove(initial.Name, at, target, step)
					game.caravanRoadBudgeted = false
					if caravanai.WaypointDistance(prev, at) > float64(step)+0.01 {
						t.Fatalf("route %v variant %d jumped from %+v to %+v outside a ferry crossing", pair, variant, prev, at)
					}
					if approach && !arrived && caravanai.WaypointDistance(prev, at) < 0.01 {
						wait++
						maxRoadWait = max(maxRoadWait, wait)
					} else {
						wait = 0
					}
					if chord := game.caravanChords[initial.Name]; chord != nil && chord.road != nil && chord.nextIndex > chord.road.index+1 {
						shortcutTicks++
						if arrived || caravanai.WaypointDistance(prev, at) > 5.01 || chord.road.search != nil {
							t.Fatalf("invalid detour step from %+v to %+v, road=%+v", prev, at, chord.road)
						}
					}
				}
				if arrived {
					index++
				}
			}
			if index < len(points) {
				t.Fatalf("highway %s->%s variant %d stuck at %d region=%d x=%.1f y=%.1f z=%.1f goal=%+v road=%+v", pair[0], pair[1], variant, index, at.RegionID, at.X, at.Y, at.Z, points[index], game.caravanRoads[initial.Name])
			}
		}
	}

	if roadSteps == 0 || maxRoadWait > 40 {
		t.Fatalf("surveyed approaches: %d steps, longest stop %d ticks", roadSteps, maxRoadWait)
	}
	t.Logf("surveyed approaches: %d steps, longest stop %d ticks", roadSteps, maxRoadWait)
	if shortcutTicks == 0 {
		t.Fatal("no highway detour used a validated shortcut")
	}
	t.Logf("%d ticks on highway shortcuts", shortcutTicks)
	game.items.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	thief := game.deps.CharacterByName(game.divisionID, "[AI]Thief_Viper")
	trader := game.deps.CharacterByName(game.divisionID, "[AI]Trader_Mei")
	at := simulation.Spawn{RegionID: 0x62aa, X: 500, Y: 0, Z: 500}
	game.items.SyncServerActorCargo(game.divisionID, trader, at, false, 10, 3, true)
	at.X += 2
	game.items.SyncServerActor(game.divisionID, thief, at, false, 0, false)
	if _, _, err := combat.PlayerStats(thief, combat.Catalogs{Items: deps.Items, Skills: deps.Skills, MagicOptions: deps.MagicOptions}); err != nil {
		t.Fatal(err)
	}

	before, _, _, _ := game.items.GameplayVitals(game.divisionID, trader)
	out := game.items.HandleTargetInteract(game.divisionID, thief, (wire.SkillAction{ActionId: game.caravanAttackSkill(thief), HasTarget: true, TargetGid: enterworld.ObjectIDForCharacter(trader)}).Encode())
	after, _, _, _ := game.items.GameplayVitals(game.divisionID, trader)
	if after >= before {
		t.Fatalf("real actor skill dealt no damage: %s frames=%+v", out.DiagnosticRefusal, out.Frames)
	}

	now := game.items.Now()
	game.items.Now = func() time.Time { return now }
	tick := game.items.TickHook()
	before, _, _, _ = game.items.GameplayVitals(game.divisionID, trader)
	for frame := 0; frame < 200; frame++ {
		now = now.Add(100 * time.Millisecond)
		game.caravanCast(thief, enterworld.ObjectIDForCharacter(trader), now.UnixMilli())
		tick(now.UnixMilli())
	}
	after, _, _, _ = game.items.GameplayVitals(game.divisionID, trader)
	if after >= before {
		t.Fatal("advanced skill rotation did not damage its opponent")
	}

	rows := len(trader.ActiveCOS.Container.Rows)
	frames := game.items.DropServerActorCargo(game.divisionID, trader.Name, "", 3)
	if len(frames) == 0 || len(trader.ActiveCOS.Container.Rows) != rows-3 {
		t.Fatal("parley did not scatter real cargo")
	}
	for i, row := range trader.ActiveCOS.Container.Rows {
		if row.Slot != int64(i) {
			t.Fatal("remaining cargo slots collided")
		}
	}
	// The Trader picks its own dropped goods back up into its transport.
	everywhere := func(grounditem.Point) bool { return true }
	goods := game.items.ServerActorLootNear(game.divisionID, trader.Name, true, game.items.GroundItems(nil, game.divisionID), everywhere)
	if len(goods) != 3 {
		t.Fatalf("the Trader sees %d of its 3 dropped goods", len(goods))
	}
	if picked := game.items.ServerActorPickup(game.divisionID, trader.Name, goods[0].Gid); len(picked.Broadcast) == 0 || len(trader.ActiveCOS.Container.Rows) != rows-2 {
		t.Fatalf("the Trader did not recover its goods: %q rows=%d", picked.DiagnosticRefusal, len(trader.ActiveCOS.Container.Rows))
	}
	// A Thief takes another caravan's goods and loose items.
	if len(game.items.ServerActorLootNear(game.divisionID, thief.Name, true, game.items.GroundItems(nil, game.divisionID), everywhere)) != 2 {
		t.Fatal("the Thief does not see the Trader's goods")
	}
	if took := game.items.ServerActorPickup(game.divisionID, thief.Name, goods[1].Gid); len(took.Broadcast) == 0 {
		t.Fatal("the Thief did not take the goods")
	}
	if thief.ActiveCOS == nil || thief.ActiveCOS.Container == nil || len(thief.ActiveCOS.Container.Rows) != 1 {
		t.Fatalf("expected the Thief to summon a transport and load stolen goods into it, cos=%+v", thief.ActiveCOS)
	}
	potion, _ := deps.Items.ItemRefByCodename("ITEM_ETC_HP_POTION_05")
	dropped := game.items.Ground.Add(game.divisionID, grounditem.Item{RefObjID: potion.RefObjID, Codename: potion.Codename, TypeFlags: potion.TypeFlags(), StackCount: 5,
		Position: grounditem.Point{RegionID: at.RegionID, X: float32(at.X), Z: float32(at.Z)}})
	if took := game.items.ServerActorPickup(game.divisionID, thief.Name, dropped.Gid); len(took.Broadcast) == 0 {
		t.Fatalf("the Thief did not pick up a potion stack: %q", took.DiagnosticRefusal)
	}
	if _, left := game.items.Ground.Get(game.divisionID, dropped.Gid); left {
		t.Fatal("the picked-up potions stayed on the ground")
	}
	if again := game.items.ServerActorPickup(game.divisionID, thief.Name, dropped.Gid); again.DiagnosticRefusal != action.ServerActorItemGone {
		t.Fatalf("a pickup of taken potions says %q, want %q", again.DiagnosticRefusal, action.ServerActorItemGone)
	}
	if game.caravanPickUp(game.divisionID, thief.Name, dropped.Gid) || len(game.caravanLootRefused[thief.Name]) != 0 {
		t.Fatal("an item somebody else took counts as a refusal")
	}
	forged := game.items.Ground.Add(game.divisionID, grounditem.Item{RefObjID: potion.RefObjID, Codename: potion.Codename, TypeFlags: potion.TypeFlags(), StackCount: 5,
		ForgeBound: true, DroppedBy: "somebody", Position: grounditem.Point{RegionID: at.RegionID, X: float32(at.X), Z: float32(at.Z)}})
	if refused := game.items.ServerActorPickup(game.divisionID, thief.Name, forged.Gid); !strings.HasPrefix(refused.DiagnosticRefusal, "answer-code-") {
		t.Fatalf("a refused pickup does not say why: %q", refused.DiagnosticRefusal)
	}

	template := monster.LoadTemplate(paths.TextdataDir)
	var bandit, nativeHunter monster.MonsterRef
	for _, ref := range template.Refs {
		if ref.TypeID4 == 2 && ref.Level == 90 && strings.HasPrefix(ref.Codename, "MOB_THIEF_") && (bandit.RefObjID == 0 || ref.RefObjID < bandit.RefObjID) {
			bandit = ref
		}
		if ref.TypeID4 == 3 && strings.HasPrefix(ref.Codename, "MOB_HUNTER_") &&
			(nativeHunter.RefObjID == 0 || ref.Level > nativeHunter.Level || ref.Level == nativeHunter.Level && ref.RefObjID < nativeHunter.RefObjID) {
			nativeHunter = ref
		}
	}
	if bandit.RefObjID == 0 {
		t.Fatal("shipped max-level thief reference unavailable")
	}
	game.items.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(map[uint32]monster.MonsterRef{bandit.RefObjID: bandit}, []monster.NestRow{{SpawnPoint: monster.SpawnPoint{RefObjID: bandit.RefObjID, RegionID: at.RegionID, X: at.X + 3, Y: at.Y, Z: at.Z}, MaxCount: 1, RetailEvidence: true}}))
	game.items.Monsters.StartDivision(game.divisionID)
	game.items.Monsters.AdvancePopulation(game.items.Monsters.CurrentTimeMillis())
	guard := game.deps.CharacterByName(game.divisionID, "[AI]Hunter_Wei")
	game.items.SyncServerActor(game.divisionID, guard, at, false, 0, false)
	if err := game.items.AdmitServerActor(game.divisionID, guard.Name); err != nil {
		t.Fatal(err)
	}
	units := game.caravanAgents.EnsureDivisionRoster(game.divisionID)
	unit := units[slices.IndexFunc(units, func(unit *caravanai.AgentUnit) bool { return unit.Name == guard.Name })]
	unit.RegionID, unit.X, unit.Y, unit.Z = at.RegionID, float32(at.X), float32(at.Y), float32(at.Z)
	enemy, _ := game.caravanNPCThreat(unit, now.UnixMilli())
	if enemy == 0 {
		t.Fatal("hunter ignored native NPC thief")
	}
	original, _ := game.items.Monsters.Get(game.divisionID, enemy)
	// A D10 hunter can finish the thief before the first cooldown expires.
	advanced := false
	for frame := 0; frame < 150; frame++ {
		now = now.Add(100 * time.Millisecond)
		game.caravanCast(guard, enemy, now.UnixMilli())
		tick(now.UnixMilli())

		for _, id := range game.caravanSkills[guard.Name] {
			skill, _ := deps.Skills.SkillByID(id)
			if guard.OffensiveSkillCooldowns[skill.Group] > 0 || skill.CoolTimeGroup != 0 && guard.SharedSkillCooldowns[skill.CoolTimeGroup] > 0 {
				advanced = true
			}
		}
	}
	damaged, _ := game.items.Monsters.Get(game.divisionID, enemy)
	if damaged.CurrentHP >= original.CurrentHP {
		t.Fatal("hunter's advanced skills did not damage the native NPC thief")
	}

	if !advanced {
		t.Fatal("hunter used only base attacks")
	}

	if nativeHunter.RefObjID == 0 {
		t.Fatal("shipped max-level hunter reference unavailable")
	}
	for _, name := range []string{"[AI]Thief_Viper", "[AI]Thief_Kael"} {
		actor := game.deps.CharacterByName(game.divisionID, name)
		game.items.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(
			map[uint32]monster.MonsterRef{nativeHunter.RefObjID: nativeHunter},
			[]monster.NestRow{{SpawnPoint: monster.SpawnPoint{RefObjID: nativeHunter.RefObjID, RegionID: at.RegionID, X: at.X + 3, Y: at.Y, Z: at.Z}, MaxCount: 1, RetailEvidence: true}},
		))
		game.items.Monsters.StartDivision(game.divisionID)
		game.items.Monsters.AdvancePopulation(now.UnixMilli())
		game.items.SyncServerActor(game.divisionID, actor, at, false, 0, false)
		if err := game.items.AdmitServerActor(game.divisionID, name); err != nil {
			t.Fatal(err)
		}
		unit := units[slices.IndexFunc(units, func(unit *caravanai.AgentUnit) bool { return unit.Name == name })]
		unit.RegionID, unit.X, unit.Y, unit.Z = at.RegionID, float32(at.X), float32(at.Y), float32(at.Z)
		target, _ := game.caravanNPCThreat(unit, now.UnixMilli())
		initial, ok := game.items.Monsters.Get(game.divisionID, target)
		if !ok || !initial.HunterMonster() {
			t.Fatalf("%s did not acquire a native hunter", name)
		}
		for range 80 {
			now = now.Add(100 * time.Millisecond)
			game.caravanCast(actor, target, now.UnixMilli())
			tick(now.UnixMilli())
		}
		if injured, ok := game.items.Monsters.Get(game.divisionID, target); ok && injured.CurrentHP >= initial.CurrentHP {
			t.Fatalf("%s did not damage a native hunter", name)
		}
	}
	oldGID := trader.RuntimeTransportGID
	trader.ActiveCOS = nil
	trader.CurrentHP = new(int64)
	revived := game.items.SyncServerActor(game.divisionID, trader, at, true, 10, false)
	if revived.ActiveCOS == nil || revived.ActiveCOS.GID != oldGID || len(revived.ActiveCOS.Container.Rows) != 10 || !enterworld.CharacterAlive(revived) {
		t.Fatal("defeated caravan did not recover its actor and loaded transport")
	}
	// Hired goods are priced like a player's own load: the star thresholds
	// are shares of a full load of these goods in this transport, and the
	// goods sell at another town's shop as a player's sale would.
	three, five := game.items.ServerActorStarGoods(game.divisionID, trader.Name, 3), game.items.ServerActorStarGoods(game.divisionID, trader.Name, 5)
	if five <= 0 || three != five*400/1000 || game.items.ServerActorStarGoods(game.divisionID, trader.Name, 1) != five/10 {
		t.Fatalf("star goods 3=%d 5=%d are not the full-load shares", three, five)
	}
	if sale, ok := game.items.ServerActorCargoSale(game.divisionID, trader.Name, "NPC_WC_SPECIAL"); game.items.Commerce != nil && (!ok || sale <= 0) {
		t.Fatalf("the cargo did not value at Donwhang's shop: %d %v", sale, ok)
	} else if game.items.Commerce == nil && ok {
		t.Fatal("a sale valued without a shop catalog")
	}

	// A patrol thief clears all nearby cargo before it starts the native scroll.
	robber := deps.CharacterByName(game.divisionID, "[AI]Thief_Crow")
	units = game.caravanAgents.EnsureDivisionRoster(game.divisionID)
	robberUnit := units[slices.IndexFunc(units, func(u *caravanai.AgentUnit) bool { return u.Name == robber.Name })]
	robbery := simulation.Spawn{RegionID: robberUnit.RegionID, X: float64(robberUnit.X), Y: float64(robberUnit.Y), Z: float64(robberUnit.Z)}
	game.items.SyncServerActor(game.divisionID, robber, robbery, false, 0, false)
	// Even a thief hit in the fight resumes looking for goods once combat has stopped.
	game.caravanAgents.RecordPlayerAttack(game.divisionID, robber.Name, trader.Name, 1, now.UnixMilli())
	var haul []uint32
	ref, _ := deps.Items.ItemRefByCodename("ITEM_ETC_TRADE_CH_01")
	for range 3 {
		item := game.items.Ground.Add(game.divisionID, grounditem.Item{
			Position:   grounditem.Point{RegionID: robbery.RegionID, X: float32(robbery.X), Z: float32(robbery.Z)},
			TradeOwner: trader.Job.Alias, RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 4,
		})
		haul = append(haul, item.Gid)
	}
	for i := range haul {
		game.showCaravanLoot(robber, robberUnit, nil, now.UnixMilli())
		if game.items.ServerActorReturnPending(game.divisionID, robber.Name) {
			t.Fatalf("the Den scroll started with %d stacks still on the ground", len(haul)-i)
		}
		_, robberUnit, _ = game.caravanAgents.StepAgent(context.Background(), game.divisionID, robber.Name, nil, now.UnixMilli())
		picked := 0
		for _, candidate := range haul {
			if _, left := game.items.Ground.Get(game.divisionID, candidate); !left {
				picked++
			}
		}
		if picked != i+1 {
			t.Fatalf("scan %d left %d of %d stacks on the ground", i+1, len(haul)-picked, len(haul))
		}
		if i == 0 {
			deps.Mutate(robber, "one-slot robber test transport", func() {
				robber.ActiveCOS.Container.Capacity = 1
			})
		}
		now = now.Add(time.Second)
	}
	// A different trader's goods cannot merge into the occupied slot.
	excess := game.items.Ground.Add(game.divisionID, grounditem.Item{
		Position:   grounditem.Point{RegionID: robbery.RegionID, X: float32(robbery.X), Z: float32(robbery.Z)},
		TradeOwner: "OtherTrader", RefObjID: ref.RefObjID, Codename: ref.Codename, TypeFlags: ref.TypeFlags(), StackCount: 4,
	})
	game.showCaravanLoot(robber, robberUnit, nil, now.UnixMilli())
	if _, left := game.items.Ground.Get(game.divisionID, excess.Gid); !left {
		t.Fatal("unmergeable cargo disappeared from the ground")
	}
	if !game.items.ServerActorReturnPending(game.divisionID, robber.Name) {
		t.Fatal("the Den scroll did not start after collecting the whole haul")
	}
	if ride := game.items.ServerActorRide(game.divisionID, robber.Name, true); !robber.ActiveCOS.Mounted {
		t.Fatalf("loaded thief could not mount during the scroll: %+v", ride)
	}
	game.keepCaravanSpeed(robber, robberUnit, now.UnixMilli())
	units = game.caravanAgents.EnsureDivisionRoster(game.divisionID)
	robberUnit = units[slices.IndexFunc(units, func(u *caravanai.AgentUnit) bool { return u.Name == robber.Name })]
	if want := game.caravanRunSpeed(trader); robberUnit.RunSpeed != want {
		t.Fatalf("loaded thief speed %v, want trader speed %v", robberUnit.RunSpeed, want)
	}

	// Regression: HealServerActor heals active transport HP alongside actor vitals, and
	// caravanCast does not interrupt an open skill cast when ServerActorCasting is true.
	cosHPBefore, cosMaxHP, cosLost := game.items.ServerActorTransportVitals(game.divisionID, trader.Name)
	if cosLost || cosMaxHP == 0 || cosHPBefore == 0 {
		t.Fatalf("unexpected transport vitals state: hp=%d max=%d lost=%v", cosHPBefore, cosMaxHP, cosLost)
	}
	deps.Mutate(trader, "damage transport", func() {
		trader.ActiveCOS.CurrentHP = 100
	})
	game.items.HealServerActor(game.divisionID, trader.Name, 500)
	cosHPAfter, _, _ := game.items.ServerActorTransportVitals(game.divisionID, trader.Name)
	if cosHPAfter <= 100 {
		t.Fatalf("expected HealServerActor to recover transport HP from 100, got %d", cosHPAfter)
	}
	if castRes := game.caravanCast(thief, enterworld.ObjectIDForCharacter(trader), now.Add(time.Minute).UnixMilli()); len(castRes.Frames) == 0 && len(castRes.Broadcast) == 0 {
		t.Fatal("expected initial thief bow cast to emit frames")
	}
	if game.items.ServerActorCasting(game.divisionID, thief.Name) {
		suppressed := game.caravanCast(thief, enterworld.ObjectIDForCharacter(trader), now.Add(time.Minute).UnixMilli())
		if len(suppressed.Frames) != 0 || len(suppressed.Broadcast) != 0 {
			t.Fatalf("expected overlapping caravanCast to suppress mid-cast restart, got frames=%d broadcast=%d", len(suppressed.Frames), len(suppressed.Broadcast))
		}
	}

	// Finish through the same arrival lane the live GameWorld uses.
	now = now.Add(5*time.Minute + time.Second)
	game.items.TickHook()(now.UnixMilli())
	ctx, cancel := context.WithCancel(context.Background())
	arrivalsDone := make(chan struct{})
	go func() {
		defer close(arrivalsDone)
		game.items.RunReturnArrivals(ctx)
	}()
	defer func() { cancel(); <-arrivalsDone }()
	den := caravanai.TownWaypoint(caravanai.TownThiefDen).RegionID
	wait.Eventually(t, 3*time.Second, "thief arrives in the Bandit Den", func() bool {
		return game.items.LiveSpawnFor(game.divisionID, robber).RegionID == den
	})
	cancel()
	<-arrivalsDone

	grand := caravanai.NewRuntime(cfg, nil, nil, caravanai.WorldHooks{})
	defer grand.Close()
	if !grand.StartGrandCaravan(game.divisionID, now.UnixMilli()) {
		t.Fatal("could not muster the shipped grand caravan")
	}
	departure := now.UnixMilli() + caravanai.GrandCaravanMusterMs
	grand.StepAgent(context.Background(), game.divisionID, robber.Name, nil, departure)
	game.items.TradeTiers = true
	var grandActors []*enterworld.Character
	var transports []uint32
	for _, u := range grand.EnsureDivisionRoster(game.divisionID) {
		if u.RunKind != caravanai.RunGrand || u.Role != caravanai.RoleTrader {
			continue
		}
		c := deps.CharacterByName(game.divisionID, u.Name)
		spawn := simulation.Spawn{RegionID: u.RegionID, X: float64(u.X), Y: float64(u.Y), Z: float64(u.Z)}
		loaded := game.items.SyncServerActorCargo(game.divisionID, c, spawn, false, u.CargoStacks, u.CargoStars, u.OriginTown == caravanai.TownDonwhang)
		if loaded.ActiveCOS == nil {
			t.Fatalf("grand trader %s left without a transport", u.Name)
		}
		transports = append(transports, loaded.ActiveCOS.GID)
		grandActors = append(grandActors, c)
	}
	stars := game.items.CaravanStarFrames(game.divisionID, nil, grandActors, departure)
	if len(transports) != 2 || len(stars) != 1 || !slices.Equal(stars[0].Payload, wire.EncodeCaravanStars(transports)) {
		t.Fatalf("expected two five-star transports for the departing convoy, transports=%v stars=%+v", transports, stars)
	}

}

/*
================
checkCaravanGear
================
*/
func checkCaravanGear(t *testing.T, c *enterworld.Character, catalogs combat.Catalogs) {
	t.Helper()
	plain := *c
	plain.MissionInventory = slices.Clone(c.MissionInventory)
	for i, row := range plain.MissionInventory {
		want := int64(5)
		if caravanai.SunRosterEnabled() && row.Slot != 6 {
			want = 7
		}
		if row.Slot == 8 || (row.Slot == 7 && !strings.HasPrefix(row.Codename, "ITEM_CH_SHIELD_")) {
			want = 0
		}
		if strings.HasSuffix(row.Codename, "_C_RARE") != (want > 0 && caravanai.HasSunGear(c.Name)) {
			t.Fatalf("%s has wrong gear tier in slot %d: %s", c.Name, row.Slot, row.Codename)
		}
		if row.Plus != want {
			t.Fatalf("%s %s +%d, want +%d", c.Name, row.Codename, row.Plus, want)
		}
		plain.MissionInventory[i].Plus = 0
	}
	before, _, err := combat.PlayerStats(&plain, catalogs)
	if err != nil {
		t.Fatal(err)
	}
	after, _, err := combat.PlayerStats(c, catalogs)
	if err != nil {
		t.Fatal(err)
	}
	if after.PhysicalAttackMax <= before.PhysicalAttackMax || after.MagicalAttackMax <= before.MagicalAttackMax {
		t.Fatalf("%s attack did not improve: %v/%v -> %v/%v", c.Name, before.PhysicalAttackMax, before.MagicalAttackMax, after.PhysicalAttackMax, after.MagicalAttackMax)
	}
	if after.PhysicalDefense <= before.PhysicalDefense || after.MagicalDefense <= before.MagicalDefense {
		t.Fatalf("%s defense did not improve: %v/%v -> %v/%v", c.Name, before.PhysicalDefense, before.MagicalDefense, after.PhysicalDefense, after.MagicalDefense)
	}
}

/*
================
TestCaravanPreyCandidatesReadViewPoses

The candidate list is the pass's coarse filter (region and X/Z
only); it must come from the views' own poses, never from the
per-player ground walk. The player below has no presence session at
all: the old read-everything list dropped such a player (and paid a
snapshot plus LiveSpawnFor for every other one), while the view
filter keeps it and the in-range read (caravanPrey) still decides.
================
*/
/*
================
caravanCandidateSource

The one-division character source the candidate test reads.
================
*/
type caravanCandidateSource struct {
	division string
	chars    []*enterworld.Character
}

func (s caravanCandidateSource) CharactersForDivision(division string) []*enterworld.Character {
	if division != s.division {
		return nil
	}
	return s.chars
}

func TestCaravanPreyCandidatesReadViewPoses(t *testing.T) {
	// Where the view stands the candidate: an arbitrary region and
	// offset, asserted verbatim below.
	const viewRegion = uint16(25000)
	const viewX = 100.5
	const viewZ = -40.25

	player := &enterworld.Character{ID: 41, Name: "PreyWalker"}
	actor := &enterworld.Character{ID: 42, Name: "RuntimeActor", RuntimeOnly: true}
	deps := &enterworld.Deps{Characters: caravanCandidateSource{division: wiringPublicationDivision, chars: []*enterworld.Character{player, actor}}}
	game := &gameplayPlane{divisionID: wiringPublicationDivision, deps: deps}
	game.caravanPreyStale = true
	pose := simulation.WorldState{Spawn: simulation.Spawn{RegionID: viewRegion, X: viewX, Z: viewZ}}
	views := []simulation.SessionView{
		{DivisionID: wiringPublicationDivision, CharacterID: player.ID, WorldInstance: domain.DefaultWorldInstance, World: pose},
		{DivisionID: wiringPublicationDivision, CharacterID: player.ID, WorldInstance: 7, World: pose},
		{DivisionID: wiringPublicationDivision, CharacterID: actor.ID, WorldInstance: domain.DefaultWorldInstance, World: pose},
		{DivisionID: "elsewhere", CharacterID: player.ID, WorldInstance: domain.DefaultWorldInstance, World: pose},
	}
	got := game.caravanPreyCandidates(views, 1000)
	if len(got) != 1 || got[0].name != "PreyWalker" {
		t.Fatalf("candidates = %+v, want the one default-world player", got)
	}
	if got[0].at.RegionID != viewRegion || got[0].at.X != float32(viewX) || got[0].at.Z != float32(viewZ) {
		t.Fatalf("candidate stands at %+v, want the view pose %d/%v/%v", got[0].at, viewRegion, viewX, viewZ)
	}
	if cached := game.caravanPreyCandidates(nil, 2000); len(cached) != 1 {
		t.Fatalf("unstaled candidates = %+v, want the cached list", cached)
	}
}

func TestCaravanAndPetRuleSwitches(t *testing.T) {
	t.Setenv(caravanai.EnvAICaravans, "on")
	t.Setenv("SRO_ATTACK_PET_EXPANSION", "on")
	for _, sun := range []string{"", "on", "off", "invalid"} {
		for _, pets := range []string{"", "on", "off", "invalid"} {
			t.Setenv(caravanai.EnvSunRoster, sun)
			t.Setenv("SRO_JOB_PET_EXPANSION", pets)
			found := 0
			for _, rule := range worldRules(false) {
				switch rule.Flag {
				case caravanai.EnvAICaravans:
					found++
					if rule.Why != "Populates the trade roads with optional job encounters." || strings.Contains(rule.Now, "Seal of Sun") != (sun == "on") {
						t.Fatalf("caravan rule with setting %q: %+v", sun, rule)
					}
				case "SRO_ATTACK_PET_EXPANSION":
					found++
					if strings.Contains(rule.Why, "Job suits,") != (pets != "on") {
						t.Fatalf("pet rule with setting %q: %+v", pets, rule)
					}
				}
			}
			if found != 2 {
				t.Fatal("missing caravan or pet rule")
			}
		}
	}
}
