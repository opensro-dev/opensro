/*
===========================================================================

styria_reward.go - Styria Clash match rewards: who is paid, and the paying

Slice 4 of epic #3648. When the match clock decides the outcome
(styria_match.go), every participant still standing in the match is
owed the later client's GROUP_ARENA_JOB_WAR rewards (the table
itself lives in world/styria): job EXP by outcome, the level-banded
skill exp whatever the outcome, and resurrection scrolls in place of the
later client's rune seals and stones (owner 2026-12-25).
The later client delivers the items with its Styria letters
(UIIT_STYRIA_SERVER_WIN/DRAW/LOSE_REWARD), but the v1.150 mailbox
carries text only, so the items ride the operator grant lane like the flag war's trophy (flagwar_match.go)
and the exps are granted on the spot; the letter texts and the
result window are the client slice's to draw. The achievement line
(UIIT_STT_ACHIEVE_TYPE_19_WIN_STYRIA) has no system to hook in this
port and stays unimplemented, as the epic's slice survey recorded.

Paying runs off the match lock, from the match tick's drain, in the
flag war's shape: winners are collected under the match lock when
the outcome lands and paid here, with no lane held - the grant lane
takes the division lock itself. Items that do not fit wait for bag room
(heldreward.go). The reward items are not in the
tree's item data yet (the data import is the next slice); until a
codename resolves, that item is skipped with one log line per
match, and the exps pay regardless.

===========================================================================
*/

package action

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/achievement"

	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/styria"
)

// One participant's result, read off the match outcome and their
// side. The reward table is keyed by it.
const (
	styriaResultWin = iota
	styriaResultLose
	styriaResultDraw
)

/*
================
styriaResultFor

One side's result in a decided match: a draw draws for everyone,
else the outcome's side wins and the other loses. An undecided
match (styriaOutcomeOpen) reads as a draw - the caller never asks
before the clock, so it cannot pay early by accident.
================
*/
func styriaResultFor(outcome, side int) int {
	if outcome == styriaOutcomeDraw || outcome == styriaOutcomeOpen {
		return styriaResultDraw
	}
	if (outcome == styriaOutcomeHunters && side == styriaSideHunters) ||
		(outcome == styriaOutcomeThieves && side == styriaSideThieves) {
		return styriaResultWin
	}
	return styriaResultLose
}

/*
================
styriaRewardFor

One participant's reward: the job EXP for their result, the
level-banded skill exp (styria.RewardSkillExp - the same whatever
the result), and the result's scrolls. The arena coin is
never among them: the config group pays none (world/styria).
================
*/
func styriaRewardFor(result int, level int) (jobExp, skillExp int64, items []inventory.ItemAmount) {
	scrolls := uint32(styria.RewardResurrectionScrollsOther)
	switch result {
	case styriaResultWin:
		jobExp, scrolls = styria.RewardJobExpWin, styria.RewardResurrectionScrollsWin
	case styriaResultLose:
		jobExp = styria.RewardJobExpLose
	default:
		jobExp = styria.RewardJobExpDraw
	}
	// Bound, as the win's Gacha Card is: a losing alt feeds no market.
	return jobExp, styria.RewardSkillExp(level), []inventory.ItemAmount{
		{Codename: styria.ResurrectionScrollCodename, Count: scrolls, CharacterBound: true}}
}

/*
================
styriaDue

One entered participant owed a reward when the clock decided:
their name routes the grant, their side reads their result.
Collected under the match lock; paid by the drain.
================
*/
type styriaDue struct {
	name      string
	side      int
	fought    bool // a contributor (match_honor.go)
	itemsOnly bool // a contributor who fell: the items, not the exps
}

