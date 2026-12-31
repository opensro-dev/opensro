/*
===========================================================================

balance_sample.go - port-only SRO_KILL_STATS diagnostics

Fixed-size, anonymous five-minute samples. Count HP actually lost to
one resolved strike and level progress actually credited by hunting.
Membership includes idle time and distant members, just like the online
denominator. It does not imply the player received shared rewards.

===========================================================================
*/
package action

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

const (
	huntFirst          = 90
	huntEnd            = 100
	huntSolo           = 0
	huntParty          = 1
	huntGroups         = 2
	largeStrikePercent = 80
	wholePercent       = 100
)

/*
================
balanceSample - protected by killStatTracker.mu until drained
================
*/
type balanceSample struct {
	escort, ambush hunterTotals
	hunts          [huntGroups]huntTotals
}

/*
================
hunterTotals
================
*/
type hunterTotals struct {
	hits, large, fatal, peak int64
}

/*
================
huntTotals
================
*/
type huntTotals struct {
	onlineMs, awards int64
	levels           float64
}

/*
================
huntProgress
================
*/
type huntProgress struct {
	level, exp int64
}

/*
================
noteHunter

Never infer a class from a name. Ignore secondary shares, PvP, AI
victims and health already missing before a finishing blow.
================
*/
func (t *killStatTracker) noteHunter(s playerStrike, hp, loss int64, fatal bool) {
	if s.linkedShare || s.victim == nil || s.victim.RuntimeOnly || hp <= 0 || loss <= 0 {
		return
	}
	var row *hunterTotals
	switch {
	case s.killer.player != nil && s.killer.player.RuntimeOnly && s.killer.player.Job.Type == domain.JobHunter:
		row = &t.balance.escort
	case s.killer.monster != nil && s.killer.monster.HunterMonster():
		row = &t.balance.ambush
	default:
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	row.hits++
	row.peak = max(row.peak, loss)
	if loss*wholePercent >= hp*largeStrikePercent {
		row.large++
	}
	if fatal {
		row.fatal++
	}
}

/*
================
huntProgressOf
================
*/
func huntProgressOf(c *enterworld.Character) huntProgress {
	if c == nil || c.RuntimeOnly || c.DeletePending {
		return huntProgress{}
	}
	p := huntProgress{level: rewardLevel(c)}
	if c.Experience != nil {
		p.exp = *c.Experience
	}
	return p
}

/*
================
eligible
================
*/
func (p huntProgress) eligible() bool {
	return p.level >= huntFirst && p.level < huntEnd
}

/*
================
fraction - clamp a cap crossing to the end of the measured band
================
*/
func (p huntProgress) fraction(levels enterworld.LevelDataSource) (float64, bool) {
	if p.level >= huntEnd {
		return huntEnd, true
	}
	if !p.eligible() || levels == nil {
		return 0, false
	}
	need, ok := levels.ExpRequired(p.level)
	if !ok || need <= 0 || p.exp < 0 || p.exp > need {
		return 0, false
	}
	return float64(p.level) + float64(p.exp)/float64(need), true
}

/*
================
noteHunt
================
*/
func (t *killStatTracker) noteHunt(before huntProgress, actor rewardActor, levels enterworld.LevelDataSource) {
	after := huntProgressOf(actor.character)
	if after == before {
		return
	}
	from, startOK := before.fraction(levels)
	to, endOK := after.fraction(levels)
	if !startOK || !endOK || to <= from {
		return
	}
	group := huntSolo
	if actor.party != nil && len(actor.party.Members) > 1 {
		group = huntParty
	}
	t.mu.Lock()
	t.balance.hunts[group].levels += to - from
	t.balance.hunts[group].awards++
	t.mu.Unlock()
}

/*
================
sampleGroups - one roster read per division per minute, outside the stats lock
================
*/
func (rt *Runtime) sampleGroups(division string) map[uint32]int {
	groups := make(map[uint32]int)
	if rt.RewardParties == nil {
		return groups
	}
	for _, party := range rt.RewardParties(division) {
		if len(party.Members) < 2 {
			continue
		}
		for _, gid := range party.Members {
			groups[gid] = huntParty
		}
	}
	return groups
}

/*
================
appendOnlineSample
================
*/
func (rt *Runtime) appendOnlineSample(online []*enterworld.Character, division string, ids map[int64]struct{}, elapsed int64) []*enterworld.Character {
	groups := rt.sampleGroups(division)
	var totals [huntGroups]int64
	for _, c := range rt.deps.CharactersForDivision(division) {
		if c == nil {
			continue
		}
		if _, ok := ids[c.ID]; !ok {
			continue
		}
		online = append(online, c)
		if huntProgressOf(c).eligible() {
			totals[groups[enterworld.ObjectIDForCharacter(c)]] += elapsed
		}
	}
	rt.killStats.mu.Lock()
	for group, ms := range totals {
		rt.killStats.balance.hunts[group].onlineMs += ms
	}
	rt.killStats.mu.Unlock()
	return online
}

/*
================
takeBalance
================
*/
func (t *killStatTracker) takeBalance() balanceSample {
	t.mu.Lock()
	defer t.mu.Unlock()
	sample := t.balance
	t.balance = balanceSample{}
	return sample
}

/*
================
report - never format or log under a simulation or stats lock
================
*/
func (s balanceSample) report() {
	if s == (balanceSample{}) {
		return
	}
	for i, sample := range s.hunts {
		log.Infof("hunt progress 90-99: party=%t online_ms=%d awards=%d levels=%.6f", i == huntParty, sample.onlineMs, sample.awards, sample.levels)
	}
	s.escort.report("escort")
	s.ambush.report("ambush")
}

/*
================
report - large is at least 80 percent of maximum HP in one strike
================
*/
func (h hunterTotals) report(source string) {
	if h.hits > 0 {
		log.Infof("hunter strikes: source=%s hits=%d large=%d fatal=%d peak_hp=%d", source, h.hits, h.large, h.fatal, h.peak)
	}
}
