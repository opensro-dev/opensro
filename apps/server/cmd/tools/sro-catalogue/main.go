/*
===========================================================================

main.go - sro-catalogue: write the website's static game catalogue

Loads the server's own reference data (the verified game-data projection,
gamedata.Resolve, unless -textdata names a directory) and writes the
catalogue files and their JSON Schemas into -out. The Node build stage
(scripts/build/catalogue) owns where -out is and adds the client-side
parts; this tool never resolves a .generated path itself.

===========================================================================
*/
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"opensro.online/server/internal/catalogue"
	"opensro.online/server/internal/config/shardsettings"
	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/alchemy"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/gamedata"
)

/*
================
textdataDir
================
*/
func textdataDir(override string) (string, error) {
	if override != "" {
		return override, nil
	}
	paths, err := gamedata.Resolve()
	if err != nil {
		return "", fmt.Errorf("server game data: %w", err)
	}
	return paths.TextdataDir, nil
}

/*
================
writeJSON
================
*/
func writeJSON(path string, value any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return os.WriteFile(path, append(data, '\n'), 0o644)
}

/*
================
itemRefs

Every item reference the server loads, in the order the GM catalogue lists
them (BuildItems sorts by id).
================
*/
func itemRefs(source *enterworld.TextdataItems) []*enterworld.ItemRef {
	var refs []*enterworld.ItemRef
	for _, command := range source.ItemCommandReferences() {
		if ref, ok := source.ItemRefByCodename(command.Codename); ok {
			refs = append(refs, ref)
		}
	}
	return refs
}

/*
================
clientReference

An item reference exactly as the server sends it to the client
(commerce_references.go): the Node stage builds the client's own item from
it to run the client's tooltip. It is build input, never published.
================
*/
type clientReference struct {
	DescriptionSymbol string                  `json:"descriptionSymbol,omitempty"`
	ID                uint32                  `json:"refObjId"`
	Type              uint16                  `json:"typeFlags"`
	Name              string                  `json:"name"`
	Icon              string                  `json:"icon,omitempty"`
	NativeFields      enterworld.NativeFields `json:"nativeFields,omitempty"`
}

/*
================
clientReferences
================
*/
func clientReferences(refs []*enterworld.ItemRef, skills enterworld.SkillDataSource) []clientReference {
	out := make([]clientReference, 0, len(refs))
	for _, ref := range refs {
		out = append(out, clientReference{DescriptionSymbol: ref.DescriptionSymbol, ID: ref.RefObjID, Type: ref.TypeFlags(),
			Name: ref.Name, Icon: ref.Icon, NativeFields: enterworld.ItemUseNativeFields(ref, skills)})
	}
	return out
}

/*
================
englishText

The English column (8) of textdataname and textquest, by symbol: the same
text the server and client show.
================
*/
func englishText(dir string) func(string) string {
	names := map[string]string{}
	for _, file := range []string{"textdataname.txt", "textquest.txt"} {
		for _, cols := range enterworld.ReadTextdataFile(filepath.Join(dir, file)) {
			if len(cols) >= 9 && strings.TrimSpace(cols[0]) == "1" {
				names[strings.TrimSpace(cols[1])] = strings.TrimSpace(cols[8])
			}
		}
	}
	return func(symbol string) string { return names[symbol] }
}

/*
================
listedQuests

questdata's codenames in file order (service rows only).
================
*/
func listedQuests(dir string) []string {
	var out []string
	for _, cols := range enterworld.ReadTextdataFile(filepath.Join(dir, "questdata.txt")) {
		if len(cols) >= 3 && strings.TrimSpace(cols[0]) == "1" {
			out = append(out, strings.TrimSpace(cols[2]))
		}
	}
	return out
}

/*
================
skillRows

Every skill row the server loads, through the spawn projection's id list
(the loader's only full enumeration).
================
*/
func skillRows(source *enterworld.TextdataSkills) []enterworld.SkillRow {
	var rows []enterworld.SkillRow
	for _, spawn := range source.SpawnSkillRows() {
		if row, ok := source.SkillByID(spawn.ID); ok {
			rows = append(rows, row)
		}
	}
	return rows
}

