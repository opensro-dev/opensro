/*
===========================================================================

scheduler.go - Active trade-run rotation, town staging, and distress aid

Maintains a living balance of AI Caravan & Thief agents across Jangan,
Donwhang, and Hotan:
  - Targets at least MinActiveTradeRuns (2) available AI Traders on
    the highway while the remaining Traders hang around town
    resting or recruiting escorts.
  - Keeps town-staged AI Hunters available for hire until contracted or
    called away by an emergency.
  - Broadcasts Caravan Distress Calls when a Trader is ambushed so nearby or
    standby AI Hunters and fellow Traders rally to help defend them.

===========================================================================
*/
package caravanai

import (
	"fmt"
	"math"
	"math/rand/v2"
	"sort"
	"strings"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	worldgeom "opensro.online/server/internal/game/world"
)

/*
================================================================================
Scheduling constants and DistressCall state
================================================================================
*/

const (
	lightEscortLimit = 1

	// MinActiveTradeRuns is the minimum number of AI Traders that must be
	// actively running a caravan on the highway at any point in time.
	MinActiveTradeRuns = 2

	// TownRestDurationMs is how long an AI Trader hangs around town after
	// completing a delivery (or respawning) before voluntarily departing
	// again, even when filling a shortage.
	TownRestDurationMs int64 = 30_000

	// DistressWindowMs is how long an ambushed Trader's distress beacon
	// stays active for Hunters and fellow Traders to rally to their aid.
	DistressWindowMs int64 = 25_000
)

// DistressCall represents an active cry for help from an ambushed Trader.
type DistressCall struct {
	Division     string
	TraderName   string
	AttackerName string
	// AttackerShown is how agents say the attacker (spokenNameLocked).
	AttackerShown string
	RegionID      uint16
	X             float32
	Z             float32
	StartedAtMs   int64
	ExpiresAtMs   int64
	// Hunter marks a Hunter's own call for help: only Hunters answer it;
	// Escorting is the Trader that Hunter guards.
	Hunter    bool
	Escorting string
}

// hunterHelpPercent is the HP below which a Hunter under attack calls the
// other Hunters around for help.
const hunterHelpPercent = 50

/*
==================
callHuntersLocked

A Hunter under attack and below half HP calls the Hunters within reach,
as a Thief rallies its gang: one chat line, and a distress call only
Hunters answer. A Trader's own call is never replaced.
==================
*/
func (r *Runtime) callHuntersLocked(division string, hunter *AgentUnit, attackerName string, nowMs int64) {
	if hunter.Role != RoleHunter || hunter.HiredBy != "" || hunter.HP <= 0 || percentOf(hunter.HP, hunter.MaxHP) >= hunterHelpPercent {
		return
	}
	div := strings.TrimSpace(division)
	if call, ok := r.distress[div]; ok && nowMs < call.ExpiresAtMs && (!call.Hunter || strings.EqualFold(call.TraderName, hunter.Name)) {
		return
	}
	if r.distress == nil {
		r.distress = make(map[string]DistressCall)
	}
	r.distress[div] = DistressCall{
		Division: div, TraderName: hunter.Name, AttackerName: strings.TrimSpace(attackerName),
		AttackerShown: r.distressAttackerShownLocked(div, strings.TrimSpace(attackerName)),
		RegionID:      hunter.RegionID, X: hunter.X, Z: hunter.Z,
		StartedAtMs: nowMs, ExpiresAtMs: nowMs + DistressWindowMs, Hunter: true, Escorting: hunter.EscortingTrader,
	}
	who := r.distress[div].attackerSpoken()
	if who == "" {
		who = "a thief"
	}
	r.outbox = append(r.outbox, outboxItem{chat: true, agent: hunter.Name, regionID: hunter.RegionID,
		text: fmt.Sprintf("Hunters, to me! %s has me cornered!", who)})
}

