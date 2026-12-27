/*
===========================================================================

hiring.go - players hiring AI agents, who leads them, and how a hire ends

Hire offers and the hire itself, the lead choice (the hirer or one hired
Trader), the hands-off supervision that ends a hire when its Traders sold
or the hirer leaves the party, and the outbox flushed after the lock.
The leading Trader's own run is in hired_lead.go.

===========================================================================
*/
package caravanai

import (
	"fmt"
	"slices"
	"sort"
	"strings"

	"opensro.online/server/internal/domain"
)

/*
==================
HireFee

The base fee for one hire or one hour's extension on this shard
(SRO_CARAVAN_HIRE_FEE, config.go); DefaultHireFeeGold when the config
names none.
==================
*/
func (r *Runtime) HireFee() int64 {
	if r == nil || r.cfg.HireFeeGold <= 0 {
		return DefaultHireFeeGold
	}
	return r.cfg.HireFeeGold
}

// SunHireMultiplier applies to labor only, never to the price of cargo.
const SunHireMultiplier = 2

/*
================
HasSunGear

Stable across respawns and restored hires. Round one fifth of each
role's roster to the nearest agent, independent of order and town.
================
*/
func HasSunGear(name string) bool {
	switch name {
	case "[AI]Trader_Lin", "[AI]Trader_Zhou",
		"[AI]Hunter_Lei", "[AI]Hunter_Gang", "[AI]Hunter_Long",
		"[AI]Hunter_Yi", "[AI]Hunter_Ning", "[AI]Hunter_Kang",
		"[AI]Thief_Rook", "[AI]Thief_Moth":
		return SunRosterEnabled()
	}
	return false
}

/*
================
HireFeeFor

Use the roster's canonical name. Cargo is priced separately.
================
*/
func (r *Runtime) HireFeeFor(name string) int64 {
	if HasSunGear(name) {
		return SunHireMultiplier * r.HireFee()
	}
	return r.HireFee()
}

/*
================
HireOffers

The agents playerJob may hire now, Hunters and Traders before Thieves.
================
*/
func (r *Runtime) HireOffers(division string, playerJob uint8) []HireOffer {
	r.ensureDivisionRosterLoaded(division)
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []HireOffer
	for _, u := range r.agents[strings.TrimSpace(division)] {
		if !CanHire(playerJob, u.Role) || !hireable(u) {
			continue
		}
		offer := HireOffer{Name: u.Name, Role: u.Role, Town: u.OriginTown, Fee: r.HireFeeFor(u.Name)}
		if u.Role == RoleTrader {
			offer.Goods = hiredGoodsCost(u)
		}
		out = append(out, offer)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Role != out[j].Role {
			return out[i].Role > out[j].Role
		}
		return out[i].Name < out[j].Name
	})
	return out
}

func (r *Runtime) hiresOfLocked(division, player string) []*AgentUnit {
	var out []*AgentUnit
	for _, u := range r.agents[division] {
		if u.HiredBy != "" && strings.EqualFold(u.HiredBy, player) {
			out = append(out, u)
		}
	}
	return out
}

/*
================
HireAgent

Charges the agent's fee (plus a Trader's goods), then the agent works for one
trade run, an hour at most. Hunters and Thieves appear at the hirer; a
Trader is hired in the town it waits in and walks over, loaded with goods
of the chosen star rating (stars 0: its own rating).
================
*/
func (r *Runtime) HireAgent(division, player string, playerJob uint8, agentName string, nowMs int64) string {
	return r.HireAgentStars(division, player, playerJob, agentName, 0, nowMs)
}

