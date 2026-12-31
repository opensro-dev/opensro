/*
===========================================================================

monster_kill_credits.go - who a monster's death would credit

A kill settles inside one character door, and the door must name every
character the settlement may change before the hit lands. The rows below
are what the fatal impact would carry (MonsterDamageResult), read early.

===========================================================================
*/

package simulation

import (
	"opensro.online/server/internal/game/world/instance"
)

/*
================
KillCredits

GIDs are the credited actors; Parties are the keys of the parties in an
Enraged unique's ledger, whose current members are paid even when the
member who struck has left. An actor may appear more than once.
================
*/
type KillCredits struct {
	Population instance.Lease
	GIDs       []uint32
	Parties    []uint64
}

/*
================
MonsterState.KillCredits

The credits gid's death would settle now, with those of the linked body
that dies with a god (linkedFatalLocked).
================
*/
func (s *MonsterState) KillCredits(division string, gid uint32) KillCredits {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	out := KillCredits{Population: state.lease}
	for _, row := range state.contributionSnapshot(gid) {
		out.GIDs = append(out.GIDs, row.CreditGID)
	}
	if pair, linked := state.linkedSummons[gid]; linked && !pair.body {
		for _, row := range state.contributionSnapshot(pair.partner) {
			out.GIDs = append(out.GIDs, row.CreditGID)
		}
	}
	for _, tally := range s.enragedLedgerLocked(gid) {
		if tally.Entry.Party != 0 {
			out.Parties = append(out.Parties, tally.Entry.Party)
			continue
		}
		out.GIDs = append(out.GIDs, tally.Entry.Solo)
	}
	return out
}

/*
================
MonsterAbnormalPlan.CanKill

Whether the planned ticks cover the HP the plan was made from. The commit
refuses when the live HP has moved off it and never removes more than the
planned damage, so a fatal update implies a true answer here.
================
*/
func (plan *MonsterAbnormalPlan) CanKill() bool {
	var damage uint64
	for _, hit := range plan.Effects.Hits {
		damage += uint64(hit.Damage)
	}
	return len(plan.Effects.Hits) > 0 && damage >= uint64(plan.beforeHP)
}
