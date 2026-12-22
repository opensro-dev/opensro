/*
===========================================================================

nasrun_tokens.go - Devil's Spirit honor paid in a unique's settlement

Port-only, not native (#3456 step 3a), on with SRO_NASRUN and
SRO_NASRUN_UNIQUE_DROPS and, since the #5860 fold, SRO_ACTIVITY_HONOR:
the points are Activity Honor (source nasrun-unique, permanent balance
only, owner 2026-12-07), not a character token balance. The rules are
game/nasrun/tokens.go; this file decides who earns, plans the award
inside the kill's door and pays it after the door closes, because the
honor engine takes its own store door (a door inside this door would
deadlock). Off in any switch, a kill pays no honor and nothing is sent.

The eligibility snapshot runs inside the fatal hit's UpdateMany door
(settleMonsterInsideDoor), whose participants are every roster
character; the payment lands right after, in the lane that held the
door (payNasrunUniqueHonor), one engine award per earner under the
kill's reference, so a repeated settlement of the same kill pays once.

===========================================================================
*/
package action

import (
	"errors"
	"fmt"
	"sort"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/world/simulation"
)

// nasrunUniqueHonorSource names the source in the honor ledger and in
// SRO_ACTIVITY_HONOR_REWARDS' company: the one name a reviewer greps.
const nasrunUniqueHonorSource = honor.SourceNasrunUnique

/*
================
nasrunTokenEarner

One contributor who earns: the account's top contributor and its
credited damage.
================
*/
type nasrunTokenEarner struct {
	gid       uint32
	character *enterworld.Character
	damage    uint32
}

/*
================
nasrunTokenEarners

One living nearby contributor per account, by damage then GID, at any level.
================
*/
func (rt *Runtime) nasrunTokenEarners(division string, roster rewardRoster, impact simulation.MonsterDamageResult, at simulation.Spawn, now int64) (earners []nasrunTokenEarner) {
	world := uint32(impact.Population.ID)
	damage := make(map[uint32]uint32, len(impact.Contributions))
	for _, row := range impact.Contributions {
		damage[row.CreditGID] += row.Damage
	}
	best := make(map[string]nasrunTokenEarner)
	for gid, dealt := range damage {
		a, ok := roster.actors[gid]
		if !ok || dealt == 0 || a.world != world || !enterworld.CharacterAlive(a.character) {
			continue
		}
		c := a.character
		if !withinPartyRewardRange(at, rt.rewardActorPose(division, a, now)) {
			continue
		}

		key := honorAccountKey(c)
		earner := nasrunTokenEarner{gid: gid, character: c, damage: dealt}
		if held, ok := best[key]; !ok || earner.damage > held.damage || (earner.damage == held.damage && gid < held.gid) {
			best[key] = earner
		}
	}
	earners = make([]nasrunTokenEarner, 0, len(best))
	for _, earner := range best {
		earners = append(earners, earner)
	}
	orderNasrunEarners(earners)
	return earners
}

/*
================
honorAccountKey

Whose kill honor a character's is: its account's, so two characters of
one account never both earn. A character with no account is its own.
================
*/
func honorAccountKey(c *enterworld.Character) string {
	if c.AccountID == "" {
		return fmt.Sprintf("char:%d", c.ID)
	}
	return c.AccountID
}

/*
================
orderNasrunEarners

The roster's stable order, damage then GID, for all eligible contributors.
================
*/
func orderNasrunEarners(earners []nasrunTokenEarner) {
	sort.Slice(earners, func(i, j int) bool {
		if earners[i].damage != earners[j].damage {
			return earners[i].damage > earners[j].damage
		}
		return earners[i].gid < earners[j].gid
	})
}

