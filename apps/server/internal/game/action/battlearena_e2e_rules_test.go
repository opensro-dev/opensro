/*
===========================================================================

battlearena_e2e_rules_test.go - the Battle Arena Flag rule, draws, the coin store and the level bands driven whole

Port-only, not native to v1.150 (#3910); the rig and the composed
loop's description are in battlearena_e2e_test.go.

===========================================================================
*/
package action

import (
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// The v1.696 store: thirty goods per race's tab (refshopgoods_150),
// three of them the degree-9 Seal of Sun ring, earring and necklace.
const (
	arenaE2EStoreGoodsPerTab    = 30
	arenaE2EStoreSunGoodsPerTab = 3
)

/*
================
TestBattleArenaE2EFlagMatchFromTheWindow

Eight level-90 fighters apply for the Flag rule in the random window:
the close fields them onto INS_ARENA_FLAG_8; red takes the centre flag
in five seconds, still casts while carrying, and places it (+1000); a
dying carrier drops a flag and the killer's side scores a kill; the
ground flag is refused from the safe zone; the clock pays red's win.
================
*/
func TestBattleArenaE2EFlagMatchFromTheWindow(t *testing.T) {
	fighters := arenaE2EFighters(8, 90, 1, "Flag")
	e := newArenaE2E(t, fighters...)
	for _, c := range fighters {
		e.applyAccepted(t, c, battlearena.ModeRandom, battlearena.RuleFlag)
	}
	e.closeWindow(arenaE2ESlots[0])
	matches := e.matches()
	if len(matches) != 1 || matches[0].world.CodeName != "INS_ARENA_FLAG_8" || matches[0].flag == nil {
		t.Fatalf("matches %d, want one Flag match on INS_ARENA_FLAG_8", len(matches))
	}
	match := matches[0]
	sides := arenaE2ESides(match, fighters)
	red, blue := sides[0][0], sides[1][0]
	white := arenaPoleIndex(t, match, battlearena.PoleOwnerNeutral)
	redPole := arenaPoleIndex(t, match, battlearena.PoleOwnerRed)
	e.tick(battlearena.StartCountdownMs)

	arenaStandAt(e.rt, red, arenaPoleSpawn(match, white))
	e.tick(1)
	if outcome, handled := e.rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, e.rt, match, white)); !handled || outcome.Refusal != "" {
		t.Fatalf("the take was refused: %q", outcome.Refusal)
	}
	e.tick(battlearena.FlagActionMs)
	if !match.flag.Carrying(red.ID) {
		t.Fatal("five seconds made no carrier")
	}
	if code := e.rt.contextSkillAdmission(testDivision, red, enterworld.SkillRow{}, e.clock.NowMs(), nil, nil, 0, admitContext{}); code != 0 {
		t.Fatalf("the carrier's skill was refused (%#x)", code)
	}
	arenaStandAt(e.rt, red, arenaPoleSpawn(match, redPole))
	e.tick(1)
	if outcome, _ := e.rt.battleArenaFlagSelect(testDivision, red, arenaFlagGID(t, e.rt, match, redPole)); outcome.Refusal != "" {
		t.Fatalf("the placement was refused: %q", outcome.Refusal)
	}
	e.tick(battlearena.FlagActionMs)
	if totals := match.flag.Totals(); totals[0] != battlearena.FlagPoints {
		t.Fatalf("red's running total after the placement = %d, want %d", totals[0], battlearena.FlagPoints)
	}

	// Blue takes red's flag back out of its pole and dies carrying it.
	arenaStandAt(e.rt, blue, arenaPoleSpawn(match, redPole))
	e.tick(1)
	e.rt.battleArenaFlagSelect(testDivision, blue, arenaFlagGID(t, e.rt, match, redPole))
	e.tick(battlearena.FlagActionMs)
	if !match.flag.Carrying(blue.ID) {
		t.Fatal("blue made no carry from red's pole")
	}
	e.rt.battleArenaRecordDeath(testDivision, blue, red)
	if match.flag.Carrying(blue.ID) || len(match.flag.Grounds) == 0 || match.flag.Kills != [2]int{1, 0} {
		t.Fatalf("the dying carrier kept the flag or the kill was not red's (kills %v)", match.flag.Kills)
	}
	arenaStandAt(e.rt, sides[1][1], battleArenaGateSpawn(match.world, 1))
	e.tick(1)
	if outcome, _ := e.rt.battleArenaFlagSelect(testDivision, sides[1][1], arenaFlagGID(t, e.rt, match, battleArenaFlagGroundSlot)); outcome.Refusal == "" {
		t.Fatal("the ground flag was taken from the safe zone")
	}
	e.tick(battlearena.PlayMs)
	if match.outcome != battlearena.OutcomeSideA {
		t.Fatalf("outcome %d score %v, want red", match.outcome, match.score)
	}
	if got := e.result(t, red.Name); got.outcome != battlearena.WireWin || got.coins != 5 {
		t.Fatalf("red's result %+v, want a win with 5 coins", got)
	}
	if got := e.result(t, blue.Name); got.outcome != battlearena.WireLose || got.coins != 1 {
		t.Fatalf("blue's result %+v, want a loss with 1 coin", got)
	}
}

