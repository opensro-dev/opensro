/*
===========================================================================

participation.go - verify real opposition before awarding wallet bonuses

===========================================================================
*/
package action

import (
	"crypto/sha256"
	"fmt"
	"strings"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/wire"
)

type duelContribution uint8

const (
	duelPassive duelContribution = iota
	duelAttack
	duelHeal
)

const (
	contestedDamage     = 5000
	contestedSalePoints = 50
)

// Each settled match or run pays once per character, including rematches.
func (rt *Runtime) payParticipation(id int64, account, opponent, source, role string, points int64, at time.Time) int64 {
	if rt.HonorAwards == nil || id <= 0 || account == "" || opponent == "" || strings.EqualFold(account, opponent) {
		return 0
	}
	// Group rematches in the private ledger without recording a rival login.
	rival := sha256.Sum256([]byte("honor-v1/" + opponent))
	ref := fmt.Sprintf("settled/%d/%s/%x", at.UnixNano(), role, rival[:16])
	result, err := rt.HonorAwards.Award(honor.Award{CharacterID: id, Source: source, Points: points, Ref: ref, Unranked: true})
	if err != nil {
		log.WithError(err).Warn("participation honor: award refused")
		return 0
	}
	return result.Granted
}

// A missed hit, an empty trader suit or an NPC ambush is not a contest.
func (rt *Runtime) contestCaravan(attacker, owner *domain.Character, damage int64) {
	if rt.JobHonor == nil || rt.HonorAwards == nil || damage <= 0 || attacker == nil || owner == nil || attacker.AccountID == owner.AccountID || enterworld.DressedJob(attacker) != domain.JobThief || enterworld.DressedJob(owner) != domain.JobTrader {
		return
	}
	rt.jobHonorRuns.mu.Lock()
	defer rt.jobHonorRuns.mu.Unlock()
	run := rt.jobHonorRuns.runs[owner.ID]
	mark, ok := rt.jobHonorRuns.marks[attacker.ID]
	if !ok || mark.trader != owner.ID || run == nil || run.victim != "" || run.paid {
		return
	}
	if run.opponent != attacker.AccountID && run.damage < contestedDamage {
		run.damage = 0
		run.opponent = attacker.AccountID
	}
	if run.opponent == attacker.AccountID {
		run.damage += damage
	}
}

// Count a landed attack once per combat round. Both teams must fight.
// The round result is collected only on a normal finish, never logout,
// leash, spectator, void or queue timeout.
func (rt *Runtime) noteDuelEffort(c, target *domain.Character, damage int64, kind duelContribution) {
	event := rt.pvpDuel
	if event == nil || damage <= 0 {
		return
	}
	event.mu.Lock()
	defer event.mu.Unlock()
	match, f := event.matchOf(c)
	other, against := event.matchOf(target)
	if match == nil || match != other || match.phase != wire.PvpDuelPhaseFight || f == against || (f.side == against.side) != (kind == duelHeal) {
		return
	}
	if kind == duelHeal {
		if against.lastHitRound != match.round {
			return
		}
		f.healing += damage
	} else {
		match.roundDamage[f.side] += uint32(damage)
		match.meterDirty = true
		if kind == duelPassive {
			return
		}
		f.lastHitRound = match.round
		f.damage += damage
	}
	if f.lastActive != match.round {
		f.activeRounds++
		f.lastActive = match.round
	}
}

/*
================
duelBonuses
================
*/
func duelBonuses(match *pvpDuelMatch, winner int) []participationBonus {
	if !match.completed || winner < 0 {
		return nil
	}
	var rivals [2]string
	seen := map[string]bool{}
	for _, f := range match.fighters {
		account := strings.ToLower(f.account)
		if f.gone || account == "" || seen[account] {
			return nil
		}
		seen[account] = true
		if f.activeRounds >= 2 && f.damage >= contestedDamage && (rivals[f.side] == "" || account < rivals[f.side]) {
			rivals[f.side] = account
		}
	}
	if rivals[0] == "" || rivals[1] == "" {
		return nil
	}
	var out []participationBonus
	for _, f := range match.fighters {
		if f.activeRounds < 2 || f.damage+f.healing < contestedDamage {
			continue
		}
		points := int64(1)
		if f.side == winner {
			points++
		}
		out = append(out, participationBonus{f.id, f.account, rivals[1-f.side], points})
	}
	return out
}

type participationBonus struct {
	id                int64
	account, opponent string
	points            int64
}