/*
==================
raiseDistressLocked

Records or refreshes an active distress beacon for division when traderUnit is
attacked by attackerName. Caller holds r.mu.
==================
*/
func (r *Runtime) raiseDistressLocked(
	division string,
	traderUnit *AgentUnit,
	attackerName string,
	nowMs int64,
) {
	if traderUnit == nil || traderUnit.Role != RoleTrader {
		return
	}
	if r.distress == nil {
		r.distress = make(map[string]DistressCall)
	}
	div := strings.TrimSpace(division)
	r.distress[div] = DistressCall{
		Division:      div,
		TraderName:    traderUnit.Name,
		AttackerName:  strings.TrimSpace(attackerName),
		AttackerShown: r.distressAttackerShownLocked(div, strings.TrimSpace(attackerName)),
		RegionID:      traderUnit.RegionID,
		X:             traderUnit.X,
		Z:             traderUnit.Z,
		StartedAtMs:   nowMs,
		ExpiresAtMs:   nowMs + DistressWindowMs,
	}
}

/*
==================
activeDistressForLocked

Returns the active DistressCall for division if one exists at nowMs and was
not raised by unit itself. Caller holds r.mu.
==================
*/
func (r *Runtime) activeDistressForLocked(
	division string,
	unit *AgentUnit,
	nowMs int64,
) *DistressCall {
	if r.distress == nil || unit == nil || unit.Role == RoleThief {
		return nil
	}
	div := strings.TrimSpace(division)
	call, ok := r.distress[div]
	if !ok {
		return nil
	}
	if nowMs >= call.ExpiresAtMs {
		delete(r.distress, div)
		return nil
	}
	if strings.EqualFold(call.TraderName, unit.Name) {
		return nil
	}
	if call.Hunter && unit.Role != RoleHunter {
		return nil
	}
	// An escort answers its own Trader's call, or a fellow guard's of the
	// same caravan.
	callFor := call.TraderName
	if call.Hunter {
		callFor = call.Escorting
	}
	if unit.EscortingTrader != "" && !strings.EqualFold(unit.EscortingTrader, callFor) {
		return nil
	}
	// Town agents stay hireable, hired agents stay with their hirer, and only
	// agents within reach answer.
	if (unit.EscortingTrader == "" && (unit.HiredBy != "" || unit.State == StateIdleInTown || unit.State == StateRecruiting)) ||
		WaypointDistance(position(unit), Waypoint{RegionID: call.RegionID, X: call.X, Z: call.Z}) > distressAnswerRadius {
		return nil
	}
	// Cornered or parleying traders cannot abandon their own survival to reinforce.
	if unit.Role == RoleTrader && (unit.UnderAttack || unit.State == StateParleying || percentOf(unit.HP, unit.MaxHP) < 60) {
		return nil
	}
	cp := call
	return &cp
}

func isActiveTradeRunState(state AgentState) bool {
	switch state {
	case StateTraveling, StateInCombat, StateParleying, StateReinforcing:
		return true
	default:
		return false
	}
}

