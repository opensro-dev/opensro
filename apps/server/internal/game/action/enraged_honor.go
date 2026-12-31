/*
===========================================================================

enraged_honor.go - the Activity Honor an Enraged unique's ranks earn

Port-only, custom (SRO_SERVER_MISSIONS and SRO_ACTIVITY_HONOR; owner,
Phase 4 PR B, 2026-12-22). Every eligible member of a rewarded rank (the
ranking's own eligibility: 60 s in the party, in range, alive) earns the
rank's points, the event's rewards.honorPoints (shipped 20 / 15 / 10).
No share of damage is asked: a healer or a buffer earns as the striker
does (owner, 2026-12-22). The credit is ranked, the weekly ranking and
the permanent balance, under the existing global caps and with no cap
of its own. One account earns once per kill: at its best rank, for its
character that struck the most there. One reference per kill, so a
repeated settlement pays once per member.

With an honor table (honorPoints) the Devil's Spirit honor
(nasrun-unique) is never planned for the event's uniques. On a ranked
death the two would add up. A death that ranked nobody pays no unique
honor at all: the ranking's eligibility is the honor's, so no pay
mismatch and no way around it (owner, 2026-12-22); its ordinary loot,
EXP and SP stay native. Without a table the ranks plan no points and
the Devil's Spirit honor stays, as for any unique. The plans ride the
settlement's uniqueHonor and are paid after the kill's door
(payNasrunUniqueHonor), as every kill honor is.

===========================================================================
*/
package action

import (
	"fmt"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
planEnragedHonor

One plan per beneficiary of every rank, at its rank's points; zero
points for a rank the rule leaves out, for a GM-spawned unique
(conjured, not hunted, as for the seal board) and for an account's
other characters. A zero plan still tells its rank, and an account's
other character why it earned nothing.
================
*/
func (rt *Runtime) planEnragedHonor(division string, o *enragedOutcome, impact simulation.MonsterDamageResult, now int64) []killHonorPlan {
	ref := fmt.Sprintf("enraged:%s:%d:%d", impact.Instance.Ref.BaseCodename(), impact.Instance.Gid, now)
	unique := enragedUniqueLabel(impact.Instance.Ref.Name)
	earners := enragedHonorEarners(o.places)
	var plans []killHonorPlan
	for i, place := range o.places {
		points := enragedRankHonor(o.answer.Honor, i)
		if impact.Instance.GMSpawned {
			points = 0
		}
		note := enragedNote{division: division, unique: unique, rank: place.rank, party: place.entry.Party != 0,
			sharePermille: place.sharePermille, reservation: o.answer.Reservation}
		for _, a := range place.beneficiaries {
			told, earned := note, points
			if points > 0 && !earners[a.character.ID] {
				told.noHonor, earned = enragedNoticeAccount, 0
			}
			plans = append(plans, killHonorPlan{character: a.character, points: earned, ref: ref, source: honor.SourceEnragedUnique, note: &told})
		}
	}
	return plans
}

/*
================
enragedHonorEarners

The characters that earn the kill's honor, one per account. The places
come best first, so an account earns at its best rank.
================
*/
func enragedHonorEarners(places []enragedPlace) map[int64]bool {
	earners := map[int64]bool{}
	paid := map[string]bool{}
	for _, place := range places {
		for account, a := range bestPerAccount(place) {
			if !paid[account] {
				paid[account], earners[a.character.ID] = true, true
			}
		}
	}
	return earners
}

/*
================
bestPerAccount

Each account's beneficiary with the most damage in the place, its pets'
included; the earlier in roster order on a tie, so one that struck
nothing still stands for its account.
================
*/
func bestPerAccount(place enragedPlace) map[string]rewardActor {
	best := map[string]rewardActor{}
	for _, a := range place.beneficiaries {
		account := honorAccountKey(a.character)
		if held, ok := best[account]; !ok || place.struck(a) > place.struck(held) {
			best[account] = a
		}
	}
	return best
}

/*
================
enragedPlace.struck

The member's own damage in the entry, its pets' included.
================
*/
func (p enragedPlace) struck(a rewardActor) uint64 {
	return p.byCredit[enterworld.ObjectIDForCharacter(a.character)]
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