func (r *Runtime) HireAgentStars(division, player string, playerJob uint8, agentName string, stars uint8, nowMs int64) string {
	division = strings.TrimSpace(division)
	r.ensureDivisionRosterLoaded(division)
	if r.hooks.Player == nil {
		return "Caravan hiring is unavailable."
	}
	at, ok := r.hooks.Player(division, player)
	if !ok || at.HPPercent <= 0 {
		return "Caravan help is hired in town."
	}
	r.mu.Lock()
	unit := r.findAgentLocked(division, agentName)
	if unit == nil {
		r.mu.Unlock()
		return fmt.Sprintf("Nobody called %s is looking for work.", agentName)
	}
	name, short := unit.Name, DisplayName(unit.Name)
	if !CanHire(playerJob, unit.Role) {
		r.mu.Unlock()
		switch {
		case playerJob == domain.JobThief:
			return fmt.Sprintf("%s spits: \"I don't work for thieves.\"", short)
		case unit.Role == RoleThief:
			return fmt.Sprintf("%s laughs: \"Hunters and merchants don't hire my kind.\"", short)
		default:
			return "Put on your job suit before you hire caravan help."
		}
	}
	place, inTown := r.placeAtLocked(at.At)
	if !inTown || (unit.Role == RoleThief) != (place == TownThiefDen) {
		r.mu.Unlock()
		if unit.Role == RoleThief {
			return "Thieves are hired in the Thief Den."
		}
		return "Hunters and Traders are hired at a town's specialty shop."
	}
	if !hireable(unit) {
		r.mu.Unlock()
		return fmt.Sprintf("%s is already on the road and cannot be hired now.", short)
	}
	if unit.Role != RoleTrader && r.freeOfRoleLocked(division, unit.Role, r.homeLocked(unit)) <= HirePoolReserve {
		r.mu.Unlock()
		return fmt.Sprintf("Only %d free %ss are left in %s; they stay for other players.", HirePoolReserve, unit.Role.Title(), townTitle(r.homeLocked(unit)))
	}
	if len(r.hiresOfLocked(division, player)) >= MaxHiresPerPlayer {
		r.mu.Unlock()
		return fmt.Sprintf("You already lead %d hired companions.", MaxHiresPerPlayer)
	}
	goods := int64(0)
	trader := unit.Role == RoleTrader
	if trader {
		if town := r.nearestTownLocked(position(unit)); town != place {
			r.mu.Unlock()
			return fmt.Sprintf("%s waits in %s; Traders are hired in the town they wait in.", short, townTitle(town))
		}
		if stars == 0 {
			stars = unit.CargoStars
		}
		stars = min(max(stars, 1), MaxHireStars)
	}
	r.mu.Unlock()
	if trader {
		// Priced outside the lock: the world values the transport's load.
		goods = r.StarGoods(division, name, stars)
	}

	fee := r.HireFeeFor(name)
	price := fee + goods
	if r.hooks.OnHireFee == nil || !r.hooks.OnHireFee(division, player, price) {
		if goods > 0 {
			return fmt.Sprintf("Hiring %s costs %s gold: %s for the hire and %s for the goods.", short, GoldText(price), GoldText(fee), GoldText(goods))
		}
		return fmt.Sprintf("Hiring %s costs %s gold.", short, GoldText(price))
	}

	r.mu.Lock()
	unit = r.findAgentLocked(division, agentName)
	if unit == nil || !hireable(unit) || len(r.hiresOfLocked(division, player)) >= MaxHiresPerPlayer ||
		(unit.Role != RoleTrader && r.freeOfRoleLocked(division, unit.Role, r.homeLocked(unit)) <= HirePoolReserve) {
		r.mu.Unlock()
		if r.hooks.OnHirePayout != nil {
			r.hooks.OnHirePayout(division, player, price)
		}
		return fmt.Sprintf("%s was just hired by someone else; your gold is returned.", short)
	}
	bindHire(unit, player, place, goods, nowMs)
	unit.hirerSpoken = at.Spoken()
	if unit.Role == RoleTrader {
		unit.CargoStars, unit.CargoStacks, unit.StackValueGold = stars, 10, goods/10
	}
	if unit.Role == RoleHunter {
		// Traders and Thieves walk over from where they stand; Hunters step up to the hirer.
		tp := offsetPoint(at.At, 12, 0)
		unit.pendingTeleport = &tp
	}
	r.outbox = append(r.outbox, outboxItem{chat: true, agent: name, regionID: at.At.RegionID, text: hireGreeting(unit, at.Spoken())})
	r.mu.Unlock()
	defer r.flushOutbox(division)

	if r.hooks.OnContractFormed != nil {
		r.hooks.OnContractFormed(division, player, name)
	}
	if goods > 0 {
		return fmt.Sprintf("%s joins you for one trade run. Paid %s gold (%s for goods).", short, GoldText(price), GoldText(goods))
	}
	return fmt.Sprintf("%s joins you for one trade run. Paid %s gold.", short, GoldText(price))
}