/*
==================
dispatchTraderLocked

Dispatches a town Trader and returns the total of new and returning escorts.
Caller holds r.mu.
==================
*/
func (r *Runtime) dispatchTraderLocked(unit *AgentUnit, kind RunKind, guards []*AgentUnit, nowMs int64) int {
	if unit.CargoStacks <= 0 || kind == RunGrand {
		unit.CargoStacks = 10
	}
	unit.RunKind = kind
	unit.lastFerry = Waypoint{}
	if unit.standingCargoStars != 0 {
		unit.CargoStars = unit.standingCargoStars
	}
	switch kind {
	case RunLight:
		unit.CargoStars = min(unit.CargoStars, 2)
	case RunGrand:
		unit.CargoStars = grandCaravanCargoStars
	}
	unit.AvailableForHire = false
	unit.HP = unit.MaxHP
	unit.MP = unit.MaxMP
	unit.PotionCharges = defaultPotionCharges(unit.Role)
	unit.transportHPPercent = FullHPPercent
	unit.UnderAttack = false
	unit.ReinforcingTrader = ""
	unit.State = StateTraveling
	unit.TownDepartAtMs = 0
	unit.Route = r.route(unit)
	unit.WaypointIndex = 0
	// Returning dedicated hunters and fresh recruits share one limit.
	// Grand caravans use their own formation in grand.go.
	limit := maxStandingEscorts
	if kind == RunLight {
		limit = lightEscortLimit
	}
	if kind != RunGrand {
		guards = guards[:min(len(guards), limit)]
	}
	for _, guard := range guards {
		r.assignEscortLocked(guard, unit, kind)
	}
	assigned := len(guards)
	for _, other := range r.agents[unit.Division] {
		if other.Role != RoleHunter || !strings.EqualFold(other.DedicatedEscortFor, unit.Name) {
			continue
		}
		if other.State != StateIdleInTown && other.State != StateRecruiting {
			continue
		}
		if _, contracted := r.contracts.ActiveContractFor(unit.Division, other.Name); contracted {
			continue
		}
		if other.HiredBy != "" || other.DeadUntilMs > 0 || other.HP <= 0 {
			continue
		}
		if kind != RunGrand && assigned >= limit {
			r.releaseLocked(other, nowMs, false)
			continue
		}
		assigned++
		other.RunKind = kind
		other.HP = other.MaxHP
		other.MP = other.MaxMP
		other.PotionCharges = defaultPotionCharges(other.Role)
		other.transportHPPercent = FullHPPercent
		other.UnderAttack = false
		other.AvailableForHire = false
		other.EscortingTrader = unit.Name
		other.ReinforcingTrader = ""
		other.OriginTown, other.DestTown = unit.OriginTown, unit.DestTown
		other.RegionID, other.X, other.Y, other.Z = unit.RegionID, unit.X, unit.Y, unit.Z
		other.TownDepartAtMs = 0
		other.State = StateTraveling
	}
	unit.LastSpokenLine = fmt.Sprintf(
		"Departing %s with a %d-star caravan bound for %s!",
		unit.OriginTown, unit.CargoStars, unit.DestTown,
	)
	unit.LastSpokeAtMs = nowMs
	return assigned
}

/*
==================
stepReinforcementLocked

Moves a reinforcing Hunter or fellow Trader toward the ambushed Trader's
distress coordinates, switching into combat against the attacker on arrival.
Caller holds r.mu.
==================
*/
func (r *Runtime) stepReinforcementLocked(unit *AgentUnit, call *DistressCall) {
	if unit == nil || call == nil {
		return
	}
	unit.State = StateReinforcing
	unit.AvailableForHire = false
	unit.ReinforcingTrader = call.TraderName
	r.moveLocked(unit, Waypoint{
		RegionID: call.RegionID,
		X:        call.X,
		Z:        call.Z,
	}, stepDistanceFor(unit))
	unit.LastAttacker = call.AttackerName
	if WaypointDistance(Waypoint{RegionID: unit.RegionID, X: unit.X, Z: unit.Z}, Waypoint{RegionID: call.RegionID, X: call.X, Z: call.Z}) <= 20 {
		unit.State = StateInCombat
	}
}

// playerCommandCooldownMs spaces one player's answered caravan chat
// commands: at most one answer per player per window, the excess is
// consumed silently.
const playerCommandCooldownMs int64 = 5_000

// playerCommands are the chat words HandlePlayerCommand answers; any
// other line stays ordinary chat.
var playerCommands = map[string]bool{
	"!leed": true, "!lead": true, "!dismiss": true, "!caravans": true, "!caravan": true,
	"!accept": true, "!hire": true, "!memory": true, "!attack": true,
}

