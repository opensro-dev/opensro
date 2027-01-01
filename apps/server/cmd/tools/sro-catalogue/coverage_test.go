/*
===========================================================================

coverage_test.go - every shard setting is modelled or exempt, and every
modelled setting moves the output (#2542)

===========================================================================
*/
package main

import (
	"bytes"
	"encoding/json"
	"opensro.online/server/internal/testsupport/clientdata"
	"os"
	"strconv"
	"strings"
	"testing"

	"opensro.online/server/internal/catalogue"
	"opensro.online/server/internal/config/shardsettings"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/tunables"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/alexandriatest"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"opensro.online/server/internal/testsupport/tier"
)

/*
================
TestEveryShardSettingIsModelledOrExempt

The coverage table's partition: every shard setting is read by a named
catalogue function or listed with a reason, never both, never neither,
with no stale names - and the Setting.Catalogue flag agrees with the
table, so the pin in resolveShardSettings cannot drift from it either.
================
*/
func TestEveryShardSettingIsModelledOrExempt(t *testing.T) {
	known := map[string]bool{}
	for _, s := range shardsettings.Settings {
		known[s.Env] = true
		reader, modelled := catalogueReaders[s.Env]
		reason, exempt := catalogueExempt[s.Env]
		switch {
		case modelled && exempt:
			t.Errorf("%s is both modelled and exempt; pick one", s.Env)
		case !modelled && !exempt:
			t.Errorf("%s is neither modelled nor exempt: model it in the catalogue or list it in coverage.go with a reason", s.Env)
		case modelled && strings.TrimSpace(reader) == "":
			t.Errorf("%s is modelled by an unnamed function; name it in coverage.go", s.Env)
		case exempt && strings.TrimSpace(reason) == "":
			t.Errorf("%s is exempt without a reason", s.Env)
		}
		if s.Catalogue != modelled {
			t.Errorf("%s: Catalogue flag is %v but coverage.go models it %v; the flag and the table must agree", s.Env, s.Catalogue, modelled)
		}
	}
	for env := range catalogueReaders {
		if !known[env] {
			t.Errorf("catalogueReaders names %s, which is not a shard setting", env)
		}
	}
	for env := range catalogueExempt {
		if !known[env] {
			t.Errorf("catalogueExempt names %s, which is not a shard setting", env)
		}
	}
}

/*
================
flipFixture

The loaded textdata the flip builds share: items, skills, levels, the
commerce catalogue and the baseline monsters, items and NPCs, each
loaded once under the deployment defaults.
================
*/
type flipFixture struct {
	dir      string
	header   catalogue.Header
	skills   *enterworld.TextdataSkills
	levels   enterworld.LevelDataSource
	items    *enterworld.TextdataItems
	itemID   func(string) uint32
	monsters []catalogue.Monster
	shops    *commerce.Catalog
	npcs     []catalogue.Npc
	alchemy  *alchemy.Catalog
}

/*
================
newFlipFixture
================
*/
func newFlipFixture(t *testing.T) *flipFixture {
	t.Helper()
	dir := gamedatatest.TextdataDir(t)
	fx := &flipFixture{dir: dir, header: catalogue.Header{SchemaVersion: catalogue.SchemaVersion}}
	fx.skills = enterworld.NewTextdataSkills(dir)
	fx.levels = enterworld.NewTextdataLevels(dir)
	fx.items = enterworld.NewTextdataItems(dir)
	fx.itemID = func(codename string) uint32 {
		if ref, ok := fx.items.ItemRefByCodename(codename); ok {
			return ref.RefObjID
		}
		return 0
	}
	population, err := shardPopulation(dir, monster.Cap110Enabled())
	if err != nil {
		t.Fatal(err)
	}
	if fx.monsters, err = catalogue.BuildMonsters(catalogue.MonsterSource{Template: population,
		ItemID: fx.itemID, Skills: fx.skills}); err != nil {
		t.Fatal(err)
	}
	if fx.shops, err = shardShops(dir, fx.items); err != nil {
		t.Fatal(err)
	}
	fx.npcs = catalogue.BuildNpcs(catalogue.NpcSource{Roster: simulation.LoadNpcWorldRoster(dir), Shops: fx.shops})
	if fx.alchemy, err = alchemy.LoadCatalog(dir, fx.items); err != nil {
		t.Fatal(err)
	}
	return fx
}

