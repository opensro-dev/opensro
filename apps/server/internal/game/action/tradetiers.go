/*
===========================================================================

tradetiers.go - trade stars by cargo gold, and Jangan route profit

Port-only, not native (owner decision 2026-10-14, for the balance advisor).
With SRO_TRADE_TIERS on:

Stars. A caravan's tier (1-5 stars) measures how full its own
transport stands: the cargo's gold value (count x each good's
reference price, the quotation basis at its home town; what was
actually paid is not stored) against the value of the same transport
brim-full - 2, 3, 4 and 5 stars at 1/5, 2/5, 7/10 and all of that
full load, so a full ordinary transport is 5 stars however small its
bag (owner 2026-11-08, #2791; measured per transport 2026-11-11,
#3142). A mall transport's measure is its own full load capped at
the largest ordinary transport's (the 101-slot bag): a bigger one
reaches 5 stars at that load and carries its extra slots as profit,
never as a higher tier, and a smaller one is full at its own brim.
Natively the tier
is cargo "units" (count x 348 over the level's gold basis),
which barely moves with what the goods are worth. The tier drives the
bandit count (the native caravan bandit count, still capped by
SRO_CARAVAN_BANDIT_CAP), the 1-star trader EXP rate and the client's
TRADESCALE combo, published at world entry so both sides agree.

Routes. A foreign sale's PROFIT (sale minus the reference cost, the
advisor's word) between two specialty towns is raised by their distance in
towns, both ways: one town +150%, two +300%, three +400%, four +500%.
Profit, not sale value: +500% of the sale would pay every run's gold six
times over. The trader's job EXP and the hunters' share follow the raised
profit as they do natively. A good's home town is the one specialty shop
that stocks it (STORE_<town>_SPECIAL), so no buy town is stored; the
outpost traders (SPECIAL2) and every other pair stay native.

The first percents (2026-10-14) were 50, 100, 200 and 300. #6267
(2026-12-12) raised them to 650, 900, 1200 and 1500 with the goods' price
factor going from 21 to 95: 22 times the profit a run. The live ledger of
2026-12-19 to 24 then showed 157 full Jangan, Donwhang and Hotan runs
paying about 360M gold an hour over one town and 600M over two, against
57M for the best tenth of hunters and 126M for the best hundredth, so
#6804 (2026-12-24) went back to the first percents. That was too little
beside Jangan's 20% fortress tax and the dearer mall transports. The 95
full runs of 2026-12-26 to 2027-01-02, with stolen loads, hired hunters and
20M a run for the transport counted, paid a trader without hunters -27M an
hour (7M in the guild that holds Jangan) and a whole party with hunters 23M
(79M), against 35M for the average hunting hour at level 90 and 107M for
the best tenth. Replayed at these percents, with the tax on the profit
alone (SRO_TRADE_TAX_PROFIT_ONLY), they pay 39M (51M) and 155M (190M) for
the whole party, about three to four people. The price factor stays, so
goods already bought keep their value.

Stakes (#2958). The fifth star is danger, not only money. A thief party
selling a 5-star caravan's worth of goods splits a larger gold share, and
each hunter escorting a trader's 5-star sale earns a larger gold share
(applyFiveStarTradeBonus, in the sale's reward distribution). A hunter
who kills a thief marked for attacking a 5-star caravan - its transport
or its owner, within caravanRobWindowMs - earns raised job EXP (the
bounty, in pkreward.go). The three percents are live tunables (game/
tunables, the Trade group). The caravan's star itself shows on the
transport's nameplate, client side.

Stake scaling (#3162, audited against #3142's fullness stars). The two
sale shares are percents of the sale itself, and the 1-star trader EXP
rate multiplies the sale's profit, so all three already pay in
proportion to the cargo at risk. The bounty did not: its base is the
job-kill EXP of the two players' levels, the same for a 9.4M and a
41M caravan, so the mark now carries the robbed cargo's permille of
the largest ordinary full load and scaledBountyPercent scales the
bonus by it, floored by the Trade group's bounty floor percent. The
bandit count needs no scaling: it is a threat, not a payout, and a
brim-full smallest transport (32 slots, first ridden at level 20)
already draws 10-22 bandits natively at that level - more than the
flag's 5-star 5-12 (pinned in tradetiers_test.go from the shipped
data) - so the fifth star never threatens a small caravan beyond
what the same load draws with the flag off.

Off, the default here, every tier and price is native; the GameWorld's
Nomad job turns it on.

===========================================================================
*/
package action