/*
================
killHonorPlan

One earner's planned credit of a kill: who, how many points, the kill's
reference and the honor source. Planned inside the door from its roster
snapshot; paid after it by payNasrunUniqueHonor. A unique-kill plan
carries its points (its own cap rule pays it), as does a Treasure Rush
chest's (treasure_chest.go, the server mission source); a Forgotten
World boss plan (fgw_honor.go) is priced by the engine and carries none.
================
*/
type killHonorPlan struct {
	character *enterworld.Character
	points    int64
	ref       string
	source    string
	// note, for an Enraged rank's plan, is the chat line its earner is
	// told once the honor is paid (enraged_notices.go); nil for others.
	note *enragedNote
}

/*
================
planNasrunUniqueHonor

The honor a fatal unique hit plans for its eligible contributors,
measured from where the unique died. The owner's codename table
(nasrun.UniqueTokens) alone names the paying uniques, at either grade:
Black Snake is a grade-8 boss on its hard list (#4921), and a monster
outside it pays nothing. A GM-spawned unique is conjured, not hunted,
and pays nothing, as for the seal board; an arena kill pays nothing
either. No frames and no writes: the door's transaction stays the
kill's own.
================
*/
func (rt *Runtime) planNasrunUniqueHonor(division string, roster rewardRoster, impact simulation.MonsterDamageResult, at simulation.Spawn, arena bool, now int64) []killHonorPlan {
	if !rt.NasrunUniqueRewards || arena || !impact.Fatal || impact.Instance.GMSpawned {
		return nil
	}
	award := nasrun.UniqueTokens(impact.Instance.Ref.BaseCodename())
	if award == 0 {
		return nil
	}
	earners := rt.nasrunTokenEarners(division, roster, impact, at, now)
	if len(earners) == 0 {
		return nil
	}
	ref := fmt.Sprintf("unique:%s:%d:%d", impact.Instance.Ref.BaseCodename(), impact.Instance.Gid, now)
	plans := make([]killHonorPlan, 0, len(earners))
	for _, earner := range earners {
		plans = append(plans, killHonorPlan{character: earner.character, points: award, ref: ref, source: nasrunUniqueHonorSource})
	}
	return plans
}

/*
================
payNasrunUniqueHonor

Pays a settlement's planned kill honor, after its door closed. A
Forgotten World boss plan goes to earnFGWBossHonor; a unique-kill or
Treasure Rush chest plan: one wallet credit per earner, under the plan's
own source. The engine owns any configured limits.
================
*/
func (rt *Runtime) payNasrunUniqueHonor(actor *enterworld.Character, settlement *monsterSettlement, now int64) {
	plans := settlement.uniqueHonor
	if len(plans) == 0 {
		return
	}
	settlement.uniqueHonor = nil
	for _, plan := range plans {
		if plan.source == honor.SourceFGWBoss {
			if rt.HonorAwards != nil {
				rt.earnFGWBossHonor(plan)
			}
			continue
		}
		paid, ok := rt.awardKillHonor(plan)
		if ok && plan.note != nil {
			rt.tellEnragedRank(plan, paid, rt.HonorAwards != nil)
		}
	}
}

/*
================
awardKillHonor

One plan's wallet credit, under its own source; false for a repeated
payment of the same kill (a duplicate) or a refusal, so nothing is told
twice. With Activity Honor off, or no points, nothing is credited and
the payment stands. The source decides the ranking
(honor.UnrankedSource): the unique kills and the server missions stay
wallet only, the Enraged ranks' honor is weekly ranked.
================
*/
func (rt *Runtime) awardKillHonor(plan killHonorPlan) (honor.AwardResult, bool) {
	if rt.HonorAwards == nil || plan.points <= 0 {
		return honor.AwardResult{}, true
	}
	result, err := rt.HonorAwards.Award(honor.Award{
		CharacterID: plan.character.ID, Source: plan.source, Ref: plan.ref, Points: plan.points, Unranked: honor.UnrankedSource(plan.source),
	})
	if err != nil {
		if !errors.Is(err, honor.ErrScheduleBehind) {
			log.WithError(err).WithField("source", plan.source).Warn("kill honor refused; the award is dropped")
		}
		return result, false
	}
	return result, !result.Duplicate
}