/*
================
build

One family's published output under the caller's environment, or a
fatal test error.
================
*/
func (fx *flipFixture) build(t *testing.T, family string) []byte {
	t.Helper()
	data, err := fx.buildErr(t, family)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

/*
================
buildErr

The same build, with the monsters family's errors returned instead of
fatal: a refusal flip asserts on them.
================
*/
func (fx *flipFixture) buildErr(t *testing.T, family string) ([]byte, error) {
	t.Helper()
	marshal := func(v any) []byte {
		data, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	switch family {
	case "droptables":
		return marshal(catalogue.BuildDropTables(fx.monsters, fx.itemID, fx.header)), nil
	case "levels":
		mastery, err := progression.BetaMasteryFromEnv()
		if err != nil {
			t.Fatal(err)
		}
		cap, err := progression.LevelCapFromEnv()
		if err != nil {
			t.Fatal(err)
		}
		return marshal(catalogue.BuildLevels(fx.header, fx.levels, mastery, cap)), nil
	case "items":
		items, err := shardItems(fx.dir)
		if err != nil {
			t.Fatal(err)
		}
		return marshal(catalogue.BuildItems(catalogue.ItemSource{Refs: itemRefs(items),
			Usable: action.ItemUseSupported, PetGearFactor: store.DefaultPetGearDropFactor})), nil
	case "shops":
		shops, err := shardShops(fx.dir, fx.items)
		if err != nil {
			t.Fatal(err)
		}
		return marshal(shops.Tabs), nil
	case "trade":
		settings, err := tunables.Parse(os.Getenv)
		if err != nil {
			t.Fatal(err)
		}
		restore := tunables.Swap(settings)
		defer restore()
		quotes := catalogue.BuildTrade(fx.shops.TradeQuotations, func(id uint32) *enterworld.ItemRef {
			if ref, ok := fx.items.ItemRefByID(id); ok {
				return ref
			}
			return nil
		}, func(id uint32) bool {
			for _, npc := range fx.npcs {
				if npc.ID == id {
					return true
				}
			}
			return false
		})
		if action.TradeTiersFromEnv() {
			route, codenames := action.TradeRouteProfit(fx.shops), map[uint32]string{}
			for _, npc := range fx.npcs {
				codenames[npc.ID] = npc.Codename
			}
			catalogue.ApplyTradeRoutes(quotes, func(npcID, itemID uint32) int64 {
				return route(codenames[npcID], itemID)
			}, action.RaiseRouteProfit)
		}
		return marshal(quotes), nil
	case "monsters":
		population, err := shardPopulation(fx.dir, monster.Cap110Enabled())
		if err != nil {
			return nil, err
		}
		monsters, err := catalogue.BuildMonsters(withShardMonsterRules(catalogue.MonsterSource{Template: population,
			ItemID: fx.itemID, Skills: fx.skills}))
		if err != nil {
			return nil, err
		}
		return marshal(monsters), nil
	case "npcs-alexandria":
		// The shipped test data carries no alexandria-overlay.json, so
		// the roster cannot move over it; both sides build over one
		// synthesized variant directory instead (alexandriatest), the
		// off side first, under the posture the caller set.
		native := simulation.LoadNpcWorldRoster(fx.dir)
		if len(native) == 0 {
			t.Fatal("no NPC roster to vary")
		}
		variant := alexandriatest.Variant(t, strconv.FormatUint(uint64(native[0].RefObjID), 10))
		side := func() []byte {
			return marshal(catalogue.BuildNpcs(catalogue.NpcSource{
				Roster: simulation.LoadNpcWorldRoster(variant.Dir), Shops: fx.shops}))
		}
		base := side()
		t.Setenv("SRO_ALEXANDRIA", "on")
		if got := side(); bytes.Equal(base, got) {
			t.Fatal("SRO_ALEXANDRIA=on left npcs.json unchanged over the variant roster")
		}
		return nil, nil
	case "quests":
		itemSource, err := shardItems(fx.dir)
		if err != nil {
			t.Fatal(err)
		}
		rows, err := shardQuests(fx.dir, itemSource, fx.itemID)
		if err != nil {
			return nil, err
		}
		return marshal(rows), nil
	case "magic-pop":
		levelCap, err := progression.LevelCapFromEnv()
		if err != nil {
			return nil, err
		}
		pool, err := catalogue.BuildMagicPop(fx.dir, fx.items, levelCap)
		if err != nil {
			return nil, err
		}
		return marshal(pool), nil
	case "events":
		return marshal(catalogue.BuildEvents(fx.header, fx.itemID)), nil
	case "alchemy":
		catalog := *fx.alchemy
		rates, err := alchemy.ReinforceRatesFromEnv()
		if err != nil {
			t.Fatal(err)
		}
		catalog.Rates = rates
		maxPlus, err := alchemy.ReinforceMaxPlusFromEnv()
		if err != nil {
			t.Fatal(err)
		}
		catalog.MaxPlus = maxPlus
		rows := skillRows(fx.skills)
		return marshal(catalogue.BuildAlchemy(fx.header, catalogue.AlchemySource{Catalog: &catalog,
			ItemID: fx.itemID, Skills: rows, SkillName: func(row enterworld.SkillRow) string {
				return row.Codename
			}})), nil
	}
	t.Fatalf("unknown flip family %q", family)
	return nil, nil
}

/*
================
TestModelledSettingsMoveTheOutput

The sensitivity half of the contract: the catalogue is built under the
deployment defaults, each modelled setting is flipped to a non-default
value on top of its prerequisites, and the output it feeds must differ -
a reader that ignores its setting fails here. Prerequisites pin the
posture a setting only matters in (a tomb rate needs the tomb), on both
sides alike. The beta rules ride droptables.json's beta object, which
the deployed shard runs with beta growth on, so their flips sit on that
posture too; the unique rules stand outside it (#2537), so their flips
sit on the defaults alone. Two settings can show no flip over the
shipped data
(their variant populations are not in it); flipUnitProven names the
unit test that proves each of those readers instead.
================
*/
func TestModelledSettingsMoveTheOutput(t *testing.T) {
	tier.Long(t, "every modelled catalogue setting moves the output it feeds")
	clientdata.RequireNativeGameData(t)
	for _, s := range shardsettings.Settings {
		t.Setenv(s.Env, "")
	}
	if err := resolveShardSettings(); err != nil {
		t.Fatal(err)
	}
	fx := newFlipFixture(t)
	const halloweenWindow = "2026-10-24T00:00:00Z/2026-11-15T00:00:00Z"
	growth := map[string]string{"SRO_BETA_GROWTH": "on"}
	const christmasWindow = "2026-11-27T00:00:00Z/2027-01-07T00:00:00Z"
	christmas := map[string]string{"SRO_CHRISTMAS_EVENT": "on", "SRO_CHRISTMAS_EVENT_WINDOW": christmasWindow}
	sook := map[string]string{"SRO_CHRISTMAS_EVENT": "on", "SRO_CHRISTMAS_EVENT_WINDOW": christmasWindow,
		"SRO_CHRISTMAS_EVENT_MODE": "so_ok_2006"}
	// A refusal flip proves the switch is read where its variant data is
	// not shipped: the flipped build must refuse, naming the gate, where
	// the base build succeeded. On a deploy whose data carries the
	// variant populations the same flip changes monsters.json instead.
	flips := []struct {
		env     string
		value   string
		also    map[string]string
		family  string
		refusal string
	}{
		{"SRO_BETA_GROWTH", "on", nil, "droptables", ""},
		{"SRO_BETA_HUNT_SKILL_FLOOR", "20", growth, "droptables", ""},
		{"SRO_BETA_SKILL_EXP_RATE", "37", growth, "droptables", ""},
		{"SRO_BETA_DROP_RATE", "4", growth, "droptables", ""},
		{"SRO_BETA_DROP_CAP", "12", growth, "droptables", ""},
		{"SRO_BETA_GOLD_RATE", "3", growth, "droptables", ""},
		{"SRO_BETA_RARE_RATE", "3", growth, "droptables", ""},
		{"SRO_BETA_SEAL_RATES", "on", growth, "droptables", ""},
		{"SRO_BETA_DROP_MIX", "on", growth, "droptables", ""},
		{"SRO_BETA_SHOP_ONLY_DEGREE9", "on", growth, "droptables", ""},
		{"SRO_ELIXIR_DROPS_OFF", "off", growth, "droptables", ""},
		{"SRO_ALCHEMY_MATERIAL_DROPS_OFF", "on", growth, "droptables", ""},
		{"SRO_ABOVE_DEGREE9_DROPS_OFF", "on", nil, "droptables", ""},
		{"SRO_SUN_EVENT_ONLY", "on", nil, "droptables", ""},
		{"SRO_SUN_DROP_RATE", "5", growth, "droptables", ""},
		{"SRO_SUN_CURVE_FIX", "on", growth, "droptables", ""},
		{"SRO_UNIQUE_GAP_EXEMPT", "off", nil, "droptables", ""},
		{"SRO_UNIQUE_POP_TICKET", "off", nil, "droptables", ""},
		{"SRO_UNIQUE_MAX_LEVEL_LOOT", "on", nil, "droptables", ""},
		{"SRO_UNIQUE_SEAL_DROPS", "on", nil, "droptables", ""},
		{"SRO_EARN_DROP_ROWS", "on", nil, "droptables", ""},
		{"SRO_UNIQUE_LOOT_DEGREE", "10", map[string]string{"SRO_UNIQUE_MAX_LEVEL_LOOT": "on"}, "droptables", ""},
		{"SRO_UNIQUE_SEAL_CHANCES", "moon=10,sun=5", map[string]string{"SRO_UNIQUE_SEAL_DROPS": "on"}, "droptables", ""},
		{"SRO_UNIQUE_HIGH_LEVEL_SUN", "on", map[string]string{"SRO_UNIQUE_SEAL_DROPS": "on"}, "droptables", ""},
		{"SRO_FIELD_SUN_KILLS", "1300000", nil, "droptables", ""},
		{"SRO_STR_INT_UNIQUES", "on", nil, "monsters", ""},
		// At the default cap 90 the shipped Qin-Shi tomb's ordinary
		// monsters (95-100) move down to 89.
		{"SRO_MOB_LEVEL_CLAMP", "on", nil, "monsters", ""},
		{"SRO_BETA_MASTERY", "on", nil, "levels", ""},
		{"SRO_STABLE_PURIFY_CHANCE", "37", nil, "quests", ""},
		{"SRO_BETA_GROWTH_BANDS", "1-110:2", growth, "quests", ""},
		{"SRO_BETA_QUEST_BANDS", "1-110:2", growth, "quests", ""},
		{"SRO_LEVEL_CAP", "110", nil, "levels", ""},
		{"SRO_MAX_LEVEL", "120", nil, "levels", ""},
		{"SRO_STACK_SIZES", "off", nil, "items", ""},
		{"SRO_TRADE_TIERS", "off", nil, "items", ""},
		{"SRO_UNICORN_LIKE_RUDOLPH", "on", nil, "items", ""},
		{"SRO_CHRISTMAS_REWARD_STACKS", "on", nil, "items", ""},
		{"SRO_SHOP_EXTRA_GOODS", "off", nil, "shops", ""},
		{"SRO_JANGAN_ALCHEMY_SHOP", "off", nil, "shops", ""},
		{"SRO_TOWN_XL_POTIONS", "off", nil, "shops", ""},
		{"SRO_ABOVE_DEGREE9_GOODS_OFF", "on", nil, "shops", ""},
		{"SRO_TRADE_ROUTE_DONWHANG_PERCENT", "150", nil, "trade", ""},
		{"SRO_TRADE_ROUTE_HOTAN_PERCENT", "160", nil, "trade", ""},
		{"SRO_TRADE_ROUTE_SAMARKAND_PERCENT", "170", nil, "trade", ""},
		{"SRO_TRADE_ROUTE_CONSTANTINOPLE_PERCENT", "180", nil, "trade", ""},
		{"SRO_CAP110_MONSTERS", "on", map[string]string{"SRO_ALEXANDRIA": "on"}, "monsters", "cap110-monsters.txt"},
		{"SRO_PHARAOH_TOMB", "on", nil, "monsters", "SRO_PHARAOH_TOMB requires"},
		{"SRO_CAP110_TEMPLE", "on", nil, "monsters", "SRO_CAP110_TEMPLE requires"},
		{"SRO_FORGOTTEN_WORLD_ENTRY", "on", nil, "monsters", "SRO_FORGOTTEN_WORLD_ENTRY requires"},
		{"SRO_SKYTEMPLE", "on", nil, "monsters", "skytemple population"},
		{"SRO_ROC", "on", nil, "monsters", "roc population"},
		{"SRO_ARABIA", "on", nil, "monsters", "arabia population"},
		{"SRO_CAP110_QINSHI", "on", nil, "monsters", "SRO_CAP110_QINSHI requires"},
		{"SRO_JUPITER", "on", nil, "monsters", "jupiter-field.txt"},
		{"SRO_JUPITER_TEMPLE", "on", nil, "monsters", "SRO_JUPITER_TEMPLE requires"},
		{"SRO_MUHAN", "on", nil, "monsters", "muhan-waves.txt"},
		{"SRO_HUNTING2", "on", nil, "monsters", "hunting2-field.txt"},
		{"SRO_PHARAOH_TEMPLE", "on", nil, "monsters", "pharaoh-temple.txt"},
		{"SRO_JUPITER_TEMPLE", "on", nil, "monsters", "SRO_JUPITER_TEMPLE requires"},
		{"SRO_QINSHI_TOMB", "off", nil, "monsters", ""},
		{"SRO_ALEXANDRIA_EXTRA_NESTS", "on", nil, "monsters", "SRO_CAP110_MONSTERS"},
		{"SRO_ALEXANDRIA", "on", nil, "npcs-alexandria", ""},
		{"SRO_HALLOWEEN_EVENT", "on", map[string]string{"SRO_HALLOWEEN_EVENT_WINDOW": halloweenWindow}, "events", ""},
		{"SRO_HALLOWEEN_EVENT_WINDOW", "2026-10-25T00:00:00Z/2026-11-16T00:00:00Z",
			map[string]string{"SRO_HALLOWEEN_EVENT": "on", "SRO_HALLOWEEN_EVENT_WINDOW": halloweenWindow}, "events", ""},
		{"SRO_ATTACK_PET_EXPANSION", "on", nil, "items", ""},
		{"SRO_SEAL_PITY", "on", nil, "droptables", ""},
		{"SRO_SEAL_PITY_THRESHOLDS", "9:moon:2", map[string]string{"SRO_SEAL_PITY": "on"}, "droptables", ""},
		{"SRO_SEAL_PITY_DAILY_CAP", "2", map[string]string{"SRO_SEAL_PITY": "on"}, "droptables", ""},
		{"SRO_CHRISTMAS_EVENT", "on", map[string]string{"SRO_CHRISTMAS_EVENT_WINDOW": christmasWindow}, "events", ""},
		{"SRO_CHRISTMAS_EVENT_WINDOW", "2026-11-28T00:00:00Z/2027-01-08T00:00:00Z", christmas, "events", ""},
		{"SRO_CHRISTMAS_EVENT_MODE", "so_ok_2006", christmas, "events", ""},
		{"SRO_CHRISTMAS_SOOK_BOX_CHANCE", "3", sook, "events", ""},
		{"SRO_CHRISTMAS_SOOK_GIFTS", "ITEM_ETC_HP_POTION_01=1", sook, "events", ""},
		{"SRO_CHRISTMAS_WEEKLY_GIFTS", "on", christmas, "events", ""},
		{"SRO_GACHA_EARN_SOURCES", "on", sook, "events", ""},
		{"SRO_TOMB_TREASURE_BOXES", "on", nil, "monsters", ""},
		{"SRO_GACHA_POOL_V2", "off", map[string]string{"SRO_MAGIC_POP_V1696": "off"}, "magic-pop", ""},
		{"SRO_MAGIC_POP_SEAL_CHANCES", "star=44,moon=9,sun=2", nil, "magic-pop", ""},
		{"SRO_ALCHEMY_RATES", "off", nil, "alchemy", ""},
		{"SRO_ALCHEMY_MAX_PLUS", "11", nil, "alchemy", ""},
	}
	// flipUnitProven names the modelled settings whose flip no build
	// over the shipped data can show, and the test that proves the
	// reader instead. Every other modelled setting flips above.
	flipUnitProven := map[string]string{
		"SRO_MAGIC_POP_V1696":           "the shipped native fixture has no v1.696 tables; action.TestConfigureGachaPicksTheTablesByFlag exercises the shared loader with both generations present",
		"SRO_JANGAN_CAVE_EXTRA_NESTS":   "the copies are pinned by the monster package's TestWithJanganCaveExtraNests and the env read by its TestJanganCaveExtraNestsEnabled; every copy stands in its source nest's region on the same monster, so no monster or region in the catalogue can differ",
		"SRO_NASRUN":                    "commerce.TestNasrunGoodsFollowTheSwitch proves both switches gate the optional imported token goods",
		"SRO_NASRUN_UNIQUE_DROPS":       "commerce.TestNasrunGoodsFollowTheSwitch proves both switches gate the optional imported token goods",
		"SRO_CRAFTING":                  "commerce.TestCraftGoodsFollowTheirSwitches proves the switch gates the optional imported material",
		"SRO_JOB_EQUIPMENT":             "commerce.TestCraftGoodsFollowTheirSwitches proves the switch gates the optional imported stone",
		"SRO_FORTRESS_SIEGE_ENGINES":    "commerce.TestSiegeGoodsFollowTheirSwitch proves the switch gates the optional imported goods",
		"SRO_HIGH_LEVEL_SEALS":          "the rows are pinned by the loot package's TestHighLevelSealsFillOnlyTheEmptyRowsWithTheLevelsStar and the env read by its TestHighLevelSealsFromEnv; the shipped fixture has no monster above level 94, so no drop table can differ",
		"SRO_CAP110_ITEMS":              "the env read is pinned by the monster package's TestExpansionLootFollowsTheGearOrTheField and the table by the loot package's TestCap110EquipmentUsesInstalledExpansionBucket; the shipped data has no such table, so the build refuses before a drop can differ",
		"SRO_CAP110_LEVEL100":           "the level-100 slice's admission is pinned by the monster package's TestCap110Level100SliceFollowsItsFlag; over the shipped data the cap-110 build refuses before the slice can differ",
		"SRO_PHARAOH_TOMB_GEAR_RATE":    "the modelled counts are pinned by the catalogue package's TestPharaohGearRateScalesTheTombDrops and the env read by the monster package's TestAppendPharaohTombReadsTheGearRate; over the shipped data the tomb build refuses before the rate can differ",
		"SRO_ALEXANDRIA_HIDE_D11_GOODS": "the withholding is pinned by the commerce package's TestWithholdAlexandriaD11 and the env read by its TestAlexandriaHideD11GoodsFromEnv; over the shipped data no Alexandria shop tab exists, so no shop output can differ",
		"SRO_SHIPWRECK_FROM_90":         "the band is pinned by the temple package's TestShipwreckFrom90LowersOnlyTheLowerShipwreck and the Hole and gate by the action package's TestShipwreckFrom90AdmitsTheLevelCap; it changes only an entry check, so no catalogue output can differ",
		"SRO_EXPORT_WORLD":              "the admission is pinned by the monster package's TestAppendExportWorldAdmitsOnlyTheIndex and the exportworld package's TestLoadAdmitsWhatTheManifestNames; over the shipped data no area is packed, so no monster output can differ",
		"SRO_BALLOON_BUFF_OFF":          "TestBalloonPricingFollowsBuffSwitch proves the catalogue reads the switch and commerce.TestOnlyCosmeticBalloonsStayOnSilk checks both prices. Retail data lacks the imported balloons.",
		"SRO_HONOR_EARN_GOODS":          "commerce.TestHonorEarnGoodsSwitch proves the switch and its needs, TestEarnedGoodsShelfBoundAndHeld the shelf over the retail data (it needs Activity Honor and the gold sink hour, which this flip does not set)",
		"SRO_COSMETIC_WARDROBE":         "commerce.TestMallWinterPricesWithAvatarBlues covers Winter Wraith offers in the later mall with the earned shop enabled",
		"SRO_TRANSPORT_SHOP_TIERS":      "commerce.TestMallTransportTiers covers every optional transport with the earned shop enabled and the gold hour set",
		"SRO_BETA_STYLE_SHOP":           "commerce.TestMallStyleCheckout and catalogue.TestMallStyleExport exercise the optional earned mall with loaded style items",
		"SRO_MALL_SILK_PETS":            "commerce.TestSilkPets lists the copies over the earned goods and catalogue.TestSilkPetExport their export; the flip alone has no earned goods to copy",
		"SRO_BETA_MERCHANT_SAFETY":      "TestMerchantSafety pins the price per offered stone and checks native fallback independently of extracted goods",
		"SRO_SHOP_GOLD_SINKS":           "the goods and their shelves are pinned by the commerce package's TestGoldSinkGoodsPriceInHours and the env read through the extra goods by its TestExtraGoodsCarryTheGoldSinks; the runes and instant potions are later Item Mall goods the shipped data lacks, so a shops build over it stops on the first",
		"SRO_WINTER_SUMMON_BALANCE":     "the winter summons' forms are pinned by the catalogue package's TestBalancedWinterSummonsLootAsTheyRoll and TestNativeWinterSummonsKeepAUniquesLoot; the shipped data has no winter monsters (the later client's import adds them), so no monster output can differ",
		"SRO_BAGHDAD_DUNGEON":           "the dungeon slice's admission is pinned by the monster package's TestArabiaDungeonFollowsItsOwnSwitch and TestBaghdadDungeonFlagWords; over the shipped data the arabia population is absent, so the catalogue build refuses before the slice can differ",
		"SRO_ROAD_TO_100":               "quest.TestRoadContracts verifies offers with the staged manager rows absent from the v1.150 catalogue",
		"SRO_HWAN_3_FAST_DROP":          "catalogue.TestQuestHwanSettingFlips uses Hwan objective fixtures whose rows the shipped v1.150 catalogue does not carry",
		"SRO_HWAN_NIYA_CAPTURE_RATES":   "catalogue.TestQuestHwanSettingFlips uses Hwan objective fixtures whose rows the shipped v1.150 catalogue does not carry",
		"SRO_HWAN_SUN_RELIC":            "catalogue.TestQuestHwanSettingFlips uses Hwan objective fixtures whose rows the shipped v1.150 catalogue does not carry",
	}
	flipped := map[string]bool{}
	for _, flip := range flips {
		flipped[flip.env] = true
		t.Run(flip.env, func(t *testing.T) {
			for env, value := range flip.also {
				t.Setenv(env, value)
			}
			if flip.refusal != "" {
				if _, err := fx.buildErr(t, flip.family); err != nil {
					t.Fatalf("base build refused: %v", err)
				}
				t.Setenv(flip.env, flip.value)
				_, err := fx.buildErr(t, flip.family)
				if err == nil || !strings.Contains(err.Error(), flip.refusal) {
					t.Fatalf("%s=%q: build error %v, want a refusal naming %q - the switch was not read", flip.env, flip.value, err, flip.refusal)
				}
				return
			}
			base := fx.build(t, flip.family)
			if base == nil {
				return // the family asserted the flip internally
			}
			t.Setenv(flip.env, flip.value)
			if got := fx.build(t, flip.family); bytes.Equal(base, got) {
				t.Fatalf("%s=%q left the %s output unchanged; the catalogue reader named in coverage.go does not read it", flip.env, flip.value, flip.family)
			}
		})
	}
	for env := range catalogueReaders {
		if !flipped[env] && flipUnitProven[env] == "" {
			t.Errorf("%s is modelled in coverage.go but has no flip here; add one or name its unit proof", env)
		}
	}
	for env := range flipUnitProven {
		if _, modelled := catalogueReaders[env]; !modelled {
			t.Errorf("%s has a unit proof but is not modelled in coverage.go", env)
		}
	}
}
