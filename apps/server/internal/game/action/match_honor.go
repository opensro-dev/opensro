/*
===========================================================================

match_honor.go - the Activity Honor a Styria Clash or Battle Arena match pays

Port-only, custom (wave 1 "Earn, Don't Buy", slice 2). The three PvP
events pay honor when their clock ends, and only to the match's
contributors: a
participant who did nothing earns nothing, and one who contributed and
then fell is still paid. A contribution is any of:

	a hit landed on an enemy participant (a kill is a hit)
	a heal or a buff on an ally who was in combat in the last 10 s
	a Battle Arena score: a monster kill or a finished Flag take
	or placement (an inference: the arena's own rule counts them
	as play, so the honor rule does too)
	a Capture the Flag capture (a flag scored home)

Capture the Flag counts a hit or a support only when the contributor
stands outside their own base: farther than flagWarHonorBaseRadius
from their team's spawn, at their last reconciled pose (the spec's
"outside base"; the radius is an inference, well short of the nearest
pole, about 520 units from each spawn). A contributor with no pose yet
stands at the spawn.

The tally lives in each match's own record under the match lock, so it
is born and dropped with the match. The awards go through
honor.Engine.Earn with the result's keys, so an unpriced key pays
nothing and the source's daily cap holds:

	styria       styria-win, styria-draw or styria-loss
	battlearena  battlearena-finish, plus battlearena-win on a win
	ctf          ctf, whatever the result, plus ctf-high in a level
	             bracket that opens at level 80 or above (owner
	             2026-12-16: the high bracket pays twice the low one)

Without the honor engine (SRO_ACTIVITY_HONOR off, the native default) no
honor is paid, and only a Styria Clash keeps its tally: its items ask who
fought (styria_reward.go).

===========================================================================
*/
package action

import (
	"fmt"
	"math"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/world/battlearena"
)

const (
	// matchHonorCombatWindowMs is how recently an ally must have fought
	// for a heal or buff on them to count.
	matchHonorCombatWindowMs = 10_000

	// flagWarHonorBaseRadius is a Capture the Flag base's reach around
	// its team spawn, in arena units (an inference; see the header).
	flagWarHonorBaseRadius = 200.0
	// HonorKeyCTFHigh is the ctf award's high-bracket addition, priced
	// beside ctf in SRO_ACTIVITY_HONOR_REWARDS; unpriced, it pays nothing
	// and the match still pays ctf.
	HonorKeyCTFHigh = "ctf-high"
	// flagWarHonorHighBracket is the first level bracket that pays
	// HonorKeyCTFHigh: bracket 4 opens at a mean level of 80
	// (flagWarBracketFor).
	flagWarHonorHighBracket = 4

	// The ledger references of one match: the honor ledger's duplicate
	// guard. Styria has one match per division, keyed by start time across restarts;
	// an arena match is its layer and its begin.
	styriaHonorRef      = "%s:%d"
	battleArenaHonorRef = "%s:%d:%d"
	flagWarHonorRef     = "%s:%d"

	// The SRO_ACTIVITY_HONOR_REWARDS keys of each result.
	styriaHonorWin         = "styria-win"
	styriaHonorDraw        = "styria-draw"
	styriaHonorLoss        = "styria-loss"
	battleArenaHonorFinish = "battlearena-finish"
	battleArenaHonorWinner = "battlearena-win"
)

/*
================
matchContribution

One match's contributors and when each participant last fought. Both
maps are made on first use; the owning match's mu guards them.
================
*/
type matchContribution struct {
	contributed map[int64]bool
	combatMs    map[int64]int64
}

/*
================
matchContribution.hitLocked

A hit between two enemy participants: the attacker contributed, and
both are in combat from now.
================
*/
func (m *matchContribution) hitLocked(attacker, victim, nowMs int64) {
	m.creditLocked(attacker)
	m.combatLocked(attacker, victim, nowMs)
}