/*
==================
HandlePlayerCommand

HandlePlayerCommand parses interactive player chat commands directed at AI
caravan agents:
  - "!caravans"                 (Lists active trade runs, town-staged traders, and hireable/reinforcing hunters)
  - "!accept [TraderAgentName]" (Hunter player accepts an AI Trader escort run)
  - "!hire [AgentName]"         (Hires an idle agent for one trade run; without a name lists them)
  - "!leed"                     (Toggles the hirer leading its hired Traders; the party board's Lead badges pick anyone)
  - "!dismiss"                  (Ends every hire of the player now)
  - "!attack"                   (Answers how to fight: chat never deals damage)
  - "!memory [AgentName]"       (Inspects how an AI agent remembers the player)

Answers are rate-limited per player (claimCommandSlot, from main's slice
4): inside playerCommandCooldownMs the command is consumed with an empty
reply, so a flood can neither make the agents spam nor reach the room
as ordinary chat. Unrecognized text is not handled and stays chat.
==================
*/
func (r *Runtime) HandlePlayerCommand(
	division, playerName string,
	playerJob uint8,
	rawText string,
	nowMs int64,
) (reply string, handled bool) {
	fields := strings.Fields(strings.TrimSpace(rawText))
	if len(fields) == 0 {
		return "", false
	}
	cmd := strings.ToLower(fields[0])
	if !playerCommands[cmd] {
		return "", false
	}
	division = strings.TrimSpace(division)
	if !r.claimCommandSlot(division, playerName, nowMs) {
		return "", true
	}
	r.ensureDivisionRosterLoaded(division)
	defer r.flushOutbox(division)

	switch cmd {
	case "!leed", "!lead":
		r.mu.Lock()
		defer r.mu.Unlock()
		return r.toggleLeadLocked(division, playerName), true

	case "!dismiss":
		r.mu.Lock()
		defer r.mu.Unlock()
		return r.dismissLocked(division, playerName, nowMs), true

	case "!caravans", "!caravan":
		r.mu.Lock()
		r.scheduleRunsLocked(division, nowMs)
		roster := cloneUnits(r.agents[strings.TrimSpace(division)])
		r.mu.Unlock()
		var lines []string
		for _, u := range roster {
			lines = append(lines, formatAgentRosterStatus(u))
		}
		return strings.Join(lines, "\n"), true

	case "!accept":
		targetAgent := "[AI]Trader_Jin"
		if len(fields) >= 2 {
			targetAgent = fields[1]
		}
		if playerJob != domain.JobHunter {
			return "Only Hunter guild members can accept a caravan escort contract.", true
		}
		r.mu.Lock()
		unit := r.findAgentLocked(division, targetAgent)
		if unit == nil || unit.Role != RoleTrader {
			r.mu.Unlock()
			return fmt.Sprintf("No AI Trader named %s is recruiting here.", targetAgent), true
		}
		if !r.commandNearLocked(unit, division, playerName) || !hireable(unit) {
			r.mu.Unlock()
			return "Meet a recruiting Trader in town to accept an escort.", true
		}
		// The daily cap is asked before a contract binds, so a capped
		// Hunter is told now rather than finishing a run unpaid.
		if r.contracts.PaidEscortsToday(division, playerName, nowMs) >= MaxPaidEscortsPerDay {
			r.mu.Unlock()
			return fmt.Sprintf("You have received today's %d caravan escort rewards.", MaxPaidEscortsPerDay), true
		}
		contract, bound := r.contracts.BindAITraderEscort(division, unit.Name, playerName, unit.OriginTown, unit.DestTown, unit.CargoStars, nowMs)
		if !bound {
			r.mu.Unlock()
			return "You or that Trader already have a contract.", true
		}
		r.dispatchTraderLocked(unit, RunEscorted, nil, nowMs)
		agentName := unit.Name
		r.mu.Unlock()
		if r.hooks.OnContractFormed != nil {
			r.hooks.OnContractFormed(division, playerName, agentName)
		}
		return FormatContractReply(contract), true

	case "!hire":
		if len(fields) < 2 {
			var names []string
			for _, offer := range r.HireOffers(division, playerJob) {
				label := offer.Name
				if HasSunGear(offer.Name) {
					label += " (Sun, 2x fee)"
				}
				names = append(names, label)
			}
			if len(names) == 0 {
				return "Nobody you can hire is free right now. Talk to a specialty shop to hire caravan help.", true
			}
			return "Hire with !hire <name>: " + strings.Join(names, ", "), true
		}
		return r.HireAgent(division, playerName, playerJob, fields[1], nowMs), true

	case "!memory":
		targetAgent := "[AI]Trader_Jin"
		if len(fields) >= 2 {
			targetAgent = fields[1]
		}
		row, ok := r.memories.Relationship(division, targetAgent, playerName)
		if !ok {
			return fmt.Sprintf("%s has no recorded history with %s yet (Trust: 0).", targetAgent, playerName), true
		}
		return fmt.Sprintf(
			"%s's memory of %s -> Trust: %d, Kills: %d, Deaths: %d, Gold Stolen: %d (%s)",
			row.AgentName, row.PlayerName, row.TrustScore, row.Kills, row.Deaths, row.GoldStolen, row.LastNote,
		), true

	case "!attack":
		return "Use your weapon or skills against an opposing job outside town.", true

	default:
		return "", false
	}
}