/*
================
TestBattleArenaE2EDrawAndAFullBag

A Score match with no points is a draw: outcome 3, one coin each, the
draw factor's skill EXP. A fighter whose bag is full loses the coins
({0xFF, 0xF2}) and is still paid the skill EXP.
================
*/
func TestBattleArenaE2EDrawAndAFullBag(t *testing.T) {
	fighters := arenaE2EFighters(8, 90, 1, "Draw")
	full := fighters[0]
	e := newArenaE2E(t, fighters...)
	for _, c := range fighters {
		e.applyAccepted(t, c, battlearena.ModeRandom, battlearena.RuleScore)
	}
	e.closeWindow(arenaE2ESlots[0])
	match := e.matches()[0]
	filler, ok := e.rt.deps.ItemReferences().ItemRefByCodename("ITEM_ETC_HP_POTION_01")
	if !ok {
		t.Fatal("the tree has no HP potion to fill a bag with")
	}
	size := int64(domain.DefaultInventorySize)
	if full.InventorySize != 0 {
		size = int64(full.InventorySize)
	}
	for slot := int64(arenaE2EFirstBagSlot); slot < size; slot++ {
		full.MissionInventory = append(full.MissionInventory, enterworld.InventoryRow{Slot: slot, RefObjID: filler.RefObjID,
			Codename: filler.Codename, StackCount: 1})
	}
	before := skillHolding(full)
	e.tick(battlearena.StartCountdownMs)
	e.tick(battlearena.PlayMs)
	want := arenaE2EExpectedSkill(t, e.rt, match.world, battlearena.ResultDraw, 90)
	for _, c := range fighters {
		got := e.result(t, c.Name)
		if got.outcome != battlearena.WireDraw || got.coins != 1 || int64(got.skillExp) != want {
			t.Fatalf("%s's draw result %+v, want outcome %d, 1 coin, %d skill EXP", c.Name, got, battlearena.WireDraw, want)
		}
	}
	if !e.pushes.has(full.Name, 0xFF, 0xF2) {
		t.Fatal("the full bag did not hear the lost reward {0xFF, 0xF2}")
	}
	if arenaE2ECoins(t, full) != 0 || skillHolding(full)-before != want {
		t.Fatalf("the full bag holds %d coins and gained %d skill EXP, want 0 and %d", arenaE2ECoins(t, full),
			skillHolding(full)-before, want)
	}
}

