/*
===========================================================================

enraged_honor.go - the Activity Honor an Enraged unique's ranks earn

Port-only, custom (SRO_SERVER_MISSIONS and SRO_ACTIVITY_HONOR; owner,
Phase 4 PR B, 2026-12-22). A rewarded rank's member earns the rank's
points (the event's rewards.honorPoints, shipped 6 / 4 / 2) when it did
its share of the fight, so an idle character earns nothing. One of two
minimums is enough: its damage and credited healing together reach
rewards.honorMinDamagePercent (shipped 1) of the entry's damage (its
pets, damage over time and reflected damage count), or its healing
reaches rewards.honorMinHealPercent (shipped 5) of the HP the unique
took from the party's fighters. The second is the pure healer's: a
unique has far more HP than it takes, so 1% of the damage can be more
than there was to heal. Credited healing is simulation
enraged_healing.go's. The credit is the permanent balance alone, as every
unique's (honor.UnrankedSource), under the existing global caps and with
no cap of its own. One account earns once per kill (nasrun_tokens.go):
at the best rank one of its characters earned at, for the one that
struck the most there (healed the most, when they struck alike). One reference per kill, so a repeated settlement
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
enragedHonorMinimum

What a ranked member must have done to earn, in basis points: a share of
its entry's damage, or a share healed of the HP the unique took.
================
*/
type enragedHonorMinimum struct {
	damageBP, healBP uint32
}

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
	minimum := enragedHonorMinimum{damageBP: o.answer.HonorMinShareBP, healBP: o.answer.HonorMinHealBP}
	earners := enragedHonorEarners(o.places, minimum)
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
				told.noHonor, earned = enragedNoHonor(place, a, minimum), 0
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
characters did enough; an idle one ranked higher takes nothing away.
================
*/
func enragedHonorEarners(places []enragedPlace, minimum enragedHonorMinimum) map[int64]bool {
	earners := map[int64]bool{}
	paid := map[string]bool{}
	for _, place := range places {
		for account, a := range bestPerAccount(place, minimum) {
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

Each account's beneficiary with the most damage in the place, then the
most healing, among those that did enough; the earlier in roster order
on a tie.
================
*/
func bestPerAccount(place enragedPlace, minimum enragedHonorMinimum) map[string]rewardActor {
	best := map[string]rewardActor{}
	for _, a := range place.beneficiaries {
		if !place.didShare(a, minimum) {
			continue
		}
		account := honorAccountKey(a.character)
		if held, ok := best[account]; !ok || place.outdid(a, held) {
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
enragedPlace.healed

The member's credited healing in the entry.
================
*/
func (p enragedPlace) healed(a rewardActor) uint64 {
	return p.healedBy[enterworld.ObjectIDForCharacter(a.character)]
}

/*
================
enragedPlace.outdid
================
*/
func (p enragedPlace) outdid(a, b rewardActor) bool {
	if p.struck(a) != p.struck(b) {
		return p.struck(a) > p.struck(b)
	}
	return p.healed(a) > p.healed(b)
}

/*
================
enragedPlace.didShare

Whether the member did something, and enough by either minimum.
================
*/
func (p enragedPlace) didShare(a rewardActor, minimum enragedHonorMinimum) bool {
	healed := p.healed(a)
	if healed > 0 && healed*basisPointsWhole >= p.taken*uint64(minimum.healBP) {
		return true
	}
	done := p.struck(a) + healed
	return done > 0 && done*basisPointsWhole >= p.damage*uint64(minimum.damageBP)
}

/*
================
enragedNoHonor

Why a ranked member earned nothing: it did too little, or another
character of its account earned.
================
*/
func enragedNoHonor(place enragedPlace, a rewardActor, minimum enragedHonorMinimum) string {
	if place.didShare(a, minimum) {
		return enragedNoticeAccount
	}
	return fmt.Sprintf(enragedNoticeIdle, float64(minimum.damageBP)/basisPointsPerPercent, float64(minimum.healBP)/basisPointsPerPercent)
}

/*
================
hpLoss

One loss of a player's HP: its keeper maximum, and the HP before and
after.
================
*/
type hpLoss struct {
	maximum, before, after int64
}

/*
================
noteEnragedWound

Every loss of a player's HP, whoever dealt it (nobody: deathKiller{}).
The Enraged ledger drops the wounds recovered since, then keeps this one
when an Enraged unique dealt it. Runs inside the victim's door.
================
*/
func (rt *Runtime) noteEnragedWound(division string, victim *enterworld.Character, by deathKiller, loss hpLoss) {
	if rt.Monsters == nil || loss.after >= loss.before {
		return
	}
	gid := enterworld.ObjectIDForCharacter(victim)
	rt.Monsters.TrimEnragedWounds(division, gid, uint64(max(0, loss.maximum-loss.before)))
	if by.monster != nil && by.monster.Ref.EnragedOf != 0 {
		rt.Monsters.RecordEnragedWound(division, by.monster.Gid, gid, uint64(loss.before-loss.after))
	}
}

/*
================
noteEnragedHeal

A skill heal that restored another player's HP, after its door closed.
================
*/
func (rt *Runtime) noteEnragedHeal(heal skillHealingThreat) {
	if rt.Monsters == nil {
		return
	}
	rt.Monsters.RecordEnragedHeal(simulation.EnragedHeal{Division: heal.division, Healer: heal.caster, Patient: heal.recipient,
		Restored: uint64(heal.restored), Missing: uint64(heal.missing)})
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
