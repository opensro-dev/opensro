/*
===========================================================================

attack.go - a player or monster strike on an AI agent

Records the damage, raises distress and Hunter calls, and starts the
agent's death when the combat authority judged the strike fatal.

===========================================================================
*/
package caravanai

import (
	"strings"

	"opensro.online/server/internal/domain"
)

/*
==================
RecordPlayerAttack

RecordPlayerAttack applies damage from attackerPlayerName onto agentName. If
agentName was inside an active parley truce window, the attack immediately
triggers a -100 Betrayal Vendetta. If the blow defeats the agent, robbery and
route danger heat are recorded in the persistent MemoryBook.
==================
*/
func (r *Runtime) RecordPlayerAttack(
	division, agentName, attackerPlayerName string,
	damage int,
	nowMs int64,
) (betrayedParley bool, defeated bool, memRow domain.CaravanAgentMemoryRow) {
	return r.recordAttack(division, agentName, attackerPlayerName, damage, nil, nowMs)
}

/*
==================
RecordPlayerStrike

RecordPlayerAttack for a strike the combat authority judged: the agent dies
exactly when the strike was fatal. Its own HP copy can lag heals and
regeneration, so a non-fatal strike leaves it at least 1 HP rather than
starting a death the world never had.
==================
*/
func (r *Runtime) RecordPlayerStrike(
	division, agentName, attackerPlayerName string,
	damage int,
	fatal bool,
	nowMs int64,
) (betrayedParley bool, defeated bool, memRow domain.CaravanAgentMemoryRow) {
	return r.recordAttack(division, agentName, attackerPlayerName, damage, &fatal, nowMs)
}

func (r *Runtime) recordAttack(
	division, agentName, attackerPlayerName string,
	damage int,
	fatal *bool,
	nowMs int64,
) (betrayedParley bool, defeated bool, memRow domain.CaravanAgentMemoryRow) {
	r.ensureDivisionRosterLoaded(division)
	if _, row, betrayed := r.parleys.OnDamageDuringParley(division, agentName, attackerPlayerName, nowMs, r.memories); betrayed {
		betrayedParley = true
		memRow = row
	}

	defeated, stolenGold, regionID := r.applyAgentHit(division, agentName, attackerPlayerName, damage, fatal, nowMs)

	if defeated {
		memRow = r.memories.RecordRobberyOrKill(division, agentName, attackerPlayerName, stolenGold, regionID, "", nowMs)
	}
	return betrayedParley, defeated, memRow
}

/*
================
applyAgentHit

Distress calls can invoke world hooks. Release the roster on every exit,
including a panic recovered by the ticker. Keep memory writes outside.
================
*/
func (r *Runtime) applyAgentHit(division, agentName, attackerPlayerName string, damage int, fatal *bool, nowMs int64) (defeated bool, stolenGold int64, regionID uint16) {
	r.mu.Lock()
	defer r.mu.Unlock()
	unit := r.findAgentLocked(division, agentName)
	if unit == nil || unit.DeadUntilMs > 0 {
		return false, 0, 0
	}
	unit.UnderAttack = true
	unit.LastAttacker = attackerPlayerName
	unit.lastAttackedAtMs = nowMs
	if damage > 0 {
		unit.HP -= damage
	}
	if fatal != nil {
		if *fatal {
			unit.HP = 0
		} else if unit.HP <= 0 {
			unit.HP = 1
		}
	}
	if unit.Role == RoleTrader && unit.HP > 0 {
		r.raiseDistressLocked(division, unit, attackerPlayerName, nowMs)
	}
	r.callHuntersLocked(division, unit, attackerPlayerName, nowMs)
	regionID = unit.RegionID
	if unit.HP <= 0 {
		defeated = true
		stolenGold = r.beginDeathLocked(unit, attackerPlayerName, nowMs)
	}
	return defeated, stolenGold, regionID
}

// caravanAttackerFreshMs is how long an attacker that struck a Trader, its
// transport, or one of its escorting Hunters remains flagged as actively
// attacking the caravan for Hunter target prioritization.
const caravanAttackerFreshMs int64 = 15_000

/*
================
isAttackingCaravanLocked

Reports whether observed player p is a Thief actively attacking unit, unit's
escorted caravan, a fellow guard of the same caravan, or an active distress call.
================
*/
func (r *Runtime) isAttackingCaravanLocked(division string, unit *AgentUnit, p ObservedPlayer, nowMs int64) bool {
	if p.AttackingCaravan {
		return true
	}
	if p.JobType != domain.JobThief || p.Name == "" {
		return false
	}
	freshHit := func(victim *AgentUnit) bool {
		return victim != nil && strings.EqualFold(victim.LastAttacker, p.Name) &&
			(victim.UnderAttack || (victim.lastAttackedAtMs > 0 && nowMs-victim.lastAttackedAtMs <= caravanAttackerFreshMs))
	}
	if freshHit(unit) {
		return true
	}
	if unit.EscortingTrader != "" {
		if leader := r.findAgentLocked(division, unit.EscortingTrader); freshHit(leader) {
			return true
		}
		for _, other := range r.agents[division] {
			if other != unit && strings.EqualFold(other.EscortingTrader, unit.EscortingTrader) && freshHit(other) {
				return true
			}
		}
	}
	if call, ok := r.distress[strings.TrimSpace(division)]; ok && nowMs < call.ExpiresAtMs && strings.EqualFold(call.AttackerName, p.Name) {
		if unit.EscortingTrader == "" || strings.EqualFold(call.TraderName, unit.EscortingTrader) || strings.EqualFold(call.Escorting, unit.EscortingTrader) {
			return true
		}
	}
	return false
}