// bindHire puts unit on player's hire, made in town at hiredAtMs.
func bindHire(unit *AgentUnit, player string, town TownID, goods, hiredAtMs int64) {
	unit.HiredBy, unit.HiredAtMs, unit.HireTown = player, hiredAtMs, town
	unit.hireLeftTown, unit.leftTownAtMs, unit.leaderMissingAtMs = false, 0, 0
	unit.seenInParty, unit.hireDone, unit.rejoinParty = false, false, false
	unit.hirerOutAtMs, unit.expiryWarned = 0, false
	unit.thiefReturning, unit.denCargo, unit.denArrivedAtMs = false, false, 0
	unit.RunKind, unit.State, unit.AvailableForHire = RunHired, StateTraveling, false
	unit.EscortingTrader, unit.GoodsCostGold, unit.TownDepartAtMs = player, goods, 0
	unit.OriginTown, unit.DestTown = town, nextTown(town)
	unit.Route, unit.WaypointIndex = nil, 0
	unit.catchingUp, unit.combatRejoining, unit.roamAtMs = false, false, 0
	unit.trail, unit.onTrail = nil, false
}

/*
================
hireGreeting / hireFarewell

What a hired agent says in local chat.
================
*/
func hireGreeting(u *AgentUnit, player string) string {
	switch u.Role {
	case RoleTrader:
		return fmt.Sprintf("A pleasure, %s. My %d-star wagon is loaded; let's make this run count.", player, u.CargoStars)
	case RoleThief:
		return fmt.Sprintf("Your coin, your call, %s. Point me at a fat caravan.", player)
	default:
		return fmt.Sprintf("Lead the way, %s. Nobody touches your cargo while I'm around.", player)
	}
}

func hireFarewell(u *AgentUnit, player string, end HireEnd) string {
	switch end {
	case HireCompleted:
		return fmt.Sprintf("A good run, %s. Find me in town if you ride again.", player)
	case HireTimedOut:
		return fmt.Sprintf("That's my hour, %s. I'm heading home.", player)
	default:
		return fmt.Sprintf("Our deal is off, %s. I'm heading home.", player)
	}
}

/*
================
toggleLeadLocked / setLeadLocked / LeadState

Who leads a hirer's hired Traders: the hirer itself (the Traders follow
it) or one of them (the rest follow that Trader, which drives the run).
!leed toggles the hirer; the party board's lead button (0x7FCF
operation 2) names any of them. With no choice the first hired Trader in
party order leads.
================
*/
func (r *Runtime) toggleLeadLocked(division, player string) string {
	if len(r.hiresOfLocked(division, player)) == 0 {
		return "You have no hired caravan agents to lead."
	}
	key := agentKey(division, player)
	if strings.EqualFold(r.leadBy[key], player) {
		delete(r.leadBy, key)
		return "The first hired Trader in your party leads the caravan again."
	}
	r.leadBy[key] = player
	return "You lead the caravan: your hired Traders follow you."
}

