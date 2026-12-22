/*
===========================================================================

enraged_honor.go - the Activity Honor an Enraged unique's ranks earn

Port-only, custom (SRO_SERVER_MISSIONS and SRO_ACTIVITY_HONOR; owner,
Phase 4 PR B, 2026-12-22). A rewarded rank's member earns the rank's
points (the event's rewards.honorPoints, shipped 6 / 4 / 2) when it
struck its own share of the entry's damage
(rewards.honorMinDamagePercent, shipped 1), so an idle character earns
nothing; its pets, damage over time and reflected damage count. The
ledger holds no healing, so a member who only healed keeps its loot and
earns no honor. The credit is the permanent balance alone, as every
unique's (honor.UnrankedSource), under the existing global caps and with
no cap of its own. One account earns once per kill (nasrun_tokens.go):
at the best rank one of its characters earned at, for the one that
struck the most there. One reference per kill, so a repeated settlement
pays once per member.

With an honor table (honorPoints) the Devil's Spirit honor
(nasrun-unique) is never planned for the event's uniques: the two would
add up on a ranked death, and on one that ranked nobody it would pay
every contributor more than a rank does, which a party re-formed before
the kill could ask for. Without a table the ranks plan no points and the
Devil's Spirit honor stays, as for any unique. The plans ride the settlement's uniqueHonor and are paid after the kill's door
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

// basisPointsPerPercent writes a share in basis points as a percent.
const basisPointsPerPercent = 100

/*
================
planEnragedHonor

One plan per beneficiary of every rank, at its rank's points; zero
points for a rank the rule leaves out, for a GM-spawned unique
(conjured, not hunted, as for the seal board), for a member under the
minimum share and for an account's other characters. A zero plan still
tells its rank, and the last two why they earned nothing.
================
*/
func (rt *Runtime) planEnragedHonor(division string, o *enragedOutcome, impact simulation.MonsterDamageResult, now int64) []killHonorPlan {
	ref := fmt.Sprintf("enraged:%s:%d:%d", impact.Instance.Ref.BaseCodename(), impact.Instance.Gid, now)
	unique := enragedUniqueLabel(impact.Instance.Ref.Name)
	earners := enragedHonorEarners(o.places, o.answer.HonorMinShareBP)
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
				told.noHonor, earned = enragedNoHonor(place, a, o.answer.HonorMinShareBP), 0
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
come best first, so an account earns at the best rank where one of its
characters struck enough; an idle one ranked higher takes nothing away.
================
*/
func enragedHonorEarners(places []enragedPlace, minShareBP uint32) map[int64]bool {
	earners := map[int64]bool{}
	paid := map[string]bool{}
	for _, place := range places {
		for account, a := range bestPerAccount(place, minShareBP) {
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

Each account's beneficiary with the most damage in the place, among
those that struck enough; the earlier in roster order on a tie.
================
*/
func bestPerAccount(place enragedPlace, minShareBP uint32) map[string]rewardActor {
	best := map[string]rewardActor{}
	for _, a := range place.beneficiaries {
		if !place.struckShare(a, minShareBP) {
			continue
		}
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
enragedPlace.struckShare

Whether the member struck something, and at least minShareBP of the
entry's damage.
================
*/
func (p enragedPlace) struckShare(a rewardActor, minShareBP uint32) bool {
	struck := p.struck(a)
	return struck > 0 && struck*basisPointsWhole >= p.damage*uint64(minShareBP)
}

/*
================
enragedNoHonor

Why a ranked member earned nothing: it struck too little, or another
character of its account earned.
================
*/
func enragedNoHonor(place enragedPlace, a rewardActor, minShareBP uint32) string {
	if place.struckShare(a, minShareBP) {
		return enragedNoticeAccount
	}
	return fmt.Sprintf(enragedNoticeIdle, float64(minShareBP)/basisPointsPerPercent)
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