/*
================
buildSkills

The published skill rows, judged by the server's own press router and its
execution plans. The guard over the standings (skills_test.go) runs this
same build, so a route that stops claiming a rank cannot pass unnoticed.
================
*/
func buildSkills(source *enterworld.TextdataSkills, rows []enterworld.SkillRow) []catalogue.Skill {
	return catalogue.BuildSkills(catalogue.SkillSource{Rows: rows,
		Handled: func(row enterworld.SkillRow) bool { return action.SkillPressHandled(source, row) },
		Plan:    func(id uint32) enterworld.SkillExecutionKind { return source.ExecutionPlan(id).Kind() }})
}

/*
================
shopsWithMallMoves

The shops the shard sells from: the same setting (SRO_SHOP_EXTRA_GOODS,
port-only) and the same loader the GameWorld uses, so the published shop
tabs list the extra goods the shard sells. Unset or "off" is the v1.150
stock.
================
*/
func shopsWithMallMoves(dir string, items enterworld.ItemRefSource, moved map[string]bool) (*commerce.Catalog, error) {
	extra, err := commerce.ExtraGoodsFromEnv()
	if err != nil {
		return nil, err
	}
	// The GameWorld appends the same X-Large potions (SRO_TOWN_XL_POTIONS).
	xl, err := commerce.TownXLPotionGoodsFromEnv()
	if err != nil {
		return nil, err
	}
	extra = append(extra, xl...)
	// The GameWorld appends the same Devil's Spirit token goods (SRO_NASRUN_UNIQUE_DROPS).
	extra = append(extra, commerce.NasrunGoodsFromEnv()...)
	// And the same earned goods (SRO_HONOR_EARN_GOODS).
	earnGoods, err := commerce.HonorEarnGoodsFromEnv()
	if err != nil {
		return nil, err
	}
	extra = append(extra, earnGoods...)
	// And the same Battle Arena coin store (SRO_BATTLE_ARENA).
	arenaGoods, err := commerce.ArenaStoreGoodsFromEnv()
	if err != nil {
		return nil, err
	}
	extra = append(extra, arenaGoods...)
	shops, err := action.LoadShopStock(dir, items, extra, companion.AttackPetExpansionEnabled())
	if err != nil {
		return nil, err
	}
	// The GameWorld withholds the same goods permanently (action.ConfigureCommerce).
	shops.WithholdGoods(action.SunShopExcluded)
	// And the honor shops' sealed weapons while the earned goods list
	// (SRO_HONOR_EARN_GOODS, wave 1, commerce/honorsox.go).
	honorSox, err := commerce.HonorSoxWithheldFromEnv()
	if err != nil {
		return nil, err
	}
	if honorSox {
		shops.WithholdGoods(commerce.HonorSoxGood)
	}
	// And hides Alexandria's degree-11 goods on the same switch
	// (SRO_ALEXANDRIA_HIDE_D11_GOODS, port-only, #2842).
	hideD11, err := commerce.AlexandriaHideD11GoodsFromEnv()
	if err != nil {
		return nil, err
	}
	if hideD11 {
		shops.WithholdAlexandriaD11()
	}
	// And prices trade goods the same way (SRO_TRADE_TIERS).
	if action.TradeTiersFromEnv() {
		shops.ScaleTradeGoodsPrices(enterworld.TradeGoodsPriceFactor)
	}
	// And takes off the Honor Shop the goods the mall sells for honor
	// and gold instead (SRO_HONOR_EARN_GOODS, #6254); a tab that leaves
	// empty is not published (npcTabs), as the shop window skips it.
	shops.WithholdEarnedGoods(moved)
	return shops, nil
}