func (r *Runtime) setLeadLocked(division, player, who string) string {
	key := agentKey(division, player)
	if strings.EqualFold(who, player) {
		if len(r.hiresOfLocked(division, player)) == 0 {
			return "You have no hired caravan agents to lead."
		}
		r.leadBy[key] = player
		return "You lead the caravan: your hired Traders follow you."
	}
	for _, t := range r.hiredTradersLocked(division, player) {
		if strings.EqualFold(t.Name, who) {
			r.leadBy[key] = t.Name
			return fmt.Sprintf("%s leads the caravan now.", DisplayName(t.Name))
		}
	}
	return "Only you or one of your hired Traders can lead the caravan."
}

// SetLead names who leads player's hired Traders (the party board's button).
func (r *Runtime) SetLead(division, player, who string) string {
	division = strings.TrimSpace(division)
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.setLeadLocked(division, player, who)
}

// LeadState is who leads player's hired Traders and who may: the hirer
// and its hired Traders, in lead order. Empty with no hired Trader.
func (r *Runtime) LeadState(division, player string) (leader string, candidates []string) {
	division = strings.TrimSpace(division)
	r.mu.Lock()
	defer r.mu.Unlock()
	traders := r.hiredTradersLocked(division, player)
	if len(traders) == 0 {
		return "", nil
	}
	candidates = []string{player}
	for _, t := range traders {
		candidates = append(candidates, t.Name)
	}
	if strings.EqualFold(r.leadBy[agentKey(division, player)], player) {
		return player, candidates
	}
	return traders[0].Name, candidates
}

/*
================
SetPartyOrder / Hirers

The party's member order, set by the world each tick outside the lock (the
party runtime calls back into this one).
================
*/
func (r *Runtime) SetPartyOrder(division, player string, members []string, nowMs int64) {
	division = strings.TrimSpace(division)
	r.mu.Lock()
	r.partyOrder[agentKey(division, player)] = members
	r.partyLeftLocked(division, player, members, nowMs)
	r.mu.Unlock()
	r.flushOutbox(division)
}

/*
================
HirerOf

The bool distinguishes a registered, autonomous trader from a missing
agent or a non-trader. Neither an unknown name nor a job alias is proof.
The player whose goods the named agent's bag holds: the hirer whose hire
was running when the bag dropped (droppedAtMs, the ground item's drop
time), else the current hirer, else "". The shed record outlives the
hire, so a hirer who dismisses the Trader (or lets the hire lapse) while
its scattered goods still lie on the ground still owns them, and a later
hirer never inherits them.
================
*/
func (r *Runtime) HirerOf(division, agentName string, droppedAtMs int64) (string, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	u := r.findAgentLocked(strings.TrimSpace(division), agentName)
	if u == nil || u.Role != RoleTrader {
		return "", false
	}
	if u.shedAtMs != 0 && droppedAtMs != 0 && max(droppedAtMs-u.shedAtMs, u.shedAtMs-droppedAtMs) <= ShedDropSlackMs {
		return u.shedHirer, true
	}
	return u.HiredBy, true
}

/*
================
noteShedLocked

Records who paid for the goods a Trader sheds now (its death or its
transport's), "" for an unhired Trader's own stock. Called before the
cargo count is cleared.
================
*/
func noteShedLocked(u *AgentUnit, nowMs int64) {
	if u.Role != RoleTrader || u.CargoStacks <= 0 {
		return
	}
	u.shedHirer, u.shedAtMs = u.HiredBy, nowMs
}

func (r *Runtime) Hirers(division string) []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	seen := map[string]bool{}
	var out []string
	for _, u := range r.agents[strings.TrimSpace(division)] {
		if u.HiredBy != "" && !seen[strings.ToLower(u.HiredBy)] {
			seen[strings.ToLower(u.HiredBy)] = true
			out = append(out, u.HiredBy)
		}
	}
	return out
}

