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
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/nasrun"
	"opensro.online/server/internal/game/world/simulation"
)

// nasrunUniqueHonorSource names the source in the honor ledger and in
// SRO_ACTIVITY_HONOR_REWARDS' company: the one name a reviewer greps.
const nasrunUniqueHonorSource = honor.SourceNasrunUnique

// The cap notice travels as the native subtype-7 chat notice, through
// sookBanner, which keeps its 96-unit length contract. The award's own
// notice is the honor engine's (wiring_honor.go's Notify).
const nasrunHonorCapNotice = "You have earned today's %d Activity Honor from unique kills; the count restarts at 04:00 UTC."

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

The eligible contributors of a unique's kill, one per account, in a
stable order (damage, then GID), and apart from them the present
contributors the level band leaves out, in the same order: the band
stays (the owner's decision, #4828), so the lucky drops tell those
why no roll happened for them. Inferred, as no source has the rule (the
owner's "present near the unique and dealt damage, one award per account
per kill, within the unique's level band"):

  - dealt damage: a row of the native contribution table, the one the EXP
    and loot split read, with pets credited to their owner;
  - present: in the roster, alive, in the unique's world and within the
    party share range of where it died (withinPartyRewardRange);
  - one per account: an account with several characters in the kill earns
    once, on its top contributor;
  - the band: nasrun.WithinTokenBand of the unique's level.

================
*/
func (rt *Runtime) nasrunTokenEarners(division string, roster rewardRoster, impact simulation.MonsterDamageResult, at simulation.Spawn, now int64) (earners []nasrunTokenEarner, bandSkipped []nasrunTokenEarner) {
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
		if !nasrun.WithinTokenBand(rewardLevel(c), int64(impact.Instance.Ref.Level)) {
			bandSkipped = append(bandSkipped, nasrunTokenEarner{gid: gid, character: c, damage: dealt})
			continue
		}
		key := c.AccountID
		if key == "" {
			// A character with no account is its own earner.
			key = fmt.Sprintf("char:%d", c.ID)
		}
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
	orderNasrunEarners(bandSkipped)
	return earners, bandSkipped
}

/*
================
orderNasrunEarners

The roster's stable order, damage then GID, for the earners and for
the contributors the band leaves out alike.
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
carries its points (its own cap rule pays it); a Forgotten World boss
plan (fgw_honor.go) is priced by the engine and carries none.
================
*/
type killHonorPlan struct {
	character *enterworld.Character
	points    int64
	ref       string
	source    string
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
	earners, _ := rt.nasrunTokenEarners(division, roster, impact, at, now)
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
Forgotten World boss plan goes to earnFGWBossHonor; a unique-kill plan:
one Unranked award per earner (permanent balance only, #5860 decision
4), cut to what the source's daily cap leaves, counted in the honor
ledger over the token day. The cap notice goes to an earner whose
award fills the day. A refused award is logged and dropped: a kill has
no unpaid row to retry from, and the engine's own catch-up makes the
schedule-behind refusal a breath, not a loss worth a queue.
================
*/
func (rt *Runtime) payNasrunUniqueHonor(actor *enterworld.Character, settlement *monsterSettlement, now int64) {
	plans := settlement.uniqueHonor
	if len(plans) == 0 {
		return
	}
	settlement.uniqueHonor = nil
	if rt.HonorAwards == nil {
		return
	}
	fromMs, toMs := nasrun.TokenDayWindow(nasrun.TokenDay(time.UnixMilli(now).UTC()))
	for _, plan := range plans {
		if plan.source == honor.SourceFGWBoss {
			rt.earnFGWBossHonor(plan)
			continue
		}
		if plan.source == honor.SourceServerMission {
			rt.earnMissionHonor(plan)
			continue
		}
		c := plan.character
		today, err := rt.HonorAwards.AwardedBetween(nasrunUniqueHonorSource, c.ID, fromMs, toMs)
		if err != nil {
			log.WithError(err).Warn("nasrun: unique-kill honor count failed; the award is dropped")
			continue
		}
		grant := min(plan.points, nasrun.TokenDailyCap-today)
		if grant <= 0 {
			continue
		}
		result, err := rt.HonorAwards.Award(honor.Award{
			CharacterID: c.ID, Source: nasrunUniqueHonorSource, Ref: plan.ref, Points: grant, Unranked: true,
		})
		if err != nil {
			if !errors.Is(err, honor.ErrScheduleBehind) {
				log.WithError(err).Warn("nasrun: unique-kill honor refused; the award is dropped")
			}
			continue
		}
		if result.Granted == 0 || today+result.Granted < nasrun.TokenDailyCap {
			continue
		}
		frame := sookBanner(fmt.Sprintf(nasrunHonorCapNotice, nasrun.TokenDailyCap))
		if actor != nil && c.ID == actor.ID {
			settlement.actorFrames = append(settlement.actorFrames, frame)
		} else {
			settlement.others = append(settlement.others, RecipientFrames{CharacterID: c.ID, Frames: []wire.Frame{frame}})
		}
	}
}