/*
================
shardMall

The shard's mall as the GameWorld shapes it, and the codenames it sells
for Activity Honor and gold: the mall loaded with the operator's extra
goods (SRO_MALL_EXTRA_GOODS) and layout (SRO_MALL_CATEGORIES), shaped by
the GameWorld's own passes (action.ShapeMall). The scrolls the
GameWorld's wiring also lists (name change, reset, equipment switch,
Magic Cube) are left out: no Honor Shop good shares their codenames
(TestMallWiringScrollsAreNoHonorGoods), so they move nothing either list
shows, and the rules rows of their switches name their prices. Nil, and
no moves, while SRO_HONOR_EARN_GOODS is off.
================
*/
func shardMall(dir string, items enterworld.ItemRefSource) (*commerce.MallCatalog, map[string]bool, error) {
	rules, err := action.MallRulesFromEnv()
	if err != nil || len(rules.HonorPrices) == 0 {
		return nil, nil, err
	}
	extra, err := commerce.MallExtraGoodsFromEnv()
	if err != nil {
		return nil, nil, err
	}
	categories, err := commerce.MallCategoriesFromEnv()
	if err != nil {
		return nil, nil, err
	}
	mall, err := commerce.LoadMall(dir, extra, categories, items)
	if err != nil {
		return nil, nil, fmt.Errorf("mall: %w", err)
	}
	if err := mall.Hydrate(items); err != nil {
		return nil, nil, fmt.Errorf("mall: %w", err)
	}
	return mall, action.ShapeMall(mall, items, rules), nil
}

/*
================
shardItems

The item references as the GameWorld holds them: SRO_STACK_SIZES raises
the stack caps (port-only), SRO_TRADE_TIERS prices trade goods at
TradeGoodsPriceFactor times their v1.150 price, SRO_UNICORN_LIKE_RUDOLPH
gives the Unicorn summon the Rudolph's sale price and stack cap, and
SRO_CHRISTMAS_REWARD_STACKS raises Jewel Box stacks to 250 and winter gift stacks to 50.
================
*/
func shardItems(dir string) (*enterworld.TextdataItems, error) {
	items := enterworld.NewTextdataItems(dir)
	sizes, err := enterworld.StackSizesFromEnv()
	if err != nil {
		return nil, err
	}
	if _, err := items.ApplyStackSizes(sizes); err != nil {
		return nil, err
	}
	if action.TradeTiersFromEnv() {
		if _, err := items.ApplyTradeGoodsPriceFactor(enterworld.TradeGoodsPriceFactor); err != nil {
			return nil, err
		}
	}
	if enterworld.UnicornLikeRudolphFromEnv() {
		if _, err := items.ApplyUnicornLikeRudolph(); err != nil {
			return nil, err
		}
	}
	if enterworld.ChristmasRewardStacksFromEnv() {
		if _, err := items.ApplyRewardStacks(progression.ChristmasRewardCodenames()); err != nil {
			return nil, err
		}
	}
	if err := commerce.ApplyStyleStacks(items); err != nil {
		return nil, err
	}
	return items, nil
}

/*
================
resolveShardSettings

The catalogue describes the shard a default deploy runs: every setting it
reads that the operator left unset takes its deployment default from the
shard settings table (the one sro-nomad deploys from), before any reader
looks. An explicit value, "off" included, still wins.
================
*/
func resolveShardSettings() error {
	filled, err := shardsettings.ApplyCatalogueDefaults(os.Getenv, os.Setenv)
	if err != nil {
		return fmt.Errorf("shard settings: %w", err)
	}
	if len(filled) > 0 {
		fmt.Fprintf(os.Stderr, "shard settings at their deployment defaults: %s\n", strings.Join(filled, ", "))
	}
	return nil
}

// envMallOverridesHere is where this machine keeps its copy of the shard's
// mall file, when that is not the server's own path (SRO_MALL_OVERRIDES).
const envMallOverridesHere = "SRO_CATALOGUE_MALL_OVERRIDES"

/*
================
resolveMallOverrides

SRO_MALL_OVERRIDES is a path on the server. A catalogue built elsewhere
reads the copy envMallOverridesHere names. Without a readable file the build
stops: it would publish prices the shard does not have.
================
*/
func resolveMallOverrides() error {
	if strings.TrimSpace(os.Getenv(commerce.EnvMallOverrides)) == "" {
		return nil
	}
	if here := strings.TrimSpace(os.Getenv(envMallOverridesHere)); here != "" {
		if err := os.Setenv(commerce.EnvMallOverrides, here); err != nil {
			return err
		}
	}
	if _, err := commerce.MallOverridesFromEnv(); err != nil {
		return fmt.Errorf("%w (set %s to this machine's copy of the shard's file)", err, envMallOverridesHere)
	}
	return nil
}