/*
================
matchContribution.combatLocked

Both sides of a hit are in combat from now.
================
*/
func (m *matchContribution) combatLocked(attacker, victim, nowMs int64) {
	if m.combatMs == nil {
		m.combatMs = map[int64]int64{}
	}
	m.combatMs[attacker] = nowMs
	m.combatMs[victim] = nowMs
}

/*
================
matchContribution.supportLocked

A heal or buff on an ally: a contribution only while the ally fought
in the last matchHonorCombatWindowMs.
================
*/
func (m *matchContribution) supportLocked(supporter, ally, nowMs int64) {
	fought, ok := m.combatMs[ally]
	if !ok || nowMs-fought > matchHonorCombatWindowMs {
		return
	}
	m.creditLocked(supporter)
}

/*
================
matchContribution.creditLocked
================
*/
func (m *matchContribution) creditLocked(characterID int64) {
	if m.contributed == nil {
		m.contributed = map[int64]bool{}
	}
	m.contributed[characterID] = true
}

/*
================
matchHonorDue

One contributor's award, collected at the verdict under the match lock
and earned off it.
================
*/
type matchHonorDue struct {
	characterID int64
	keys        []string
}

//============================================================================

/*
================
noteMatchHit

The committed-hit hook (commitPlayerHitInDoor): a landed hit between
enemy participants of a running match.
================
*/
func (rt *Runtime) noteMatchHit(division string, attacker, victim *enterworld.Character, nowMs int64) {
	if attacker == nil || victim == nil {
		return
	}
	rt.noteStyriaHit(division, attacker, victim, nowMs)
	if rt.HonorAwards == nil {
		return
	}
	rt.noteBattleArenaHit(division, attacker, victim, nowMs)
	rt.noteFlagWarHit(division, attacker, victim, nowMs)
}

/*
================
noteMatchSupport

The heal and buff hooks: a supporter's heal or buff landed on another
character, an ally on the same side of the same match.
================
*/
func (rt *Runtime) noteMatchSupport(division string, supporter, ally *enterworld.Character, nowMs int64) {
	if supporter == nil || ally == nil || supporter.ID == ally.ID {
		return
	}
	rt.noteStyriaSupport(division, supporter, ally, nowMs)
	if rt.HonorAwards == nil {
		return
	}
	rt.noteBattleArenaSupport(division, supporter, ally, nowMs)
	rt.noteFlagWarSupport(division, supporter, ally, nowMs)
}

/*
================
noteMatchSupports

noteMatchSupport for every recipient an area buff installed on.
================
*/
func (rt *Runtime) noteMatchSupports(division string, supporter *enterworld.Character, allies []*enterworld.Character, nowMs int64) {
	for _, ally := range allies {
		rt.noteMatchSupport(division, supporter, ally, nowMs)
	}
}

/*
================
noteStyriaHit
================
*/
func (rt *Runtime) noteStyriaHit(division string, attacker, victim *enterworld.Character, nowMs int64) {
	match := rt.styriaMatchFor(division)
	if match == nil {
		return
	}
	match.mu.Lock()
	defer match.mu.Unlock()
	a, v := match.participants[attacker.ID], match.participants[victim.ID]
	if a == nil || v == nil || !a.entered || !v.entered || a.registrant.Side == v.registrant.Side || match.closeMs != 0 || nowMs >= match.endsMs {
		return
	}
	match.honor.hitLocked(attacker.ID, victim.ID, nowMs)
}

/*
================
noteStyriaSupport
================
*/
func (rt *Runtime) noteStyriaSupport(division string, supporter, ally *enterworld.Character, nowMs int64) {
	match := rt.styriaMatchFor(division)
	if match == nil {
		return
	}
	match.mu.Lock()
	defer match.mu.Unlock()
	s, a := match.participants[supporter.ID], match.participants[ally.ID]
	if s == nil || a == nil || !s.entered || !a.entered || s.registrant.Side != a.registrant.Side || match.closeMs != 0 || nowMs >= match.endsMs {
		return
	}
	match.honor.supportLocked(supporter.ID, ally.ID, nowMs)
}