/*
==================
claimCommandSlot

The command rate limit: true when the player may be answered now (and
stamps the slot); false means the caller consumes the line silently.
Refusals are answers too and cost the slot.
==================
*/
func (r *Runtime) claimCommandSlot(division, playerName string, nowMs int64) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.lastCommandAt == nil {
		r.lastCommandAt = make(map[string]int64)
	}
	key := division + "\x00" + strings.ToLower(playerName)
	if last, seen := r.lastCommandAt[key]; seen && nowMs-last < playerCommandCooldownMs {
		return false
	}
	r.lastCommandAt[key] = nowMs
	return true
}

func formatAgentRosterStatus(u *AgentUnit) string {
	duty := string(u.State)
	if u.Role == RoleHunter {
		if u.State == StateReinforcing && u.ReinforcingTrader != "" {
			duty = fmt.Sprintf("REINFORCING(%s)", u.ReinforcingTrader)
		} else if u.EscortingTrader != "" {
			duty = fmt.Sprintf("ESCORTING(%s)", u.EscortingTrader)
		} else if u.AvailableForHire {
			duty = fmt.Sprintf("%s/AVAILABLE_FOR_HIRE", u.State)
		}
	} else if u.Role == RoleTrader && u.State == StateReinforcing && u.ReinforcingTrader != "" {
		duty = fmt.Sprintf("REINFORCING(%s)", u.ReinforcingTrader)
	}
	if u.HiredBy != "" {
		duty = fmt.Sprintf("HIRED(%s)", u.HiredBy)
	} else if u.RunKind != RunNone {
		duty = fmt.Sprintf("%s/%s", duty, strings.ToUpper(string(u.RunKind)))
	}
	if u.Role == RoleTrader {
		return fmt.Sprintf(
			"%s [%s/%s] HP:%d/%d Cargo:%d-star(%d stacks) Route:%s->%s Region:%d",
			u.Name, duty, u.Personality, u.HP, u.MaxHP, u.CargoStars, u.CargoStacks, u.OriginTown, u.DestTown, u.RegionID,
		)
	}
	return fmt.Sprintf(
		"%s [%s/%s] HP:%d/%d Route:%s->%s Region:%d",
		u.Name, duty, u.Personality, u.HP, u.MaxHP, u.OriginTown, u.DestTown, u.RegionID,
	)
}

/*
================
eligibleTraderLocked

Choose a rested trader for either route. Prefer an unrobbed trader to one
still recovering. Use the oldest cooldown only when below minimum traffic.
================
*/
func (r *Runtime) eligibleTraderLocked(division string, nowMs int64, light, allowRecovery bool) *AgentUnit {
	var best *AgentUnit
	for _, u := range r.agents[division] {
		if u.Role != RoleTrader || !hireable(u) || nowMs < u.TownDepartAtMs {
			continue
		}
		if nowMs < u.CooldownUntilMs {
			if allowRecovery && (best == nil || u.CooldownUntilMs < best.CooldownUntilMs) {
				best = u
			}
			continue
		}
		if best == nil || nowMs < best.CooldownUntilMs {
			best = u
			continue
		}
		// Preferences decide priority, never eligibility.
		preferred := (u.escortPreference <= 1) == light
		bestPreferred := (best.escortPreference <= 1) == light
		if (preferred && !bestPreferred) || (preferred == bestPreferred && u.TownDepartAtMs < best.TownDepartAtMs) {
			best = u
		}
	}
	return best
}