/*
================
shardPopulation

The monster template the shard spawns from, for the catalogue: the
retail population plus every switch-gated family the server's bootstrap
appends (enterworld/devdeps.go), with the switches resolved to their
deployment defaults (resolveShardSettings). The shipped Qin-Shi tomb
(SRO_QINSHI_TOMB, default on) was missing here, so its 79 species and
their uniques had no catalogue page (#2025).
================
*/
func shardPopulation(dir string, cap110 bool) (monster.Template, error) {
	template, err := monster.AppendCap110(monster.LoadTemplate(dir), dir, cap110)
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue population: %w", err)
	}
	template, err = template.WithAlexandriaExtraNests(monster.AlexandriaExtraNestsEnabled(), cap110)
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue alexandria extra nests: %w", err)
	}
	template, err = monster.AppendPharaohTomb(template, dir, monster.PharaohTombEnabled())
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue tomb population: %w", err)
	}
	template, err = monster.AppendTemple(template, dir, monster.TempleEnabled())
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue temple population: %w", err)
	}
	template, err = monster.AppendQinshi(template, dir, monster.QinshiEnabled())
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue qinshi population: %w", err)
	}
	template, err = monster.AppendSkytemple(template, dir, monster.SkytempleEnabled())
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue skytemple population: %w", err)
	}
	template, err = monster.AppendRoc(template, dir, monster.RocEnabled())
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue roc population: %w", err)
	}
	template, err = monster.AppendArabia(template, dir, monster.ArabiaEnabled(), monster.BaghdadDungeonEnabled())
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue arabia population: %w", err)
	}
	if monster.QinShiTombFromEnv() {
		template, err = template.WithQinShiTomb(dir)
		if err != nil {
			return monster.Template{}, fmt.Errorf("catalogue qinshi tomb population: %w", err)
		}
		template, err = template.WithJanganCaveExtraNests(monster.JanganCaveExtraNestsEnabled())
		if err != nil {
			return monster.Template{}, fmt.Errorf("catalogue jangan cave extra nests: %w", err)
		}
	}
	template, err = monster.AppendJupiter(template, dir, monster.JupiterEnabled())
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue jupiter field population: %w", err)
	}
	template, err = monster.AppendJupiterTemple(template, dir, monster.JupiterTempleEnabled())
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue jupiter temple population: %w", err)
	}
	// Muhan appends no nests (its worlds run waves, not nests); the
	// read exists so the catalogue refuses a Muhan build whose wave
	// file is missing, and the kinds ride in via their shard.
	if _, err := monster.LoadMuhanWaves(dir, monster.MuhanEnabled()); err != nil {
		return monster.Template{}, fmt.Errorf("catalogue muhan waves: %w", err)
	}
	template, err = monster.AppendHunting2(template, dir, monster.Hunting2Enabled())
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue hunting2 population: %w", err)
	}
	template, err = monster.AppendExportWorld(template, dir, monster.ExportWorldEnabled())
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue export world population: %w", err)
	}
	template, err = monster.AppendPharaohTemple(template, dir, monster.PharaohTempleEnabled())
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue pharaoh temple population: %w", err)
	}
	template, err = monster.AppendStrIntUniques(template, monster.StrIntUniquesEnabled())
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue str/int unique variants: %w", err)
	}
	// Port-only, not native: the clamped levels, hit points and the drops
	// they key, over the shard's level cap, last as in the bootstrap. The
	// catalogue publishes no attack, so it fits no attack curve (nil source).
	on, err := monster.MobLevelClampFromEnv()
	if err != nil || !on {
		return template, err
	}
	levelCap, err := progression.LevelCapFromEnv()
	if err != nil {
		return monster.Template{}, err
	}
	template, _, err = template.WithLevelClamp(uint8(levelCap), nil)
	if err != nil {
		return monster.Template{}, fmt.Errorf("catalogue level clamp: %w", err)
	}
	return template, nil
}