/*
================
styriaPayReward

Pay one due, with no lane held: the character's exps through the
progression updaters, their items through the operator grant
lane. A participant who left between the clock and the drain is
skipped.
================
*/
func (rt *Runtime) styriaPayReward(match *styriaMatch, due styriaDue) {
	c := rt.findCharacter(match.division, due.name)
	if c == nil {
		log.WithField("character", due.name).Warn("styria: reward skipped, the participant is gone")
		return
	}
	result := styriaResultFor(match.outcome, due.side)
	jobExp, skillExp, items := styriaRewardFor(result, int(rewardLevel(c)))
	if result == styriaResultWin {
		// Port-only (wave 1 slice 6): a win pays a bound Gacha Card.
		items = rt.styriaWinItems(match.division, due.name, append(items, rt.earnedGachaCards()...))
	} else if !due.fought || rt.takeEarned(match.division, due.name, earnCapStyriaOtherItems, 1, StyriaOtherItemsDailyLimit) == 0 {
		// The queue never closes: standing in it, or losing all day, pays
		// no scrolls.
		items = nil
	}
	rt.styriaGrantItems(match.division, due.name, items)
	if due.itemsOnly {
		return
	}
	rt.noteMatchWinAchievement(match.division, c, achievement.KindWinStyria, result == styriaResultWin)

	var frames []wire.Frame
	if rt.UpdateExperience != nil && skillExp > 0 {
		if granted, ok := rt.UpdateExperience(c, 0, skillExp, 0); ok {
			frames = append(frames, granted...)
		}
	}
	if granted, ok := rt.addJobExperience(match.division, c, jobExp); ok {
		frames = append(frames, granted...)
	}
	if len(frames) > 0 && rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(match.division, c.Name, frames)
	}
}

/*
================
styriaWinItems

A win's items while the character's day still pays them
(earn_daily_caps.go, owner 2026-12-11): past the day's wins the win
pays its exps only, so a main beside a losing alt farms no scrolls and
no cards. With the earned cards off the native table is uncapped.
================
*/
func (rt *Runtime) styriaWinItems(division, name string, items []inventory.ItemAmount) []inventory.ItemAmount {
	if !rt.GachaEarnSources || rt.takeEarned(division, name, earnCapStyriaWinItems, 1, styriaWinItemsDailyLimit) > 0 {
		return items
	}
	log.WithField("character", name).Infof("styria: win items withheld, the day's %d are paid", styriaWinItemsDailyLimit)
	return nil
}

/*
================
styriaGrantItems

The grants the item data knows, through the operator grant lane. A full
bag, a stall or a trade keeps them until they fit (heldreward.go).
================
*/
func (rt *Runtime) styriaGrantItems(division, name string, items []inventory.ItemAmount) {
	grantable, missing := rt.styriaGrantableItems(items)
	if len(missing) > 0 {
		log.WithField("items", missing).Warn("styria: reward items are not in the item data yet; skipped")
	}
	if len(grantable) == 0 {
		return
	}
	rt.grantOrHoldReward(division, name, grantable, "styria", "Styria Clash")
}

/*
================
styriaGrantableItems

The grants whose codename the tree's item data already knows.
The reward items arrive with their own data import
(scripts/content/styria_items_import.py, behind the same switch); a tree
built without it reports them missing here, never granted into a
refused batch that would also sink the items beside them.
================
*/
func (rt *Runtime) styriaGrantableItems(items []inventory.ItemAmount) (grantable []inventory.ItemAmount, missing []string) {
	for _, item := range items {
		if refs := rt.deps.ItemReferences(); refs != nil {
			if _, ok := refs.ItemRefByCodename(item.Codename); ok {
				grantable = append(grantable, item)
				continue
			}
		}
		missing = append(missing, item.Codename)
	}
	return grantable, missing
}

/*
================
styriaMatch.styriaRewardDuesLocked

The verdict's rewards: everyone still standing in the match is owed
the native reward; a contributor who fell is owed its items too (owner
2026-12-11, the honor's own rule, match_honor.go), so hiding no longer
pays better than fighting; with the earned rewards off (earnedRules
false) only the standing, as natively. The caller holds mu; the drain
pays off it.
================
*/
func (match *styriaMatch) styriaRewardDuesLocked(earnedRules bool) []styriaDue {
	var dues []styriaDue
	for _, id := range match.order {
		p := match.participants[id]
		if p == nil || (!p.entered && (!earnedRules || !match.honor.contributed[id])) {
			continue
		}
		dues = append(dues, styriaDue{name: p.registrant.Name, side: p.registrant.Side,
			fought: match.honor.contributed[id], itemsOnly: !p.entered})
	}
	return dues
}