func (r *Runtime) assignedEscortCountLocked(trader *AgentUnit) int {
	n := 0
	for _, u := range r.agents[trader.Division] {
		if u.Role == RoleHunter && u.DedicatedEscortFor == trader.Name {
			n++
		}
	}
	return n
}

/*
================
pickEscortsLocked

Idle Hunters for a Trader's run, the ones in its town first.
================
*/
func (r *Runtime) pickEscortsLocked(trader *AgentUnit, n int) []*AgentUnit {
	var pool []*AgentUnit
	for _, u := range r.agents[trader.Division] {
		if u.Role == RoleHunter && hireable(u) {
			pool = append(pool, u)
		}
	}
	at := position(trader)
	sort.SliceStable(pool, func(i, j int) bool {
		return WaypointDistance(position(pool[i]), at) < WaypointDistance(position(pool[j]), at)
	})
	return pool[:min(n, len(pool))]
}

/*
================
assignEscortLocked
================
*/
func (r *Runtime) assignEscortLocked(guard, leader *AgentUnit, kind RunKind) {
	guard.HP, guard.MP = guard.MaxHP, guard.MaxMP
	guard.PotionCharges = defaultPotionCharges(guard.Role)
	guard.transportHPPercent = FullHPPercent
	guard.UnderAttack, guard.AvailableForHire = false, false
	guard.EscortingTrader, guard.DedicatedEscortFor, guard.ReinforcingTrader = leader.Name, leader.Name, ""
	guard.RunKind, guard.State, guard.TownDepartAtMs = kind, StateTraveling, 0
	guard.OriginTown, guard.DestTown = leader.OriginTown, leader.DestTown
	guard.Route, guard.WaypointIndex = nil, 0
	guard.catchingUp, guard.combatRejoining, guard.roamAtMs = false, false, 0
	guard.lastFerry = Waypoint{}
	if WaypointDistance(position(guard), position(leader)) > 300 {
		tp := offsetPoint(position(leader), 12, 12)
		guard.pendingTeleport = &tp
	}
}