import (
	"math"
	"os"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/caravan"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/commerce"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/tunables"
	"opensro.online/server/internal/game/world/simulation"
)

// EnvTradeTiers turns the rule on ("on", "1", "true").
const EnvTradeTiers = "SRO_TRADE_TIERS"

// mallTierReferenceSlots caps the bag a mall transport's stars are
// measured against: the 101 slots of COS_T_DHORSE3, the full ordinary
// transport the #2791 ruling (owner 2026-11-08) took as its measure,
// pinned against the shipped characterdata by
// TestEveryFullTransportReachesFiveStars.
const mallTierReferenceSlots = 101

// tradeTown names a town's specialty trade.
type tradeTown uint8

const (
	townNone tradeTown = iota
	townJangan
	townDonwhang
	townHotan
	townSamarkand
	townConstantinople
)

// tradeTownShops are each town's specialty tab and trader.
var tradeTownShops = [...]struct {
	town     tradeTown
	tab, npc string
}{
	{townJangan, "STORE_CH_SPECIAL_TAB1", "NPC_CH_SPECIAL"},
	{townDonwhang, "STORE_WC_SPECIAL_TAB1", "NPC_WC_SPECIAL"},
	{townHotan, "STORE_KT_SPECIAL_TAB1", "NPC_KT_SPECIAL"},
	{townSamarkand, "STORE_CA_SPECIAL_TAB1", "NPC_CA_SPECIAL"},
	{townConstantinople, "STORE_EU_SPECIAL_TAB1", "NPC_EU_SPECIAL"},
}

// routeStepPercent maps Silkroad specialty-town step distance (1..4 hops along
// Jangan - Donwhang - Hotan - Samarkand - Constantinople) to its live tunable
// profit bonus (defaults 150, 300, 400 and 500; the banner has the reason).
var routeStepPercent = map[int]string{
	1: tunables.TradeRouteDonwhangPercent,
	2: tunables.TradeRouteHotanPercent,
	3: tunables.TradeRouteSamarkandPercent,
	4: tunables.TradeRouteConstantinoplePercent,
}

/*
================
TradeTiersFromEnv
================
*/
func TradeTiersFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvTradeTiers))) {
	case "on", "1", "true":
		return true
	}
	return false
}

/*
================
tradeOriginTowns

Each trade good's home town: the specialty tab that stocks it.
================
*/
func tradeOriginTowns(c *commerce.Catalog) map[uint32]tradeTown {
	origins := map[uint32]tradeTown{}
	if c == nil {
		return origins
	}
	for _, shop := range tradeTownShops {
		for _, offer := range c.TabOffers(shop.tab) {
			if offer.Ref != nil {
				origins[offer.Ref.RefObjID] = shop.town
			}
			for _, content := range offer.Contents {
				if content.Ref != nil {
					origins[content.Ref.RefObjID] = shop.town
				}
			}
		}
	}
	return origins
}

/*
================
tradeTownOf

The town a specialty trader stands in, or townNone.
================
*/
func tradeTownOf(npcCodename string) tradeTown {
	for _, shop := range tradeTownShops {
		if npcCodename == shop.npc {
			return shop.town
		}
	}
	return townNone
}

/*
================
routeProfitPercent

The profit bonus for a specialty good sold at another town's specialty trader,
keyed by town-step distance along the Silkroad highway.
================
*/
func (rt *Runtime) routeProfitPercent(npc simulation.NpcDef, item inventory.Item, s *tunables.Settings) int64 {
	if !rt.TradeTiers {
		return 0
	}
	return routePercent(rt.tradeOrigins, npc.Codename, item.RefObjID, s)
}