/*
================
noteBattleArenaHit
================
*/
func (rt *Runtime) noteBattleArenaHit(division string, attacker, victim *enterworld.Character, nowMs int64) {
	match := rt.battleArenaMatchOf(division, attacker)
	if match == nil {
		return
	}
	match.mu.Lock()
	defer match.mu.Unlock()
	a, v := match.participants[attacker.ID], match.participants[victim.ID]
	if a == nil || v == nil || !v.entered || a.side == v.side || !match.begun || match.closeMs != 0 {
		return
	}
	match.honor.hitLocked(attacker.ID, victim.ID, nowMs)
}

/*
================
noteBattleArenaSupport
================
*/
func (rt *Runtime) noteBattleArenaSupport(division string, supporter, ally *enterworld.Character, nowMs int64) {
	match := rt.battleArenaMatchOf(division, supporter)
	if match == nil {
		return
	}
	match.mu.Lock()
	defer match.mu.Unlock()
	s, a := match.participants[supporter.ID], match.participants[ally.ID]
	if s == nil || a == nil || !a.entered || s.side != a.side || !match.begun || match.closeMs != 0 {
		return
	}
	match.honor.supportLocked(supporter.ID, ally.ID, nowMs)
}

/*
================
noteFlagWarHit

A hit between enemy participants: both are in combat; the attacker
contributed only from outside their base.
================
*/
func (rt *Runtime) noteFlagWarHit(division string, attacker, victim *enterworld.Character, nowMs int64) {
	match := rt.flagWarMatchFor(division)
	if match == nil {
		return
	}
	match.mu.Lock()
	defer match.mu.Unlock()
	a, v := match.participants[attacker.ID], match.participants[victim.ID]
	if a == nil || v == nil || !a.entered || !v.entered || a.team == v.team || match.closeMs != 0 {
		return
	}
	match.honor.combatLocked(attacker.ID, victim.ID, nowMs)
	if a.outsideBase() {
		match.honor.creditLocked(attacker.ID)
	}
}

/*
================
noteFlagWarSupport
================
*/
func (rt *Runtime) noteFlagWarSupport(division string, supporter, ally *enterworld.Character, nowMs int64) {
	match := rt.flagWarMatchFor(division)
	if match == nil {
		return
	}
	match.mu.Lock()
	defer match.mu.Unlock()
	s, a := match.participants[supporter.ID], match.participants[ally.ID]
	if s == nil || a == nil || !s.entered || !a.entered || s.team != a.team || match.closeMs != 0 || !s.outsideBase() {
		return
	}
	match.honor.supportLocked(supporter.ID, ally.ID, nowMs)
}

/*
================
flagWarParticipant.outsideBase

Whether the participant's last reconciled pose lies beyond their
team's base. The caller holds the match's mu.
================
*/
func (p *flagWarParticipant) outsideBase() bool {
	if !p.hasPose || p.team < 0 || p.team >= len(flagWarTeamSpawns) {
		return false
	}
	base := p.camp
	return math.Hypot(float64(p.lastSpawn.X-base.X), float64(p.lastSpawn.Z-base.Z)) > flagWarHonorBaseRadius
}

//============================================================================

/*
================
styriaHonorDuesLocked

The verdict's awards: every contributor, whether or not they still
stand in the match, by their side's result. The caller holds mu and
has decided the outcome.
================
*/
func (match *styriaMatch) styriaHonorDuesLocked() []matchHonorDue {
	var dues []matchHonorDue
	for _, id := range match.order {
		p := match.participants[id]
		if p == nil || !match.honor.contributed[id] {
			continue
		}
		dues = append(dues, matchHonorDue{characterID: id, keys: []string{styriaHonorKey(styriaResultFor(match.outcome, p.registrant.Side))}})
	}
	return dues
}