/*
================
run
================
*/
func run(out, release, textdata string) error {
	if err := resolveShardSettings(); err != nil {
		return err
	}
	if err := resolveMallOverrides(); err != nil {
		return err
	}
	if _, err := progression.BetaGrowthFromEnv().QuestRatesFromEnv(); err != nil {
		return fmt.Errorf("%s: %w", progression.EnvBetaQuestBands, err)
	}
	dir, err := textdataDir(textdata)
	if err != nil {
		return err
	}
	stamp, err := generatedAt(os.Getenv, time.Now)
	if err != nil {
		return err
	}
	header := catalogue.Header{SchemaVersion: catalogue.SchemaVersion, Release: release, GeneratedAt: stamp}
	cap110 := monster.Cap110Enabled()
	if err := loot.InitCap110(dir, cap110); err != nil {
		return fmt.Errorf("catalogue loot: %w", err)
	}
	loot.InitHighLevelSeals(loot.HighLevelSealsEnabled())
	if err := loot.InitRoc(dir, monster.RocEnabled()); err != nil {
		return fmt.Errorf("catalogue loot: %w", err)
	}
	if err := loot.InitGod(dir, monster.TempleEnabled()); err != nil {
		return fmt.Errorf("catalogue loot: %w", err)
	}
	if err := loot.InitTempleEntry(dir, monster.ForgottenWorldEntryEnabled()); err != nil {
		return fmt.Errorf("catalogue loot: %w", err)
	}
	itemSource, err := shardItems(dir)
	if err != nil {
		return err
	}
	refs := itemRefs(itemSource)
	if len(refs) == 0 {
		return fmt.Errorf("no item references loaded from %s", dir)
	}
	// The pet gear export (catalogue petgear.go) publishes at the
	// petGearDropFactor the shard runs by default: store.DefaultPetGearDropFactor.
	// An operator can retune the setting while the shard is stopped; the
	// live rule follows the database, the export the shipped default.
	items := catalogue.BuildItems(catalogue.ItemSource{Refs: refs, Usable: action.ItemUseSupported,
		PetGearFactor: store.DefaultPetGearDropFactor})
	itemID := func(codename string) uint32 {
		if ref, ok := itemSource.ItemRefByCodename(codename); ok {
			return ref.RefObjID
		}
		return 0
	}
	itemByID := func(id uint32) *enterworld.ItemRef {
		if ref, ok := itemSource.ItemRefByID(id); ok {
			return ref
		}
		return nil
	}
	// SRO_SUN_EVENT_ONLY (port-only, not native): a Sun pick drops nothing
	// on the shard, so its chances leave the published drop lists; every
	// other item keeps its own chance (action/sunevent.go).
	sun := progression.SunEventOnlyFromEnv()
	// SRO_HALLOWEEN_EVENT (port-only, not native): the timed event's
	// window, box drop and exchange ride the catalogue (#2540). The box
	// keeps its drop-list place in every export, before the window too:
	// readers show it only inside the window events.json publishes, so
	// one export stays correct for the event's whole life.
	dropItemID := func(codename string) uint32 {
		if ref, ok := itemSource.ItemRefByCodename(codename); ok && action.SunExcludes(sun, ref) {
			return 0
		}
		return itemID(codename)
	}
	quests, err := shardQuests(dir, itemSource, itemID)
	if err != nil {
		return err
	}
	skillData := enterworld.NewTextdataSkills(dir)
	template, err := shardPopulation(dir, cap110)
	if err != nil {
		return err
	}
	// The tables every unique really rolls (SRO_UNIQUE_MAX_LEVEL_LOOT) and
	// the accessories its prepass refuses, so the published prepass odds
	// and unique tables are the GameWorld's own.
	uniqueLevel, _, err := action.UniqueTableLevelFromEnv()
	if err != nil {
		return err
	}
	prepassRefuses := func(codename string) bool {
		ref, ok := itemSource.ItemRefByCodename(codename)
		return ok && ref != nil && action.UniquePrepassRefuses(ref)
	}
	monsters, err := catalogue.BuildMonsters(withShardMonsterRules(catalogue.MonsterSource{Template: template, ItemID: dropItemID,
		Skills: skillData, UniqueTableLevel: uniqueLevel, PrepassRefuses: prepassRefuses}))
	if err != nil {
		return fmt.Errorf("monsters: %w", err)
	}
	if err := verifyRoadCatalogue(quests, monsters); err != nil {
		return err
	}
	mall, mallMoves, err := shardMall(dir, itemSource)
	if err != nil {
		return fmt.Errorf("mall: %w", err)
	}
	shops, err := shopsWithMallMoves(dir, itemSource, mallMoves)
	if err != nil {
		return fmt.Errorf("shops: %w", err)
	}
	for i := range items {
		if price, ok := shops.StoneResale(items[i].Codename); ok {
			items[i].Sell = int64(price)
		}
	}
	var mallOffers []commerce.MallPackage
	if mall != nil {
		mallOffers = mall.Offers
	}
	alchemyCatalog, err := alchemy.LoadCatalog(dir, itemSource)
	if err != nil {
		return fmt.Errorf("alchemy: %w", err)
	}
	// The export describes the shard it is built for, so it reads the same
	// port-only setting the GameWorld does.
	if alchemyCatalog.Rates, err = alchemy.ReinforceRatesFromEnv(); err != nil {
		return err
	}
	if alchemyCatalog.MaxPlus, err = alchemy.ReinforceMaxPlusFromEnv(); err != nil {
		return err
	}
	npcs := catalogue.BuildNpcs(catalogue.NpcSource{Roster: simulation.LoadNpcWorldRoster(dir), Shops: shops})
	placedNpcs := map[uint32]bool{}
	for _, npc := range npcs {
		placedNpcs[npc.ID] = true
	}
	text := englishText(dir)
	betaMastery, err := progression.BetaMasteryFromEnv()
	if err != nil {
		return err
	}
	if _, err := progression.BetaDropMixFromEnv(); err != nil {
		return err
	}
	skillList := skillRows(skillData)
	skills := buildSkills(skillData, skillList)
	if err := writeJSON(filepath.Join(out, "_build", "item-references.json"),
		clientReferences(refs, skillData)); err != nil {
		return err
	}
	// Every magicoption.txt definition, as the enter-world magicOptionSnapshot
	// ships it: the website's tooltip bundle resolves a worn item's options
	// through the same rows the game client does.
	magicOptions := enterworld.NewTextdataMagicOptions(dir)
	if err := magicOptions.Load(); err != nil {
		return fmt.Errorf("magic options: %w", err)
	}
	if err := writeJSON(filepath.Join(out, "_build", "magic-options.json"),
		magicOptions.AllMagicOptions()); err != nil {
		return err
	}
	tradeQuotes := catalogue.BuildTrade(shops.TradeQuotations, itemByID, func(id uint32) bool { return placedNpcs[id] })
	// SRO_TRADE_TIERS (port-only, not native): the shard's route profit.
	if action.TradeTiersFromEnv() {
		route, codenames := action.TradeRouteProfit(shops), map[uint32]string{}
		for _, npc := range npcs {
			codenames[npc.ID] = npc.Codename
		}
		catalogue.ApplyTradeRoutes(tradeQuotes, func(npcID, itemID uint32) int64 { return route(codenames[npcID], itemID) }, action.RaiseRouteProfit)
	}
	levelCap, err := progression.LevelCapFromEnv()
	if err != nil {
		return err
	}
	dropTables := catalogue.BuildDropTables(monsters, dropItemID, header)
	dropTables.MagicPopPool, err = catalogue.BuildMagicPop(dir, itemSource, levelCap)
	if err != nil {
		return fmt.Errorf("catalogue Magic Pop: %w", err)
	}
	dropTables.PetGear = catalogue.BuildPetGearRule(store.DefaultPetGearDropFactor, itemID)
	files := map[string]any{
		"items.json": catalogue.ItemsFile{Header: header, Items: items, RareShine: catalogue.RareShine(),
			MallWithheld: catalogue.BuildMallWithheld(itemID, mallMoves), MallHonor: catalogue.BuildMallHonor(mallOffers)},
		"quests.json":   catalogue.QuestsFile{Header: header, Quests: quests},
		"monsters.json": catalogue.MonstersFile{Header: header, Monsters: monsters},
		"skills.json":   catalogue.SkillsFile{Header: header, Masteries: []catalogue.SkillMastery{}, Skills: skills},
		"regions.json":  catalogue.RegionsFile{Header: header, Regions: catalogue.PortRegions(monster.PharaohTempleEnabled())},
		"npcs.json":     catalogue.NpcsFile{Header: header, Npcs: npcs},
		"alchemy.json": catalogue.BuildAlchemy(header, catalogue.AlchemySource{Catalog: alchemyCatalog, ItemID: itemID,
			Skills: skillList, SkillName: func(row enterworld.SkillRow) string {
				if name := text(row.NameSymbol); name != "" {
					return name
				}
				return row.Codename
			}}),
		"search.json":     catalogue.SearchFile{Header: header, Entries: []catalogue.SearchEntry{}},
		"atlas.json":      catalogue.NewAtlas(header),
		"notes.json":      catalogue.NotesFile{Header: header, Entries: []catalogue.NoteEntry{}},
		"levels.json":     catalogue.BuildLevels(header, enterworld.NewTextdataLevels(dir), betaMastery, levelCap),
		"trade.json":      catalogue.TradeFile{Header: header, ThiefRate: catalogue.ThiefRate(), Quotes: tradeQuotes},
		"droptables.json": dropTables,
		"events.json":     catalogue.BuildEvents(header, itemID),
		"summary.json": catalogue.Summarize(header, catalogue.SummaryInput{Items: catalogue.ItemStandings(items),
			Skills: catalogue.SkillStandings(skills), Quests: catalogue.QuestStandings(quests), Monsters: catalogue.MonsterStandings(monsters)}),
	}
	schemas := map[string]any{
		"items.schema.json":      catalogue.Schema("items.json", catalogue.ItemsFile{}),
		"summary.schema.json":    catalogue.Schema("summary.json", catalogue.SummaryFile{}),
		"quests.schema.json":     catalogue.Schema("quests.json", catalogue.QuestsFile{}),
		"monsters.schema.json":   catalogue.Schema("monsters.json", catalogue.MonstersFile{}),
		"droptables.schema.json": catalogue.Schema("droptables.json", catalogue.DropTablesFile{}),
		"events.schema.json":     catalogue.Schema("events.json", catalogue.EventsFile{}),
		"skills.schema.json":     catalogue.Schema("skills.json", catalogue.SkillsFile{}),
		"regions.schema.json":    catalogue.Schema("regions.json", catalogue.RegionsFile{}),
		"npcs.schema.json":       catalogue.Schema("npcs.json", catalogue.NpcsFile{}),
		"trade.schema.json":      catalogue.Schema("trade.json", catalogue.TradeFile{}),
		"alchemy.schema.json":    catalogue.Schema("alchemy.json", catalogue.AlchemyFile{}),
		"search.schema.json":     catalogue.Schema("search.json", catalogue.SearchFile{}),
		"atlas.schema.json":      catalogue.Schema("atlas.json", catalogue.AtlasFile{}),
		"notes.schema.json":      catalogue.Schema("notes.json", catalogue.NotesFile{}),
		"levels.schema.json":     catalogue.Schema("levels.json", catalogue.LevelsFile{}),
	}
	for name, value := range files {
		if err := writeJSON(filepath.Join(out, name), value); err != nil {
			return err
		}
	}
	for name, value := range schemas {
		if err := writeJSON(filepath.Join(out, "schema", name), value); err != nil {
			return err
		}
	}
	return nil
}

/*
================
main
================
*/
func main() {
	out := flag.String("out", "", "Directory to write the catalogue into (required)")
	release := flag.String("release", "dev", "Release id the catalogue describes")
	textdata := flag.String("textdata", "", "Server textdata directory (default: the verified game-data projection)")
	flag.Parse()
	if *out == "" {
		fmt.Fprintln(os.Stderr, "sro-catalogue: -out is required")
		os.Exit(2)
	}
	if err := run(*out, *release, *textdata); err != nil {
		fmt.Fprintln(os.Stderr, "sro-catalogue:", err)
		os.Exit(1)
	}
}

/*
================
withShardMonsterRules

The monster build's rules the shard settings decide: the kill extras,
the event monsters and the talisman factor. The coverage flips build
through it too, so a setting read here moves their output.
================
*/
func withShardMonsterRules(source catalogue.MonsterSource) catalogue.MonsterSource {
	source.KillExtras = catalogue.KillExtraRulesFromEnv()
	source.Events = catalogue.EventMonsterRulesFromEnv()
	source.TalismanFactor = catalogue.TalismanFactorFromEnv()
	return source
}