/*
================
routePercent
================
*/
func routePercent(origins map[uint32]tradeTown, npcCodename string, itemID uint32, s *tunables.Settings) int64 {
	from, to := origins[itemID], tradeTownOf(npcCodename)
	if from == townNone || to == townNone || from == to {
		return 0
	}
	steps := int(to) - int(from)
	if steps < 0 {
		steps = -steps
	}
	key := routeStepPercent[steps]
	if key == "" {
		return 0
	}
	return s.Int(key)
}

/*
================
TradeRouteProfit

The rule's route bonus for the website's trade quotes: the profit percent
a trader (by codename) adds to a good, from the same shops the GameWorld
reads, at the percents running when it is asked.
================
*/
func TradeRouteProfit(c *commerce.Catalog) func(npcCodename string, itemID uint32) int64 {
	origins := tradeOriginTowns(c)
	return func(npcCodename string, itemID uint32) int64 {
		return routePercent(origins, npcCodename, itemID, tunables.Current())
	}
}

/*
================
RaiseRouteProfit

The sale's credit and profit with the route bonus added to both (before
the town tax, as the native profit is).
================
*/
func RaiseRouteProfit(credit, profit, percent int64) (int64, int64) {
	if percent <= 0 || profit <= 0 {
		return credit, profit
	}
	extra := profit * percent / 100
	if extra > math.MaxInt64-credit {
		return credit, profit
	}
	return credit + extra, profit + extra
}

/*
================
cargoGoldValue

The transport's trade goods valued at their reference prices.
================
*/
func (rt *Runtime) cargoGoldValue(c *enterworld.Character) uint64 {
	if c.ActiveCOS == nil || c.ActiveCOS.Container == nil {
		return 0
	}
	return rt.cargoRowsValue(c.ActiveCOS.Container.Rows)
}

/*
================
cargoRowsValue

The trade goods in rows valued at their reference prices.
================
*/
func (rt *Runtime) cargoRowsValue(rows []domain.InventoryRow) uint64 {
	items := rt.deps.ItemReferences()
	total := uint64(0)
	for _, row := range rows {
		if row.StackCount <= 0 || !inventory.IsTradeGoods(row.TypeFlags) {
			continue
		}
		ref, found := items.ItemRefByCodename(row.Codename)
		if !found || ref == nil {
			continue
		}
		price, present := ref.NativeFields.Lookup("price")
		if !present || price < 1 {
			continue
		}
		total += uint64(price) * uint64(row.StackCount)
	}
	return total
}

/*
================
cargoRowsStackValue

One full stack's value of the best trade good in rows (price x stack
cap): the shipped goods share one price and cap, so any of them
measures a bag. Zero when no trade goods are carried.
================
*/
func (rt *Runtime) cargoRowsStackValue(rows []domain.InventoryRow) uint64 {
	items := rt.deps.ItemReferences()
	stackValue := uint64(0)
	for _, row := range rows {
		if row.StackCount <= 0 || !inventory.IsTradeGoods(row.TypeFlags) {
			continue
		}
		ref, found := items.ItemRefByCodename(row.Codename)
		if !found || ref == nil {
			continue
		}
		price, present := ref.NativeFields.Lookup("price")
		stack, stackPresent := ref.NativeFields.Lookup("maxStack")
		if !present || !stackPresent || price < 1 || stack < 1 {
			continue
		}
		if value := uint64(price) * uint64(stack); value > stackValue {
			stackValue = value
		}
	}
	return stackValue
}

/*
================
TradeTierForLoad

The stars a cargo earns, measured against its own transport's
brim-full value: 0 for no cargo, then 2, 3, 4 and 5 stars at 1/5, 2/5,
7/10 and all of the full load. A load that cannot be measured (a bag
with no capacity on record) reads 1 star - anything carried is worth
at least the first.
================
*/
func TradeTierForLoad(value, full uint64) uint8 {
	switch {
	case value == 0:
		return 0
	case full == 0:
		return 1
	case value >= full:
		return 5
	case value*10 >= full*7:
		return 4
	case value*5 >= full*2:
		return 3
	case value*5 >= full:
		return 2
	}
	return 1
}