/*
================
refreshHireLeaderLocked

A hired Hunter or Thief follows its hirer. Hired Traders follow the first
of them in party order (hire order when not in the party) unless the hirer
typed !leed; that first Trader drives the run itself.
================
*/
func (r *Runtime) refreshHireLeaderLocked(unit *AgentUnit) {
	if unit.HiredBy == "" {
		return
	}
	if unit.Role != RoleTrader || strings.EqualFold(r.leadBy[agentKey(unit.Division, unit.HiredBy)], unit.HiredBy) {
		unit.EscortingTrader = unit.HiredBy
		return
	}
	traders := r.hiredTradersLocked(unit.Division, unit.HiredBy)
	if len(traders) == 0 || traders[0] == unit {
		if unit.EscortingTrader != "" {
			// It takes over the driving: whatever route it had was planned
			// from somewhere else, so it plans afresh from here.
			unit.Route, unit.WaypointIndex = nil, 0
		}
		unit.EscortingTrader = ""
		return
	}
	unit.EscortingTrader = traders[0].Name
}

/*
================
hiredTradersLocked

A hirer's hired Traders in lead order: the chosen one first, then party
order, then hire order.
================
*/
func (r *Runtime) hiredTradersLocked(division, player string) []*AgentUnit {
	var traders []*AgentUnit
	for _, u := range r.hiresOfLocked(division, player) {
		if u.Role == RoleTrader {
			traders = append(traders, u)
		}
	}
	key := agentKey(division, player)
	chosen, order := r.leadBy[key], r.partyOrder[key]
	rank := func(u *AgentUnit) int {
		if strings.EqualFold(u.Name, chosen) {
			return -1
		}
		for i, name := range order {
			if strings.EqualFold(name, u.Name) {
				return i
			}
		}
		return len(order)
	}
	sort.SliceStable(traders, func(i, j int) bool {
		if ri, rj := rank(traders[i]), rank(traders[j]); ri != rj {
			return ri < rj
		}
		return traders[i].HiredAtMs < traders[j].HiredAtMs
	})
	return traders
}

/*
================
superviseHireLocked

Hands-off hires: a hired Trader that left town sells its goods at the
shop of the next town it reaches (the hire town again only after
HireRunMinOutMs) and stays there; once all of a hirer's Traders sold, the
other hired agents are released as each reaches a town. The hirer
disbanding the party, or putting an agent out of it (partyLeftLocked),
ends it too, as do a job change and the hirer staying away. Reports true
when the unit must not move otherwise this step.
================
*/
func (r *Runtime) superviseHireLocked(unit *AgentUnit, nowMs int64) bool {
	var p PlayerPosition
	ok := false
	if r.hooks.Player != nil {
		p, ok = r.hooks.Player(unit.Division, unit.HiredBy)
	}
	// Check the deadline even on the first online step after a long gap.
	if unit.leaderMissingAtMs != 0 && nowMs-unit.leaderMissingAtMs >= HireLeaderMissingMs {
		r.endHireLocked(r.hiresOfLocked(unit.Division, unit.HiredBy), HireAborted, nowMs)
		return true
	}
	if !ok {
		if unit.leaderMissingAtMs == 0 {
			unit.leaderMissingAtMs = nowMs
		}
		return true
	}
	unit.leaderMissingAtMs = 0
	unit.hirerSpoken = p.Spoken()
	if !CanHire(p.JobType, unit.Role) {
		r.endHireLocked([]*AgentUnit{unit}, HireAborted, nowMs)
		return true
	}
	if unit.IsDead(nowMs) {
		return false
	}
	if unit.Role != RoleTrader {
		if r.superviseHireTimeLocked(unit, p, nowMs) {
			return true
		}
	}
	if unit.rejoinParty {
		// Restore after a restart or a real logout.
		unit.rejoinParty = false
		r.outbox = append(r.outbox, outboxItem{contract: true, player: unit.HiredBy, agent: unit.Name})
	}
	place, inTown := r.placeAtLocked(position(unit))
	if !inTown {
		if !unit.hireLeftTown {
			unit.hireLeftTown, unit.leftTownAtMs = true, nowMs
		}
		return false
	}
	if unit.hireDone {
		r.endHireLocked([]*AgentUnit{unit}, HireCompleted, nowMs)
		return true
	}
	if unit.Role != RoleTrader || !unit.hireLeftTown || (place == unit.HireTown && nowMs-unit.leftTownAtMs < HireRunMinOutMs) {
		return false
	}
	// Arrived: the Trader rides to the town's shop and sells there.
	if shop := r.terminalLocked(place); unit.CargoStacks > 0 && WaypointDistance(position(unit), shop) > hireSellReach {
		unit.State = StateTraveling
		r.moveLocked(unit, shop, stepDistanceFor(unit))
		return true
	}
	player := unit.HiredBy
	unit.sellAt = place
	r.endHireLocked([]*AgentUnit{unit}, HireCompleted, nowMs)
	if len(r.hiredTradersLocked(unit.Division, player)) == 0 {
		for _, u := range r.hiresOfLocked(unit.Division, player) {
			u.hireDone = true
		}
	}
	return true
}

