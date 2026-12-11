/*
===========================================================================

hiretime.go - hire duration warnings, expiry rules, and renewals (port-only)

Traders and Hunters always complete an active trade run before leaving the
party, even when the run exceeds HireDurationMs (1 hour). Thieves leave
immediately when their hire expires unless they are teleporting with the
Bandit Den Return Scroll (or holding Bandit-teleported loot in the Thief Den),
in which case they wait in the Thief Den for their owner to arrive and settle
the sale, capped at ThiefDenMaxWaitMs (30 minutes).

===========================================================================
*/
package caravanai

import (
	"fmt"
	"strings"
)

// ThiefDenMaxWaitMs caps how long an expired hired Thief waits in the Thief
// Den with Bandit-teleported loot for its owner to enter the Den.
const ThiefDenMaxWaitMs int64 = 30 * 60_000

/*
================
superviseHireTimeLocked

Enforces hire warnings, trade-run completion, and expiry for hired Hunters
and Thieves. Called only for non-Trader hires (Traders run until they sell at
their destination specialty shop). Returns true when the hire ended.
================
*/
func (r *Runtime) superviseHireTimeLocked(unit *AgentUnit, p PlayerPosition, nowMs int64) bool {
	expires := unit.HiredAtMs + HireDurationMs
	if nowMs >= expires-HireWarnMs && nowMs < expires && !unit.expiryWarned {
		unit.expiryWarned = true
		where := "a specialty shop"
		if unit.Role == RoleThief {
			where = "the Thief Den"
		}
		r.outbox = append(r.outbox, outboxItem{
			notice: true,
			player: unit.HiredBy,
			text:   fmt.Sprintf("%s's hire ends in %d minutes. Extend it at %s.", DisplayName(unit.Name), HireWarnMs/60_000, where),
		})
	}

	if unit.Role == RoleThief {
		if nowMs >= expires {
			if unit.thiefReturning {
				// Finish Bandit Den Return Scroll teleport; wait in Den after landing.
				return false
			}
			if unit.denCargo {
				waitStart := max(unit.denArrivedAtMs, expires)
				if nowMs-waitStart < ThiefDenMaxWaitMs {
					return false
				}
			}
			r.endHireLocked([]*AgentUnit{unit}, HireTimedOut, nowMs)
			return true
		}
		if unit.carriesGoods || unit.thiefReturning || unit.denCargo {
			return false
		}
		return r.superviseSoloOutRunLocked(unit, p, nowMs)
	}

	// Hunters never abandon an active trade run when the 1-hour timer expires:
	// keep escorting while any hired Trader has not yet sold or while the
	// hirer is outside town on the road.
	if len(r.hiredTradersLocked(unit.Division, unit.HiredBy)) > 0 || unit.hireDone {
		unit.hirerOutAtMs = 0
		return false
	}
	if _, hirerInTown := r.placeAtLocked(p.At); !hirerInTown {
		if unit.hirerOutAtMs == 0 {
			unit.hirerOutAtMs = nowMs
		}
		return false
	}
	out := unit.hirerOutAtMs
	unit.hirerOutAtMs = 0
	if out > 0 && nowMs-out >= HireOutRunMs {
		r.endHireLocked([]*AgentUnit{unit}, HireCompleted, nowMs)
		return true
	}
	if nowMs >= expires {
		r.endHireLocked([]*AgentUnit{unit}, HireTimedOut, nowMs)
		return true
	}
	return false
}

/*
================
superviseSoloOutRunLocked

For a pre-expiry hire with no hired Traders: ends with HireCompleted once the
hirer returns to town (or the Den) after at least HireOutRunMs out.
================
*/
func (r *Runtime) superviseSoloOutRunLocked(unit *AgentUnit, p PlayerPosition, nowMs int64) bool {
	if len(r.hiredTradersLocked(unit.Division, unit.HiredBy)) > 0 {
		unit.hirerOutAtMs = 0
		return false
	}
	if _, inTown := r.placeAtLocked(p.At); !inTown {
		if unit.hirerOutAtMs == 0 {
			unit.hirerOutAtMs = nowMs
		}
		return false
	}
	out := unit.hirerOutAtMs
	unit.hirerOutAtMs = 0
	if out > 0 && nowMs-out >= HireOutRunMs {
		r.endHireLocked([]*AgentUnit{unit}, HireCompleted, nowMs)
		return true
	}
	return false
}

/*
================
freeOfRoleLocked

How many agents of role wait free for hire at place (Thieves in the Den,
Hunters at their town).
================
*/
func (r *Runtime) freeOfRoleLocked(division string, role AgentRole, place TownID) int {
	n := 0
	for _, u := range r.agents[division] {
		if u.Role == role && hireable(u) && r.homeLocked(u) == place {
			n++
		}
	}
	return n
}

/*
================
ExtendHire

The hire window's renewal of the player's own Hunter or Thief: another
HireDurationMs for the hire fee, at a city shop (Hunters) or the Den
(Thieves), never more than HireMaxAheadMs ahead.
================
*/
func (r *Runtime) ExtendHire(division, player, agentName string, nowMs int64) string {
	division = strings.TrimSpace(division)
	if r.hooks.Player == nil {
		return "Caravan hiring is unavailable."
	}
	at, ok := r.hooks.Player(division, player)
	if !ok {
		return "Caravan help is hired in town."
	}
	r.mu.Lock()
	unit := r.findAgentLocked(division, agentName)
	if unit == nil || !strings.EqualFold(unit.HiredBy, player) || unit.Role == RoleTrader {
		r.mu.Unlock()
		return "Only your own hired Hunters and Thieves can be extended."
	}
	short := DisplayName(unit.Name)
	place, inTown := r.placeAtLocked(at.At)
	if !inTown || (unit.Role == RoleThief) != (place == TownThiefDen) {
		r.mu.Unlock()
		if unit.Role == RoleThief {
			return "Thieves' hires are extended in the Thief Den."
		}
		return "Hunters' hires are extended at a town's specialty shop."
	}
	if unit.HiredAtMs+HireDurationMs-nowMs > HireMaxAheadMs-HireDurationMs {
		r.mu.Unlock()
		return fmt.Sprintf("%s is already hired for the next %d minutes.", short, (unit.HiredAtMs+HireDurationMs-nowMs)/60_000)
	}
	r.mu.Unlock()
	if r.hooks.OnHireFee == nil || !r.hooks.OnHireFee(division, player, r.HireFee()) {
		return fmt.Sprintf("Extending %s's hire costs %s gold.", short, GoldText(r.HireFee()))
	}
	r.mu.Lock()
	unit = r.findAgentLocked(division, agentName)
	if unit == nil || !strings.EqualFold(unit.HiredBy, player) {
		r.mu.Unlock()
		if r.hooks.OnHirePayout != nil {
			r.hooks.OnHirePayout(division, player, r.HireFee())
		}
		return fmt.Sprintf("%s's hire already ended; your gold is returned.", short)
	}
	// The hour runs on from when it would have ended (or from now, if it is
	// past due): HiredAtMs carries the end, and it is persisted with the hire.
	unit.HiredAtMs = max(unit.HiredAtMs, nowMs-HireDurationMs) + HireDurationMs
	unit.expiryWarned = false
	left := (unit.HiredAtMs + HireDurationMs - nowMs) / 60_000
	r.mu.Unlock()
	return fmt.Sprintf("%s's hire is extended: %d minutes left. Paid %s gold.", short, left, GoldText(r.HireFee()))
}