/*
================
TradeGoldGap

Port-only, not native (#3163): the cargo gold still missing from the
next star under TradeTierForLoad - the same full-load fractions the
tier reads, so the published distance cannot disagree with the star
it belongs to. Zero at five stars, and zero when the load cannot be
measured (full is 0): no honest gap exists there. An empty transport
is one gold of goods short of its first star.
================
*/
func TradeGoldGap(value, full uint64) uint64 {
	switch TradeTierForLoad(value, full) {
	case 5:
		return 0
	case 4:
		return full - value
	case 3:
		return (full*7+9)/10 - value
	case 2:
		return (full*2+4)/5 - value
	case 1:
		if full == 0 {
			return 0
		}
		return (full+4)/5 - value
	}
	return 1
}

/*
================
caravanFullValue

The brim-full value of the character's transport: its bag's slots
(full, by the stack value of the best trade good it actually hauls -
the shipped goods share one price and cap, so one stack of any of
them measures the bag) filled end to end. A mall transport's bag is
capped at the 101-slot reference (mallTierReferenceSlots): slots
past it are profit, never a higher tier, while a smaller mall bag
keeps its own brim as its measure. Zero when no trade goods are
carried: the tier is 0 there anyway.
================
*/
func (rt *Runtime) caravanFullValue(c *enterworld.Character) uint64 {
	if c.ActiveCOS == nil || c.ActiveCOS.Container == nil {
		return 0
	}
	stackValue := rt.cargoRowsStackValue(c.ActiveCOS.Container.Rows)
	if stackValue == 0 {
		return 0
	}
	slots := uint64(c.ActiveCOS.Container.Capacity)
	if ref, ok := rt.cosCharacterRef(c); ok && enterworld.IsMallTransport(ref) && slots > mallTierReferenceSlots {
		slots = mallTierReferenceSlots
	}
	return slots * stackValue
}

/*
================
caravanLargestLoadValue

The largest ordinary full load (#3162): the 101-slot reference bag
brim-full of the goods this caravan hauls. The fifth star's flat
stakes are measured against it, so a star earned on a small transport
pays for the cargo actually at risk, not for the star alone. Zero
when no trade goods are carried.
================
*/
func (rt *Runtime) caravanLargestLoadValue(c *enterworld.Character) uint64 {
	if c.ActiveCOS == nil || c.ActiveCOS.Container == nil {
		return 0
	}
	return mallTierReferenceSlots * rt.cargoRowsStackValue(c.ActiveCOS.Container.Rows)
}

/*
================
caravanTier

The cargo's difficulty tier and star rating: native from cargo units, or
both the gold tier with the flag on. The transport's own rows, rated by
caravanTierRows.
================
*/
func (rt *Runtime) caravanTier(c *enterworld.Character) (uint8, uint32) {
	if c.ActiveCOS == nil || c.ActiveCOS.Container == nil {
		return rt.caravanTierRows(c, nil)
	}
	return rt.caravanTierRows(c, c.ActiveCOS.Container.Rows)
}

/*
================
caravanTierRows

caravanTier as if the character's transport carried rows: the same
transport (its bag, its reference, its owner's level) rating another
cargo - a purchase about to load (caravanTierAfterLoad) or one run's
marked rows (jobwar_goods.go). The transport's own rows rate the
character itself; other rows rate a shallow copy whose bag holds them,
so the live record is never touched. With no transport bag rows are
not rated: the character is.
================
*/
func (rt *Runtime) caravanTierRows(c *enterworld.Character, rows []domain.InventoryRow) (uint8, uint32) {
	rated := c
	if c.ActiveCOS != nil && c.ActiveCOS.Container != nil && !sameRows(c.ActiveCOS.Container.Rows, rows) {
		copied := *c
		active := *c.ActiveCOS
		container := *active.Container
		container.Rows = rows
		active.Container = &container
		copied.ActiveCOS = &active
		rated = &copied
	}
	if rt.TradeTiers {
		tier := TradeTierForLoad(rt.cargoGoldValue(rated), rt.caravanFullValue(rated))
		return tier, uint32(tier)
	}
	value := rt.caravanCargoValue(rated)
	return caravan.DifficultyTier(value), caravan.StarRating(value, cargoHolds(rated, cargoSpecialGoods))
}

/*
================
sameRows

Whether two row slices are the same rows (one backing array, one
length): the common caravanTier call rates the transport's own rows
without copying the character.
================
*/
func sameRows(a, b []domain.InventoryRow) bool {
	return len(a) == len(b) && (len(a) == 0 || &a[0] == &b[0])
}

