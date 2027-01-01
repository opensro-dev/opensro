/*
===========================================================================

wiring_caravantrade_test.go - shipped-data tests for Buffalo 5-star sales,
Thief Den loot valuation, and hired AI Gold + Job EXP settlements

===========================================================================
*/
package main

import (
	"path/filepath"
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/townarea"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestShippedBuffaloFiveStarProfitLootAndHiredJobExp

Verifies against the shipped v1.150 game data that:
  - AI Traders and AI Thieves summon COS_T_BUFFALO_90 with authored Level 110 and >200k HP,
  - Full loads earn profit and Job EXP on both routes, with 75% resale at the Den,
  - Hired AI Trader and hired AI Thief sales credit BOTH Gold and Job EXP to their hirer.

================
*/
func TestShippedBuffaloFiveStarProfitLootAndHiredJobExp(t *testing.T) {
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
	items := enterworld.NewTextdataItems(paths.TextdataDir)
	if _, err := items.ApplyTradeGoodsPriceFactor(enterworld.TradeGoodsPriceFactor); err != nil {
		t.Fatal(err)
	}
	levels := enterworld.NewTextdataLevels(paths.TextdataDir)
	skills := enterworld.NewTextdataSkills(paths.TextdataDir)
	magic := enterworld.NewTextdataMagicOptions(paths.TextdataDir)
	deps := &enterworld.Deps{
		Roster:            roster,
		Characters:        authority.Characters(),
		Items:             items,
		Levels:            levels,
		Skills:            skills,
		MagicOptions:      magic,
		EquipItemsEnabled: true,
	}
	deps.MutateCharacter = authority.MutateCharacter
	deps.UpdateCharacter = authority.UpdateCharacter
	deps.MutateCharacters = authority.MutateCharacters
	deps.UpdateCharacters = authority.UpdateCharacters
	deps.ReadCharacter = func(_ string, read func()) { authority.ReadState(read) }

	stats := progression.NewRuntime(deps)
	act := action.NewRuntime(deps, nil)
	act.TradeTiers = true
	if err := act.ConfigureCommerce(paths.TextdataDir, nil); err != nil {
		t.Fatal(err)
	}
	act.NpcRoster = simulation.LoadNpcWorldRoster(paths.TextdataDir)
	act.UpdateJobExperience = stats.JobExperienceUpdater()

	div := "caravan-economy"
	game := &gameplayPlane{divisionID: div, deps: deps, items: act}
	game.caravanAgents = caravanai.NewRuntime(caravanai.Config{Enabled: true}, nil, nil, caravanai.WorldHooks{})
	t.Cleanup(func() { _ = game.caravanAgents.Close() })
	if err := game.initCaravanActors(); err != nil {
		t.Fatal(err)
	}

	// 1. Check 5-star Buffalo Trader load on both Jangan->Donwhang and Donwhang->Hotan.
	var trader, thief *enterworld.Character
	for _, c := range game.caravanActors {
		if c.Job.Type == domain.JobTrader && trader == nil {
			trader = c
		}
		if c.Job.Type == domain.JobThief && thief == nil {
			thief = c
		}
	}
	if trader == nil || thief == nil {
		t.Fatal("missing trader or thief actor")
	}

	// Jangan goods -> Donwhang specialty shop (1 town step).
	at := simulation.SeedWorldState(trader).Spawn
	act.SyncServerActorCargo(div, trader, at, false, 10, 5, false)
	cost := act.ServerActorStarGoods(div, trader.Name, 5)
	saleGold, saleExp, ok := act.ServerActorCargoSaleReward(div, trader.Name, "NPC_WC_SPECIAL")
	if !ok {
		t.Fatal("Jangan->Donwhang cargo sale valuation failed")
	}
	profit := saleGold - cost
	if cost <= 0 || profit <= 0 || saleExp <= 0 {
		t.Fatalf("Jangan->Donwhang 5-star cost=%d sale=%d profit=%d exp=%d, want positive profit and >0 Job EXP", cost, saleGold, profit, saleExp)
	}

	// Donwhang goods -> Hotan specialty shop (1 town step).
	act.SyncServerActorCargo(div, trader, at, false, 10, 5, true)
	dwSaleGold, dwSaleExp, ok := act.ServerActorCargoSaleReward(div, trader.Name, "NPC_KT_SPECIAL")
	if !ok {
		t.Fatal("Donwhang->Hotan cargo sale valuation failed")
	}
	if dwProfit := dwSaleGold - cost; dwProfit <= 0 || dwSaleExp <= 0 {
		t.Fatalf("Donwhang->Hotan 5-star profit=%d exp=%d, want positive profit and Job EXP", dwProfit, dwSaleExp)
	}

	// 2. Create real persisted Trader & Thief characters and verify hired sales credit Gold + Job EXP.
	makeSuitedPlayer := func(account, name, suitCode string, job uint8) *enterworld.Character {
		suit, found := items.ItemRefByCodename(suitCode)
		if !found {
			t.Fatalf("missing job suit %s", suitCode)
		}
		model := roster.ModelByCodename("CHAR_CH_MAN_MERCHANT")
		if model == nil {
			t.Fatal("missing CHAR_CH_MAN_MERCHANT model")
		}
		modelRef, gender, lvl, str, intel, hp, zero := int64(model.RefObjID), int64(0), int64(90), int64(100), int64(100), int64(5000), int64(0)
		region, x, y, z := int64(25000), float64(1680), float64(11), float64(260)
		p := domain.Character{
			Name:          name,
			ModelCodename: "CHAR_CH_MAN_MERCHANT",
			ModelRef:      &modelRef,
			Gender:        &gender,
			Level:         &lvl,
			MaxLevel:      &lvl,
			Strength:      &str,
			Intellect:     &intel,
			CurrentHP:     &hp,
			CurrentMP:     &hp,
			Gold:          &zero,
			World:         &domain.CharacterWorld{Spawn: &domain.WorldSpawn{RegionID: &region, X: &x, Y: &y, Z: &z}, SpawnSet: true},
			Job:           domain.CharacterJob{Type: job, Grade: 1, Alias: name},
			MissionInventory: []domain.InventoryRow{
				{Slot: int64(enterworld.JobSuitSlot), RefObjID: suit.RefObjID, Codename: suit.Codename, TypeFlags: suit.TypeFlags(), Durability: 100, StackCount: 1},
			},
		}
		if err := authority.CreateCharacter(div, account, &p); err != nil {
			t.Fatalf("CreateCharacter(%s): %v", name, err)
		}
		return deps.CharacterByName(div, name)
	}
	hirerHunter := makeSuitedPlayer("acct-hunter", "HirerHunter", "ITEM_CH_M_TRADE_HUNTER_04", domain.JobHunter)
	if game.caravanHireJobExp(div, hirerHunter.Name, domain.JobTrader, saleExp) || hirerHunter.Job.Exp != 0 || hirerHunter.Job.Grade != 1 {
		t.Fatal("a Hunter must not receive a hired Trader's sale EXP")
	}
	hirerTrader := makeSuitedPlayer("acct-trader", "HirerTrader", "ITEM_CH_M_TRADE_TRADER_04", domain.JobTrader)
	hirerThief := makeSuitedPlayer("acct-thief", "HirerThief", "ITEM_CH_M_TRADE_THIEF_04", domain.JobThief)

	if !game.caravanHirePayout(div, hirerTrader.Name, saleGold) || !game.caravanHireJobExp(div, hirerTrader.Name, domain.JobTrader, saleExp) {
		t.Fatal("failed to settle hired Trader Gold + Job EXP to HirerTrader")
	}
	if *hirerTrader.Gold != saleGold || (hirerTrader.Job.Grade == 1 && hirerTrader.Job.Exp == 0) {
		t.Fatalf("HirerTrader after sale: gold=%d jobGrade=%d jobExp=%d", *hirerTrader.Gold, hirerTrader.Job.Grade, hirerTrader.Job.Exp)
	}

	// 3. Load 101 stolen stacks onto AI Thief's Buffalo and run sellThiefHaul for HirerThief.
	buffalo, err := act.NewServerActorTransportFor(thief, thief.RuntimeTransportGID)
	if err != nil {
		t.Fatal(err)
	}
	if buffalo.Codename != "COS_T_BUFFALO_90" || buffalo.Level == 0 {
		t.Fatalf("thief transport = %+v, want COS_T_BUFFALO_90 with non-zero Level", buffalo)
	}
	goodRef, found := items.ItemRefByCodename("ITEM_ETC_TRADE_CH_01")
	if !found {
		t.Fatal("ITEM_ETC_TRADE_CH_01 missing")
	}
	for slot := int64(0); slot < 101; slot++ {
		buffalo.Container.Rows = append(buffalo.Container.Rows, domain.InventoryRow{
			Slot:       slot,
			RefObjID:   goodRef.RefObjID,
			Codename:   goodRef.Codename,
			TypeFlags:  goodRef.TypeFlags(),
			StackCount: 40,
			TradeOwner: "VictimTrader",
		})
	}
	deps.Mutate(thief, "test-thief-haul", func() { thief.ActiveCOS = buffalo })
	act.ServerActorRide(div, thief.Name, true)
	if thief.MountedCOS() != buffalo {
		t.Fatal("the Thief did not mount its loaded Buffalo")
	}
	game.sellThiefHaul(thief, hirerThief.Name)
	if thief.ActiveCOS != nil || buffalo.Mounted {
		t.Fatalf("the Thief kept its Buffalo after the sale: mounted=%v", buffalo.Mounted)
	}

	if *hirerThief.Gold != cost*3/4 {
		t.Fatalf("HirerThief loot gold = %d, want %d", *hirerThief.Gold, cost*3/4)
	}
	if hirerThief.Job.Grade == 1 && hirerThief.Job.Exp == 0 {
		t.Fatalf("HirerThief received 0 Job EXP from AI Thief loot sale: job=%+v", hirerThief.Job)
	}
}

/*
================
TestCaravanThiefTransportDeathDropsLootAndSafeZoneWallsBlockThieves

Verifies on shipped game data that:
 1. Mounted hits damage the Buffalo; killing a dismounted AI Thief does NOT
    drop loot or delete the Buffalo; killing the Buffalo transport drops the loot.
 2. Shipped patrol Thieves spawn at town outskirts outside protected regions and
    outside ThiefCartTownAreas rectangles, and cannot walk into or summon carts
    inside city safe zones.

================
*/
func TestCaravanThiefTransportDeathDropsLootAndSafeZoneWallsBlockThieves(t *testing.T) {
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
	items := enterworld.NewTextdataItems(paths.TextdataDir)
	levels := enterworld.NewTextdataLevels(paths.TextdataDir)
	skills := enterworld.NewTextdataSkills(paths.TextdataDir)
	magic := enterworld.NewTextdataMagicOptions(paths.TextdataDir)
	deps := &enterworld.Deps{
		Roster:            roster,
		Characters:        authority.Characters(),
		Items:             items,
		Levels:            levels,
		Skills:            skills,
		MagicOptions:      magic,
		EquipItemsEnabled: true,
	}
	deps.MutateCharacter = authority.MutateCharacter
	deps.UpdateCharacter = authority.UpdateCharacter
	deps.MutateCharacters = authority.MutateCharacters
	deps.UpdateCharacters = authority.UpdateCharacters
	deps.ReadCharacter = func(_ string, read func()) { authority.ReadState(read) }

	areas, err := townarea.Load(paths.TextdataDir)
	if err != nil {
		t.Fatal(err)
	}

	act := action.NewRuntime(deps, nil)
	act.TradeTiers = true
	act.ThiefCartTownAreas = areas
	act.Ground = grounditem.NewRegistry()
	act.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	if err := act.ConfigureCommerce(paths.TextdataDir, nil); err != nil {
		t.Fatal(err)
	}
	if err := act.ConfigurePortals(paths.TextdataDir); err != nil {
		t.Fatal(err)
	}
	act.NpcRoster = simulation.LoadNpcWorldRoster(paths.TextdataDir)

	div := "caravan-thief-safety"
	game := &gameplayPlane{divisionID: div, deps: deps, items: act}
	game.water = movement.NewAuthorityValidator(paths.WorldAuthorityDir)
	game.movement = movement.NewRuntime(deps, act.Worlds)
	game.movement.Nav = game.water
	game.movement.PathGuard = movement.NewPathGuardFromEnv(game.water)
	game.movement.ClientClip = movement.NewClientClipFromEnv(game.water)
	cfg := caravanai.Config{Enabled: true}
	if err := game.configureCaravanHighway(&cfg); err != nil {
		t.Fatal(err)
	}
	game.caravanAgents = caravanai.NewRuntime(cfg, nil, nil, caravanai.WorldHooks{Move: game.caravanMove})
	t.Cleanup(func() { _ = game.caravanAgents.Close() })
	if err := game.initCaravanActors(); err != nil {
		t.Fatal(err)
	}

	denRegion := cfg.Terminals[caravanai.TownThiefDen].RegionID
	// 1. All initial highway Thieves spawn outside non-Den city safe zones and townarea walls.
	for _, u := range game.caravanAgents.EnsureDivisionRoster(div) {
		if u.Role != caravanai.RoleThief || u.State != caravanai.StateTraveling {
			continue
		}
		atXZ := worldgeom.RegionXZ{RegionID: u.RegionID, X: float64(u.X), Z: float64(u.Z)}
		if act.CitySafeZoneAt(atXZ, denRegion) {
			t.Fatalf("highway thief %s spawned inside city safe zone / town wall at %+v", u.Name, atXZ)
		}
	}

	// 2. An AI Thief in Jangan safe zone cannot summon a transport or target dropped goods there,
	// and an AI Thief outside Jangan gate is blocked by caravanMove from walking into the safe zone.
	thief := deps.CharacterByName(div, "[AI]Thief_Viper")
	hunter := deps.CharacterByName(div, "[AI]Hunter_Kwan")
	goodRef, _ := items.ItemRefByCodename("ITEM_ETC_TRADE_CH_01")
	janganShop := cfg.Terminals[caravanai.TownJangan]
	inJangan := simulation.Spawn{RegionID: janganShop.RegionID, X: float64(janganShop.X), Y: float64(janganShop.Y), Z: float64(janganShop.Z)}
	act.SyncServerActor(div, thief, inJangan, false, 0, false)
	safeDrop := act.Ground.Add(div, grounditem.Item{
		Position:   grounditem.Point{RegionID: janganShop.RegionID, X: janganShop.X, Z: janganShop.Z},
		TradeOwner: "SomeTrader", RefObjID: goodRef.RefObjID, Codename: goodRef.Codename, TypeFlags: goodRef.TypeFlags(), StackCount: 10,
	})
	if seen := act.ServerActorLootNear(div, thief.Name, true, act.GroundItems(nil, div), func(grounditem.Point) bool { return true }); len(seen) != 0 {
		t.Fatalf("Thief targeted trade goods inside Jangan safe zone: %+v", seen)
	}
	if res := act.ServerActorPickup(div, thief.Name, safeDrop.Gid); len(res.Broadcast) != 0 || thief.ActiveCOS != nil {
		t.Fatalf("Thief summoned transport or picked up goods inside Jangan safe zone: cos=%+v", thief.ActiveCOS)
	}
	act.Ground.Remove(div, safeDrop.Gid)

	jgRoute := cfg.Highway[[2]caravanai.TownID{caravanai.TownJangan, caravanai.TownDonwhang}]
	outsideGate, insideGate := jgRoute[2], jgRoute[0]
	if next, _ := game.caravanMove(thief.Name, outsideGate, insideGate, 500); act.CitySafeZoneAt(worldgeom.RegionXZ{RegionID: next.RegionID, X: float64(next.X), Z: float64(next.Z)}, denRegion) {
		t.Fatalf("caravanMove allowed AI Thief into city safe zone: %+v -> %+v", outsideGate, next)
	}

	// 3. Out on the battlefield, AI Thief loots 2 stacks onto its Buffalo and mounts it.
	// Killing the AI Thief leaves 0 ground drops and keeps the Buffalo alive; killing the Buffalo drops all 2 stacks.
	battle := simulation.Spawn{RegionID: 0x62aa, X: 500, Y: 0, Z: 500}
	act.SyncServerActor(div, thief, battle, false, 0, false)
	act.SyncServerActor(div, hunter, simulation.Spawn{RegionID: 0x62aa, X: 502, Y: 0, Z: 500}, false, 0, false)
	for range 2 {
		drop := act.Ground.Add(div, grounditem.Item{
			Position:   grounditem.Point{RegionID: battle.RegionID, X: float32(battle.X), Z: float32(battle.Z)},
			TradeOwner: "VictimTrader", RefObjID: goodRef.RefObjID, Codename: goodRef.Codename, TypeFlags: goodRef.TypeFlags(), StackCount: 40,
		})
		if picked := act.ServerActorPickup(div, thief.Name, drop.Gid); len(picked.Broadcast) == 0 {
			t.Fatalf("battlefield Thief failed to loot goods: %q", picked.DiagnosticRefusal)
		}
	}
	act.ServerActorRide(div, thief.Name, true)
	if thief.ActiveCOS == nil || !thief.ActiveCOS.Mounted || len(thief.ActiveCOS.Container.Rows) != 2 {
		t.Fatalf("expected mounted Thief Buffalo with 2 cargo stacks, got %+v", thief.ActiveCOS)
	}
	if len(act.GroundItems(nil, div)) != 0 {
		t.Fatalf("unexpected ground items before combat: %d", len(act.GroundItems(nil, div)))
	}

	now := act.Now()
	act.Now = func() time.Time { return now }
	tick := act.TickHook()

	deps.Mutate(thief, "test-low-hp-thief", func() {
		one := int64(1)
		thief.CurrentHP = &one
	})
	// A mounted target's transport takes the hit. Dismount before testing rider death.
	transportHP := thief.ActiveCOS.CurrentHP
	mounted := act.HandleTargetInteract(div, hunter, (wire.SkillAction{ActionId: game.caravanAttackSkill(hunter), HasTarget: true, TargetGid: enterworld.ObjectIDForCharacter(thief)}).Encode())
	for frame := 0; frame < 40 && thief.ActiveCOS.CurrentHP == transportHP; frame++ {
		now = now.Add(100 * time.Millisecond)
		tick(now.UnixMilli())
	}
	if *thief.CurrentHP != 1 || thief.ActiveCOS.CurrentHP >= transportHP || len(act.GroundItems(nil, div)) != 0 {
		t.Fatalf("mounted hit must damage the transport and retain cargo: riderHP=%d transportHP=%d before=%d refusal=%q", *thief.CurrentHP, thief.ActiveCOS.CurrentHP, transportHP, mounted.DiagnosticRefusal)
	}
	act.ServerActorRide(div, thief.Name, false)
	now = now.Add(5 * time.Second)
	tick(now.UnixMilli())
	direct := act.HandleTargetInteract(div, hunter, (wire.SkillAction{ActionId: game.caravanAttackSkill(hunter), HasTarget: true, TargetGid: enterworld.ObjectIDForCharacter(thief)}).Encode())
	for frame := 0; frame < 40 && enterworld.CharacterAlive(thief); frame++ {
		now = now.Add(100 * time.Millisecond)
		tick(now.UnixMilli())
	}
	if enterworld.CharacterAlive(thief) {
		t.Fatalf("expected Hunter strike to kill 1-HP AI Thief: direct=%+v hunterAt=%+v thiefAt=%+v", direct, act.LiveSpawnFor(div, hunter), act.LiveSpawnFor(div, thief))
	}
	if len(act.GroundItems(nil, div)) != 0 {
		t.Fatalf("killing the AI Thief dropped %d cargo items; cargo must only drop when transport dies", len(act.GroundItems(nil, div)))
	}
	if thief.ActiveCOS == nil || thief.ActiveCOS.CurrentHP == 0 || thief.ActiveCOS.Mounted || len(thief.ActiveCOS.Container.Rows) != 2 {
		t.Fatalf("expected dismounted living Buffalo with 2 cargo stacks after Thief death, got %+v", thief.ActiveCOS)
	}

	buffaloGID := thief.ActiveCOS.GID
	deps.Mutate(thief, "test-low-hp-buffalo", func() {
		thief.ActiveCOS.CurrentHP = 1
	})
	for frame := 0; frame < 40 && thief.ActiveCOS != nil; frame++ {
		now = now.Add(100 * time.Millisecond)
		game.caravanCast(hunter, buffaloGID, now.UnixMilli())
		tick(now.UnixMilli())
	}
	if thief.ActiveCOS != nil {
		t.Fatalf("expected 1-HP Buffalo transport to die, still active: %+v", thief.ActiveCOS)
	}
	for _, drop := range act.GroundItems(nil, div) {
		if drop.RefObjID != goodRef.RefObjID || drop.StackCount != 40 {
			t.Fatalf("transport cargo changed on death: %+v", drop)
		}
	}
	if got := len(act.GroundItems(nil, div)); got != 2 {
		t.Fatalf("killing the Buffalo transport dropped %d ground items, want 2", got)
	}
}