/*
================
TestBattleArenaE2EExchangerSellsForCoins

The shipped catalogue with the arena store stocked through
ConfigureCommerce as composition stocks it (whose Sun rule leaves this
store alone), here with the later client's stock (the shipped listing
is empty, commerce.ArenaStoreLaterGoods): each tab lists its thirty goods, its degree-9 Seal of Sun
goods included; a winner short of a package's coins is refused 0x4D and
nothing moves; with enough coins the exchanger sells it, taking the
gold and the coins together.
================
*/
func TestBattleArenaE2EExchangerSellsForCoins(t *testing.T) {
	buyer := arenaE2EFighters(1, 90, 1, "Buyer")[0]
	e := newArenaE2E(t, buyer)
	if err := e.rt.ConfigureCommerce(gamedatatest.TextdataDir(t), commerce.ArenaStoreLaterGoods()); err != nil {
		t.Fatalf("the catalogue refused the arena store: %v", err)
	}
	for _, tab := range battlearena.StoreTabs {
		offers := e.rt.Commerce.TabOffers(tab.Name)
		if len(offers) != arenaE2EStoreGoodsPerTab {
			t.Fatalf("store tab %s stocks %d goods, want the later client's %d", tab.Name, len(offers),
				arenaE2EStoreGoodsPerTab)
		}
		sun := 0
		for slot, offer := range offers {
			if int(offer.Slot) != slot {
				t.Fatalf("store tab %s: offer %d stands at slot %d", tab.Name, slot, offer.Slot)
			}
			if offer.Ref != nil && strings.Contains(offer.Ref.Codename, "_09_C_RARE") {
				sun++
			}
		}
		if sun != arenaE2EStoreSunGoodsPerTab {
			t.Fatalf("store tab %s lists %d degree-9 Sun goods, want %d", tab.Name, sun, arenaE2EStoreSunGoodsPerTab)
		}
	}
	exchanger, ok := arenaE2ERosterNpc(e.rt, battlearena.ExchangerCodename)
	if !ok {
		t.Skip("the game data carries no NPC_BATTLE_ARENA_EXCHANGER row; rebuild the variant with SRO_BATTLE_ARENA on")
	}
	styriaStandAt(e.rt, buyer, exchanger.Spawn)
	if outcome := e.rt.HandleObjectSelect(testDivision, buyer, selectBody(exchanger.ObjectID)); outcome.Refusal != "" {
		t.Fatalf("the exchanger could not be selected: %q", outcome.Refusal)
	}
	if _, refusal := e.rt.HandleNpcAction(testDivision, buyer, npcActionBody(exchanger.ObjectID, simulation.NpcTalkFlagShop)); refusal != "" {
		t.Fatalf("the exchanger's shop did not open: %q", refusal)
	}
	offer := e.rt.Commerce.TabOffers(battlearena.StoreTabs[0].Name)[0]
	gold := int64(offer.Price) * 2
	buyer.Gold = &gold
	buy := wire.ItemMoveRequest{MovementType: wire.MoveTypeShopBuy, NpcGID: exchanger.ObjectID, ShopTab: 0,
		ShopSlot: offer.Slot, Quantity: 1}
	coins := int64(offer.ArenaCoinPrice)
	if err := e.rt.OperatorGrantItems(testDivision, buyer.Name, []inventory.ItemAmount{
		{Codename: battlearena.CoinCodename, Count: uint32(coins - 1)}}); err != nil {
		t.Fatal(err)
	}
	res := trade(t, e.rt, buyer, buy)
	if len(res.Frames) != 1 || len(res.Frames[0].Payload) != 2 || res.Frames[0].Payload[1] != wire.ErrCodeNotEnoughArenaCoin {
		t.Fatalf("one coin short: %+v, want the 0x4D refusal", res.Frames)
	}
	if goldOf(buyer) != uint64(gold) || arenaE2ECoins(t, buyer) != coins-1 {
		t.Fatalf("a refused buy moved state: gold %d coins %d", goldOf(buyer), arenaE2ECoins(t, buyer))
	}
	if err := e.rt.OperatorGrantItems(testDivision, buyer.Name, []inventory.ItemAmount{
		{Codename: battlearena.CoinCodename, Count: 1}}); err != nil {
		t.Fatal(err)
	}
	trade(t, e.rt, buyer, buy)
	if goldOf(buyer) != uint64(gold)-uint64(offer.Price) || arenaE2ECoins(t, buyer) != 0 {
		t.Fatalf("the buy charged gold %d -> %d and left %d coins, want both prices taken", gold, goldOf(buyer),
			arenaE2ECoins(t, buyer))
	}
	held := false
	for _, row := range buyer.MissionInventory {
		if row.RefObjID == offer.Ref.RefObjID {
			held = true
		}
	}
	if !held {
		t.Fatalf("the bought %s is not in the bag", offer.Ref.Codename)
	}
}