// caravanRobWindowMs is how long an attack on a 5-star caravan keeps its
// thief marked for the hunter bounty: a robbery - chase, kill the
// transport, fight over the goods - resolves inside two minutes; past
// it, a hunter's kill is an ordinary road kill again.
const caravanRobWindowMs = 120_000

// caravanThiefMark is one thief's last attack on a 5-star caravan
// (runtime.go's caravanThiefMarks; session only, like the aggression
// indexes - a relog clears it and the thief simply robs again).
// cargoScale is the robbed caravan's cargo gold in permille of the
// largest ordinary full load (caravanLargestLoadValue), capped at
// 1000: the bounty scales with it (#3162), so the mark must remember
// the cargo, not only the star - by the kill, the goods are gone.
type caravanThiefMark struct {
	at         int64
	cargoScale int64
}

/*
================
noteCaravanAttack

Port-only, not native (#2958): a dressed thief's landed hit on a 5-star
caravan - its transport or its owner - marks the thief for the hunter
bounty. Called from the two strike doors once the hit is in, so refused
or whiffed casts never mark. The tier is the owner's own caravan tier at
the hit; with SRO_TRADE_TIERS off nothing is ever marked. The mark
carries the cargo's scale at the hit (#3162): the goods may be sold,
dropped or gone by the kill, but the bounty still pays for the load
that was actually attacked.
================
*/
func (rt *Runtime) noteCaravanAttack(attacker, owner *enterworld.Character, now int64) {
	if !rt.TradeTiers || attacker == nil || owner == nil || attacker.ID == owner.ID {
		return
	}
	if enterworld.DressedJob(attacker) != domain.JobThief {
		return
	}
	if tier, _ := rt.caravanTier(owner); tier != 5 {
		return
	}
	rt.caravanThiefMarks.Store(attacker.ID, caravanThiefMark{at: now, cargoScale: rt.caravanCargoScale(owner)})
}

/*
================
caravanCargoScale

The caravan's cargo gold in permille of the largest ordinary full
load of the same goods, capped at 1000 (a mall transport's extra
slots past the reference bag are profit, never a bigger stake,
#3142). Zero when the load cannot be measured.
================
*/
func (rt *Runtime) caravanCargoScale(c *enterworld.Character) int64 {
	largest := rt.caravanLargestLoadValue(c)
	if largest == 0 {
		return 0
	}
	scale := int64(rt.cargoGoldValue(c) * 1000 / largest)
	if scale > 1000 {
		scale = 1000
	}
	return scale
}

/*
================
caravanThiefMarked

Whether the thief still carries a live 5-star mark; an expired mark is
dropped on read so the map holds only live quarrels.
================
*/
func (rt *Runtime) caravanThiefMarked(thief *enterworld.Character, now int64) bool {
	_, marked := rt.caravanThiefMarkOf(thief, now)
	return marked
}

/*
================
caravanThiefMarkOf

The thief's live 5-star mark, if any.
================
*/
func (rt *Runtime) caravanThiefMarkOf(thief *enterworld.Character, now int64) (caravanThiefMark, bool) {
	if thief == nil {
		return caravanThiefMark{}, false
	}
	stamp, ok := rt.caravanThiefMarks.Load(thief.ID)
	if !ok {
		return caravanThiefMark{}, false
	}
	mark := stamp.(caravanThiefMark)
	if now < mark.at || now-mark.at > caravanRobWindowMs {
		rt.caravanThiefMarks.Delete(thief.ID)
		return caravanThiefMark{}, false
	}
	return mark, true
}

/*
================
fiveStarBountyPercent

Port-only, not native (#2958): the bounty percent on a hunter's job-kill
EXP for killing a marked thief (pkreward.go), or 0 - the configured
percent scaled by the robbed cargo (scaledBountyPercent, #3162). A paid
bounty is consumed: the thief must attack a 5-star caravan again to be
worth it twice.
================
*/
func (rt *Runtime) fiveStarBountyPercent(killer, victim *enterworld.Character, now int64) int64 {
	if !rt.TradeTiers || enterworld.DressedJob(killer) != domain.JobHunter ||
		enterworld.DressedJob(victim) != domain.JobThief {
		return 0
	}
	mark, marked := rt.caravanThiefMarkOf(victim, now)
	if !marked {
		return 0
	}
	rt.caravanThiefMarks.Delete(victim.ID)
	return scaledBountyPercent(mark.cargoScale, tunables.Current())
}