/*
================
partyLeftLocked

SetPartyOrder's check: a hired agent the hirer's party held and no longer
does (disbanded, or put out) ends its hire. Only while the hirer is
online, so a logout is left to HireLeaderMissingMs.
================
*/
func (r *Runtime) partyLeftLocked(division, player string, members []string, nowMs int64) {
	if r.hooks.Player == nil {
		return
	}
	if _, online := r.hooks.Player(division, player); !online {
		return
	}
	var gone []*AgentUnit
	for _, u := range r.hiresOfLocked(division, player) {
		if slices.ContainsFunc(members, func(m string) bool { return strings.EqualFold(m, u.Name) }) {
			u.seenInParty = true
		} else if u.seenInParty {
			gone = append(gone, u)
		}
	}
	r.endHireLocked(gone, HireAborted, nowMs)
}

/*
================
endHireLocked

Releases hired units. A hired Trader still holding goods pays its hirer the
sale (cost plus the per-star margin) on a finished run, or the cost back
otherwise; robbed goods pay nothing.
================
*/
func (r *Runtime) endHireLocked(units []*AgentUnit, end HireEnd, nowMs int64) {
	for _, u := range units {
		if u.HiredBy == "" {
			continue
		}
		player := u.HiredBy
		gold := int64(0)
		jobExp := int64(0)
		var saleTown TownID
		if u.Role == RoleTrader && u.CargoStacks > 0 {
			cost := int64(u.CargoStacks) * u.StackValueGold
			gold = cost
			if end == HireCompleted {
				gold = cost * int64(100+HiredGoodsMarginPerStarPct*int(u.CargoStars)) / 100
				if profit := gold - cost; profit > 0 {
					mult := float32(0.5)
					if u.CargoStars == 1 {
						mult = 0.8
					}
					jobExp = max(int64(float32(float64(profit)*float64(mult))), 1)
				}
				saleTown = u.sellAt
			}
		}
		u.sellAt = ""
		r.outbox = append(r.outbox, outboxItem{chat: true, agent: u.Name, regionID: u.RegionID, text: hireFarewell(u, r.hirerSpokenLocked(u), end)})
		r.releaseLocked(u, nowMs, true)
		r.outbox = append(r.outbox, outboxItem{player: player, agent: u.Name, gold: gold, jobExp: jobExp, end: end, saleTown: saleTown})
		if len(r.hiresOfLocked(u.Division, player)) == 0 {
			delete(r.leadBy, agentKey(u.Division, player))
			delete(r.partyOrder, agentKey(u.Division, player))
		}
	}
}

/*
================
DismissHires

!dismiss: the hirer ends every hire now (Traders return the goods' cost).
================
*/
func (r *Runtime) dismissLocked(division, player string, nowMs int64) string {
	units := r.hiresOfLocked(division, player)
	if len(units) == 0 {
		return "You have no hired caravan agents."
	}
	r.endHireLocked(units, HireAborted, nowMs)
	return fmt.Sprintf("Dismissed %d hired caravan agents.", len(units))
}