/*
================
scheduleRunsLocked

Dispatches light and regular caravans with at least one hunter each.
Also runs the grand caravan clock.
Caller holds r.mu.
================
*/
func (r *Runtime) scheduleRunsLocked(division string, nowMs int64) {
	if r.manualRuns || (nowMs != 0 && r.scheduledAtMs[division] == nowMs) {
		return
	}
	r.scheduledAtMs[division] = nowMs
	r.grandCaravanLocked(division, nowMs)
	const target = StandingLightRuns + StandingEscortedRuns
	active, light, free := 0, 0, 0
	for _, u := range r.agents[division] {
		if u.Role == RoleHunter && hireable(u) {
			free++
		}
		if u.Role != RoleTrader || u.HiredBy != "" || u.HP <= 0 || u.RespawnPending || !isActiveTradeRunState(u.State) {
			continue
		}
		if u.RunKind == RunLight || u.RunKind == RunEscorted {
			active++
			if u.RunKind == RunLight {
				light++
			}
		}
	}
	// Assign escorts only at departure. Replacing the last fallen guard
	// here teleports a rested hunter from town into an ongoing fight.
	// Existing escorts keep their normal resurrection and return rules.
	for active < target && free > 0 {
		trader := r.eligibleTraderLocked(division, nowMs, light < StandingLightRuns, active < MinActiveTradeRuns)
		if trader == nil {
			break
		}
		kind, wanted := RunEscorted, trader.escortPreference
		if light < StandingLightRuns && (wanted <= lightEscortLimit || active-light >= StandingEscortedRuns) {
			kind, wanted = RunLight, lightEscortLimit
			light++
		} else if wanted == 0 {
			wanted = EscortsPerRun
		}
		// Reserve one hunter per remaining slot before allocating additional guards.
		wanted = min(wanted, maxStandingEscorts, max(1, free-(target-active-1)))
		guards := r.pickEscortsLocked(trader, wanted)
		recovering := trader.CooldownUntilMs > nowMs
		trader.CooldownUntilMs = 0
		assigned := r.dispatchTraderLocked(trader, kind, guards, nowMs)
		free -= len(guards)
		active++
		log.WithFields(log.Fields{
			"trader": trader.Name, "from": trader.OriginTown, "to": trader.DestTown,
			"stars": trader.CargoStars, "hunters": assigned, "fresh_hunters": len(guards),
			"active": active, "early_return": recovering,
		}).Info("caravan-ai: trade departed")
	}
	// Killed highway Thieves are replaced by rested town Thieves.
	// Also recover any un-hired Thief stranded in Thief Den with a stale travel/vengeance state.
	patrols := 0
	var spare []*AgentUnit
	for _, u := range r.agents[division] {
		if u.Role != RoleThief || u.HiredBy != "" {
			continue
		}
		if place, inPlace := r.placeAtLocked(position(u)); inPlace && place == TownThiefDen && !u.IsDead(nowMs) && !u.RespawnPending {
			if u.RunKind == RunVengeance && u.EscortingTrader != "" {
				leader := r.findAgentLocked(division, u.EscortingTrader)
				if leader == nil || leader.RunKind != RunVengeance || leader.IsDead(nowMs) {
					r.releaseLocked(u, nowMs, false)
				}
			} else if u.State != StateIdleInTown && u.RunKind == RunNone {
				if start, _, ok := thiefRouteBounds(u.Route); ok && u.OriginTown != TownThiefDen {
					u.WaypointIndex = start
					u.place(u.Route[start], nowMs)
					u.pendingTeleport = nil
				} else {
					r.releaseLocked(u, nowMs, false)
				}
			}
		}
		if hireable(u) {
			if nowMs >= u.TownDepartAtMs {
				spare = append(spare, u)
			}
		} else if u.State != StateIdleInTown && !u.IsDead(nowMs) {
			patrols++
		}
	}
	for ; patrols < rosterHighwayThieves && len(spare) > 0; patrols++ {
		// A replacement spawns at a city's outer gate road and walks down the highway.
		thief := spare[0]
		spare = spare[1:]
		from := rosterTowns[rand.IntN(len(rosterTowns))]
		thief.OriginTown, thief.DestTown = from, nextTown(from)
		thief.State, thief.AvailableForHire = StateTraveling, false
		thief.Route, thief.WaypointIndex = r.route(thief), 0
		if start, _, ok := thiefRouteBounds(thief.Route); ok {
			thief.WaypointIndex = start
			thief.place(thief.Route[start], nowMs)
			thief.pendingTeleport = nil
		}
	}
}

/*
================
scenicRoute

Light caravans leave the beaten track: each long open leg bends through a
point 60-150m off the road, so they are harder to find.
================
*/
func scenicRoute(points []Waypoint) []Waypoint {
	if len(points) < 2 {
		return points
	}
	out := []Waypoint{points[0]}
	for i := 1; i < len(points); i++ {
		a, b := points[i-1], points[i]
		if b.FerryTargetID == 0 && a.Town == "" && b.Town == "" && !a.SafeZone && !b.SafeZone && !a.RoadBend && !b.RoadBend {
			dx, dz := worldgeom.Delta(worldgeom.RegionXZ{RegionID: a.RegionID, X: float64(a.X), Z: float64(a.Z)}, worldgeom.RegionXZ{RegionID: b.RegionID, X: float64(b.X), Z: float64(b.Z)})
			if leg := math.Hypot(dx, dz); leg >= scenicDetourMinLeg {
				side := 600 + rand.Float64()*900
				if rand.IntN(2) == 0 {
					side = -side
				}
				bend := offsetPoint(a, dx/2-dz/leg*side, dz/2+dx/leg*side)
				bend.Y, bend.Name, bend.Scenic = (a.Y+b.Y)/2, "back road", true
				out = append(out, bend)
			}
		}
		out = append(out, b)
	}
	return out
}