/*
================
scaledBountyPercent

Port-only, not native (#3162): the bounty percent for one mark - the
configured percent scaled by the robbed cargo's permille of the
largest ordinary full load, so the bonus EXP per gold at risk is the
same on a brim-full 32-slot transport as on a brim-full 101-slot one.
The Trade group's floor percent is the least a mark pays, however
small the caravan; a configured percent of 0 disables the bounty
outright and the floor never resurrects it.
================
*/
func scaledBountyPercent(cargoScale int64, s *tunables.Settings) int64 {
	percent := s.Int(tunables.TradeFiveStarBountyPercent)
	if percent <= 0 {
		return 0
	}
	scaled := percent * cargoScale / 1000
	if floor := s.Int(tunables.TradeFiveStarBountyFloorPercent); scaled < floor {
		scaled = floor
	}
	if scaled > percent {
		scaled = percent
	}
	return scaled
}

/*
================
applyFiveStarTradeBonus

Port-only, not native (#2958): the 5-star stakes in a sale's reward
distribution. A thief's party splits its gold share raised by the thief
percent (the solo thief's own credit is the same share), and each hunter
on a trader's sale earns its gold share raised by the hunter percent.
Only gold moves; job EXP on a sale stays as DistributeTradeReward and
SRO_TRADE_JOB_BONUS left it, the same posture as tradejobbonus.go. The
input's FiveStar is set only under SRO_TRADE_TIERS, so off is native.
================
*/
func applyFiveStarTradeBonus(out *commerce.TradeRewardDistribution, in commerce.TradeRewardInput, s *tunables.Settings) {
	if !in.FiveStar || in.Profit <= 0 {
		return
	}
	switch in.Job {
	case domain.JobThief:
		percent := s.Int(tunables.TradeFiveStarThiefPercent)
		out.Thief.Gold += out.Thief.Gold * percent / 100
		out.Actor.Gold += out.Actor.Gold * percent / 100
	case domain.JobTrader:
		percent := s.Int(tunables.TradeFiveStarHunterPercent)
		out.Hunter.Gold += out.Hunter.Gold * percent / 100
	}
}

// caravanStarPushIntervalMs paces the 5-star roster push: a nameplate
// mark is a slow view, the beta world map roster's own pace.
const caravanStarPushIntervalMs = 2000

/*
================
CaravanStarFrames

Port-only, not native (#2958): the division's 5-star caravan transport
gids (wire.OpCaravanStars), recomputed at the push pace from the same
tier the sales use, so a caravan that loads or sells its way across the
5-star mark gains and loses its nameplate star on its own. The wiring hook
pushes the frame to the whole division; it goes out even when empty so
a lost fifth star clears. Nil off the pace, and nil with the flag off,
when no client ever hears of the mark.
================
*/
func (rt *Runtime) CaravanStarFrames(division string, views []simulation.SessionView, actors []*enterworld.Character, nowMs int64) []simulation.Frame {
	if !rt.TradeTiers || nowMs < rt.caravanStarDueMs {
		return nil
	}
	rt.caravanStarDueMs = nowMs + caravanStarPushIntervalMs
	gids := []uint32{}
	mark := func(c *enterworld.Character) {
		if c == nil || c.ActiveCOS == nil {
			return
		}
		if tier, _ := rt.caravanTier(c); tier == 5 {
			gids = append(gids, c.ActiveCOS.GID)
		}
	}
	for _, view := range views {
		if view.DivisionID == division {
			mark(rt.findCharacterByID(division, view.CharacterID))
		}
	}
	for _, c := range actors {
		mark(rt.characterSnapshot(division, c))
	}
	return []simulation.Frame{{Opcode: wire.OpCaravanStars, Payload: wire.EncodeCaravanStars(gids)}}
}