/*
================
styriaHonorKey
================
*/
func styriaHonorKey(result int) string {
	switch result {
	case styriaResultWin:
		return styriaHonorWin
	case styriaResultLose:
		return styriaHonorLoss
	}
	return styriaHonorDraw
}

/*
================
payStyriaHonor

The match tick's drain: earns the dues the verdict left, once.
================
*/
func (rt *Runtime) payStyriaHonor(match *styriaMatch) {
	match.mu.Lock()
	dues := match.pendingHonor
	match.pendingHonor = nil
	ref := fmt.Sprintf(styriaHonorRef, match.division, match.startMs)
	match.mu.Unlock()
	rt.earnMatchHonor(honor.SourceStyria, ref, dues)
}

/*
================
battleArenaHonorDuesLocked

The verdict's awards: every contributor, by their side's result. The
caller holds mu and has decided the outcome.
================
*/
func (match *battleArenaMatch) battleArenaHonorDuesLocked() []matchHonorDue {
	var dues []matchHonorDue
	for _, id := range match.order {
		p := match.participants[id]
		if p == nil || !match.honor.contributed[id] {
			continue
		}
		keys := []string{battleArenaHonorFinish}
		if battlearena.ResultFor(match.outcome, p.side) == battlearena.ResultWin {
			keys = append(keys, battleArenaHonorWinner)
		}
		dues = append(dues, matchHonorDue{characterID: id, keys: keys})
	}
	return dues
}

/*
================
payBattleArenaHonor

The match tick's drain: earns the dues the verdict left, once.
================
*/
func (rt *Runtime) payBattleArenaHonor(match *battleArenaMatch) {
	match.mu.Lock()
	dues := match.pendingHonor
	match.pendingHonor = nil
	ref := fmt.Sprintf(battleArenaHonorRef, match.division, match.lease.ID, match.beginMs)
	match.mu.Unlock()
	rt.earnMatchHonor(honor.SourceBattleArena, ref, dues)
}

/*
================
flagWarHonorDuesLocked

The end's awards: one ctf award to every contributor, whatever the
result, and HonorKeyCTFHigh beside it in a high level bracket. The
caller holds mu.
================
*/
func (match *flagWarMatch) flagWarHonorDuesLocked() []matchHonorDue {
	keys := []string{honor.SourceCTF}
	if match.practice {
		keys = []string{HonorKeyCTFPractice}
	} else if match.bracket >= flagWarHonorHighBracket {
		keys = append(keys, HonorKeyCTFHigh)
	}
	var dues []matchHonorDue
	for _, id := range match.order {
		if match.participants[id] == nil || match.participants[id].bot != nil || !match.honor.contributed[id] || (match.practice && !match.participants[id].entered) {
			continue
		}
		dues = append(dues, matchHonorDue{characterID: id, keys: keys})
	}
	return dues
}

/*
================
payFlagWarHonor

The match tick's drain: earns the dues the end left, once.
================
*/
func (rt *Runtime) payFlagWarHonor(match *flagWarMatch) {
	match.mu.Lock()
	dues := match.pendingHonor
	match.pendingHonor = nil
	ref := fmt.Sprintf(flagWarHonorRef, match.division, match.startMs)
	match.mu.Unlock()
	rt.earnMatchHonor(honor.SourceCTF, ref, dues)
}

/*
================
earnMatchHonor

One match's awards through the engine; a refusal is logged and dropped,
since the verdict has nothing to retry from.
================
*/
func (rt *Runtime) earnMatchHonor(source, ref string, dues []matchHonorDue) {
	if rt.HonorAwards == nil {
		return
	}
	for _, due := range dues {
		_, err := rt.HonorAwards.Earn(honor.Earning{CharacterID: due.characterID, Source: source, Ref: ref, Keys: due.keys})
		if err != nil {
			log.WithError(err).WithField("source", source).Warn("match honor: award refused")
		}
	}
}
