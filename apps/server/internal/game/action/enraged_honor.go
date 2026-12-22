/*
===========================================================================

enraged_honor.go - the Activity Honor an Enraged unique's ranks earn

Port-only, custom (SRO_SERVER_MISSIONS and SRO_ACTIVITY_HONOR; owner,
Phase 4 PR B, 2026-12-22). Every eligible member of a rewarded rank
earns the rank's points (the event's rewards.honorPoints, shipped 6 / 4
/ 2) under the enraged-unique source: weekly ranked, the permanent
balance credited, under the existing global caps and with no cap of its
own. One reference per kill, so a repeated settlement pays once per
member. The Devil's Spirit honor (nasrun-unique) is not planned for a
ranked Enraged death, so the two never add up; a native Enraged death
(nobody eligible) keeps the native honor. The plans ride the
settlement's uniqueHonor and are paid after the kill's door
(payNasrunUniqueHonor), as every kill honor is.

===========================================================================
*/
package action

import (
	"fmt"

	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
planEnragedHonor

One plan per beneficiary of every rank, at its rank's points; zero
points for a rank the rule leaves out and for a GM-spawned unique
(conjured, not hunted, as for the seal board).
================
*/
func (rt *Runtime) planEnragedHonor(division string, o *enragedOutcome, impact simulation.MonsterDamageResult, now int64) []killHonorPlan {
	ref := fmt.Sprintf("enraged:%s:%d:%d", impact.Instance.Ref.BaseCodename(), impact.Instance.Gid, now)
	unique := enragedUniqueLabel(impact.Instance.Ref.Name)
	var plans []killHonorPlan
	for i, place := range o.places {
		points := enragedRankHonor(o.answer.Honor, i)
		if impact.Instance.GMSpawned {
			points = 0
		}
		note := &enragedNote{division: division, unique: unique, rank: place.rank, party: place.entry.Party != 0,
			sharePermille: place.sharePermille, reservation: o.answer.Reservation}
		for _, a := range place.beneficiaries {
			plans = append(plans, killHonorPlan{character: a.character, points: points, ref: ref, source: honor.SourceEnragedUnique, note: note})
		}
	}
	return plans
}

/*
================
enragedRankHonor

Rank i's points; zero past the rule's ranks.
================
*/
func enragedRankHonor(points []int64, i int) int64 {
	if i >= len(points) {
		return 0
	}
	return points[i]
}