/*
================
TestBattleArenaE2ECoinsOutgrowAStack

One coin stack holds 200 (the v1.696 row's MaxStack), but nothing caps
the coins a character owns. A draw's coin past a full stack opens a
new stack; a grant of 400 more fills stacks of at most 200 each (601
owned); a package dearer than one stack (335 coins) is paid across the
stacks.
================
*/
func TestBattleArenaE2ECoinsOutgrowAStack(t *testing.T) {
	fighters := arenaE2EFighters(8, 90, 1, "Hoard")
	hoarder := fighters[0]
	e := newArenaE2E(t, fighters...)
	coin, ok := e.rt.deps.ItemReferences().ItemRefByCodename(battlearena.CoinCodename)
	if !ok {
		t.Fatal("no arena coin reference")
	}
	if limit, _ := coin.NativeFields.Lookup("maxStack"); limit != arenaCoinMaxStack {
		t.Fatalf("the coin stacks to %v, want %d", limit, arenaCoinMaxStack)
	}
	hoarder.MissionInventory = append(hoarder.MissionInventory, enterworld.InventoryRow{Slot: arenaE2EFirstBagSlot,
		RefObjID: coin.RefObjID, Codename: coin.Codename, TypeFlags: coin.TypeFlags(), StackCount: arenaCoinMaxStack})
	for _, c := range fighters {
		e.applyAccepted(t, c, battlearena.ModeRandom, battlearena.RuleScore)
	}
	e.closeWindow(arenaE2ESlots[0])
	e.tick(battlearena.StartCountdownMs)
	e.tick(battlearena.PlayMs)
	if got := e.result(t, hoarder.Name); got.outcome != battlearena.WireDraw || got.coins != 1 {
		t.Fatalf("the hoarder's result %+v, want a one-coin draw", got)
	}
	if stacks := arenaE2ECoinStacks(t, hoarder); len(stacks) != 2 || stacks[0] != arenaCoinMaxStack || stacks[1] != 1 {
		t.Fatalf("a draw past a full stack left stacks %v, want [200 1]", stacks)
	}
	if err := e.rt.OperatorGrantItems(testDivision, hoarder.Name, []inventory.ItemAmount{
		{Codename: battlearena.CoinCodename, Count: 2 * arenaCoinMaxStack}}); err != nil {
		t.Fatal(err)
	}
	if owned := arenaE2ECoins(t, hoarder); owned != 3*arenaCoinMaxStack+1 {
		t.Fatalf("the hoarder owns %d coins, want %d", owned, 3*arenaCoinMaxStack+1)
	}
	for _, stack := range arenaE2ECoinStacks(t, hoarder) {
		if stack > arenaCoinMaxStack {
			t.Fatalf("a coin stack holds %d, past the %d limit", stack, arenaCoinMaxStack)
		}
	}
	if err := e.rt.ConfigureCommerce(gamedatatest.TextdataDir(t), commerce.ArenaStoreLaterGoods()); err != nil {
		t.Fatalf("the catalogue refused the arena store: %v", err)
	}
	exchanger, ok := arenaE2ERosterNpc(e.rt, battlearena.ExchangerCodename)
	if !ok {
		t.Skip("the game data carries no NPC_BATTLE_ARENA_EXCHANGER row; rebuild the variant with SRO_BATTLE_ARENA on")
	}
	var offer commerce.Offer
	for _, candidate := range e.rt.Commerce.TabOffers(battlearena.StoreTabs[0].Name) {
		if candidate.ArenaCoinPrice > arenaCoinMaxStack && candidate.ArenaCoinPrice < 2*arenaCoinMaxStack {
			offer = candidate
			break
		}
	}
	if offer.ArenaCoinPrice == 0 {
		t.Fatal("the store lists no good dearer than one coin stack")
	}
	gold := int64(offer.Price)
	hoarder.Gold = &gold
	// The verdict precedes evacuation. The field exchanger only stands
	// in the field world, even when the viewer shares its coordinates.
	e.closeMatches()
	e.rt.tickInstanceWorlds(e.clock.NowMs())
	styriaStandAt(e.rt, hoarder, exchanger.Spawn)
	if outcome := e.rt.HandleObjectSelect(testDivision, hoarder, selectBody(exchanger.ObjectID)); outcome.Refusal != "" {
		t.Fatalf("the exchanger could not be selected: %q", outcome.Refusal)
	}
	if _, refusal := e.rt.HandleNpcAction(testDivision, hoarder, npcActionBody(exchanger.ObjectID, simulation.NpcTalkFlagShop)); refusal != "" {
		t.Fatalf("the exchanger's shop did not open: %q", refusal)
	}
	before := arenaE2ECoins(t, hoarder)
	trade(t, e.rt, hoarder, wire.ItemMoveRequest{MovementType: wire.MoveTypeShopBuy, NpcGID: exchanger.ObjectID,
		ShopTab: 0, ShopSlot: offer.Slot, Quantity: 1})
	if goldOf(hoarder) != 0 || arenaE2ECoins(t, hoarder) != before-int64(offer.ArenaCoinPrice) {
		t.Fatalf("the %d-coin buy left gold %d and %d coins, want 0 and %d", offer.ArenaCoinPrice, goldOf(hoarder),
			arenaE2ECoins(t, hoarder), before-int64(offer.ArenaCoinPrice))
	}
}