/*
================
flushOutbox

Fires queued payouts, hire ends and announcements after the lock.
================
*/
func (r *Runtime) flushOutbox(division string) {
	r.mu.Lock()
	items := r.outbox
	r.outbox = nil
	r.mu.Unlock()
	for _, item := range items {
		if item.chat {
			if r.hooks.OnAgentChat != nil {
				r.hooks.OnAgentChat(division, item.agent, item.regionID, item.text)
			}
			continue
		}
		if item.notice {
			if r.hooks.OnHireNotice != nil {
				r.hooks.OnHireNotice(division, item.player, item.text)
			}
			continue
		}
		if item.contract {
			if r.hooks.OnContractFormed != nil {
				r.hooks.OnContractFormed(division, item.player, item.agent)
			}
			continue
		}
		if item.saleTown != "" {
			if r.hooks.CargoSaleReward != nil {
				// The goods sell for gold and Job EXP as a player's would at that shop.
				if sale, exp, ok := r.hooks.CargoSaleReward(division, item.agent, item.saleTown); ok {
					item.gold, item.jobExp = sale, exp
				}
			} else if r.hooks.CargoSale != nil {
				// Fallback when only CargoSale is wired in tests.
				if sale, ok := r.hooks.CargoSale(division, item.agent, item.saleTown); ok {
					item.gold = sale
				}
			}
		}
		if item.gold > 0 && r.hooks.OnHirePayout != nil {
			r.hooks.OnHirePayout(division, item.player, item.gold)
		}
		if item.jobExp > 0 && r.hooks.OnHireJobExp != nil {
			r.hooks.OnHireJobExp(division, item.player, item.jobExp)
		}
		if r.hooks.OnHireEnded != nil {
			r.hooks.OnHireEnded(division, item.player, item.agent, item.end, item.gold)
		}
	}
}

/*
================
StarGoods

What goods rated stars cost on the agent's transport: the world's own
pricing (WorldHooks.StarGoods, as a player's load is rated), else the
flat GoodsForStars. Called outside the lock.
================
*/
func (r *Runtime) StarGoods(division, agentName string, stars uint8) int64 {
	if r.hooks.StarGoods != nil {
		if gold := r.hooks.StarGoods(division, agentName, stars); gold > 0 {
			return gold
		}
	}
	return GoodsForStars(stars)
}

/*
================
DebugHires

!caravandebug (GM): each of player's hires as one line - state, last
decision, whom it follows, route progress, and how far the hirer and the
other hired Traders are. Lines stay under the client's chat limit.
================
*/
func (r *Runtime) DebugHires(division, player string) string {
	division = strings.TrimSpace(division)
	var at Waypoint
	hirerKnown := false
	if r.hooks.Player != nil {
		if p, ok := r.hooks.Player(division, player); ok {
			at, hirerKnown = p.At, true
		}
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	units := r.hiresOfLocked(division, player)
	if len(units) == 0 {
		return "You have no hired caravan agents."
	}
	var lines []string
	for _, u := range units {
		hirer := -1.0
		if hirerKnown {
			hirer = WaypointDistance(position(u), at) / UnitsPerMeter
		}
		far := 0.0
		for _, o := range units {
			if o != u && o.Role == RoleTrader {
				far = max(far, WaypointDistance(position(u), position(o))/UnitsPerMeter)
			}
		}
		lead := u.EscortingTrader
		if lead == "" {
			lead = "-"
		}
		lines = append(lines, fmt.Sprintf("%s %s %s f:%s r:%d/%d h:%.0fm t:%.0fm",
			DisplayName(u.Name), u.State, u.lastAction, DisplayName(lead), u.WaypointIndex, len(u.Route), hirer, far))
	}
	return strings.Join(lines, "\n")
}