/*
================
TestBattleArenaE2ELevelBandsAndTheGrowthScale

The arena reads no level cap: level 90 (the live cap) is band 5 and
band 6 starts at 91. The skill EXP the result frame names is the
native figure; with SRO_BETA_GROWTH on the progression updater scales
the gain like every gain, which the test logs rather than pins.
================
*/
func TestBattleArenaE2ELevelBandsAndTheGrowthScale(t *testing.T) {
	if battlearena.LevelBand(90) != 5 || battlearena.LevelBand(91) != 6 || battlearena.LevelBand(110) != 6 {
		t.Fatalf("bands 90/91/110 = %d/%d/%d, want 5/6/6", battlearena.LevelBand(90), battlearena.LevelBand(91),
			battlearena.LevelBand(110))
	}
	fighters := arenaE2EFighters(8, 90, 1, "Grow")
	e := newArenaE2E(t, fighters...)
	// Composition wires the growth this way (wiring_register.go).
	t.Setenv(progression.EnvBetaGrowth, "on")
	prog := progression.NewRuntime(e.rt.deps)
	prog.Growth = progression.BetaGrowthFromEnv()
	e.rt.UpdateExperience = prog.ExperienceUpdater()
	e.rt.GrantFixedSkillExperience = prog.FixedSkillExperienceUpdater()
	for _, c := range fighters {
		e.applyAccepted(t, c, battlearena.ModeRandom, battlearena.RuleScore)
	}
	e.closeWindow(arenaE2ESlots[0])
	before := skillHolding(fighters[0])
	e.tick(battlearena.StartCountdownMs)
	e.tick(battlearena.PlayMs)
	named := int64(e.result(t, fighters[0].Name).skillExp)
	gained := skillHolding(fighters[0]) - before
	if named <= 0 || gained <= 0 {
		t.Fatalf("beta growth on: the frame names %d and the bag gained %d, want a paid reward", named, gained)
	}
	// The reward is fixed: the growth rates scale kill gains, never the
	// amount the result frame names (scaled, a level-90 win saturated the
	// skill-EXP dword at 2,147,483,647).
	if gained != named {
		t.Fatalf("beta growth on: result frame %d skill EXP, granted %d, want the named amount", named, gained)
	}
	if basis, ok := e.rt.deps.LevelData().MonsterExpBasis(110); ok {
		t.Logf("level 110 monster EXP basis %d: a band-6 win pays %d", basis,
			battlearena.SkillExp(e.matchWorld(t), battlearena.ResultWin, basis))
	} else {
		t.Log("the tree has no level-110 row: past the live cap the arena pays no skill EXP")
	}
}

/*
================
arenaE2E.matchWorld

The small Score world's identity for factor lookups.
================
*/
func (e *arenaE2E) matchWorld(t *testing.T) battlearena.World {
	t.Helper()
	for _, world := range battlearena.Worlds {
		if world.CodeName == "INS_ARENA_SCORE_8" {
			return world
		}
	}
	t.Fatal("no INS_ARENA_SCORE_8 in the arena worlds")
	return battlearena.World{}
}

/*
================
arenaE2EWithoutLaterGear

The tree's items with every degree 10 and 11 accessory the store sells
withheld, as a tables tree built without the cap-110 items would be.
================
*/
type arenaE2EWithoutLaterGear struct {
	enterworld.ItemRefSource
}

/*
================
arenaE2EWithoutLaterGear.ItemRefByCodename
================
*/
func (s arenaE2EWithoutLaterGear) ItemRefByCodename(codename string) (*enterworld.ItemRef, bool) {
	if strings.Contains(codename, "_10_") || strings.Contains(codename, "_11_") {
		return nil, false
	}
	return s.ItemRefSource.ItemRefByCodename(codename)
}

/*
================
TestBattleArenaE2EStoreNeedsTheLaterGear

The store's degree 10-11 goods come from the cap-110 items: a tree
without them makes the catalogue refuse (composition then refuses the
boot), naming the missing good. This pins today's contract.
================
*/
func TestBattleArenaE2EStoreNeedsTheLaterGear(t *testing.T) {
	t.Setenv(battlearena.Env, "on")
	dir := gamedatatest.TextdataDir(t)
	refs := arenaE2EWithoutLaterGear{ItemRefSource: enterworld.NewTextdataItems(dir)}
	_, err := commerce.LoadWithExtraGoods(dir, refs, commerce.ArenaStoreLaterGoods())
	if err == nil {
		t.Fatal("the store stocked without its degree 10-11 goods")
	}
	if !strings.Contains(err.Error(), "_10_") {
		t.Fatalf("refusal %q does not name the missing degree-10 good", err)
	}
	t.Logf("without the cap-110 items: %v", err)
}
