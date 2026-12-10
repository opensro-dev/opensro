/*
===========================================================================

fgw_honor.go - the Activity Honor a Forgotten World boss kill pays

Port-only, custom (wave 1 "Earn, Don't Buy", slice 2). A Forgotten
World boss is a grade-3 unique killed inside a Forgotten World layer
(temple.Band names the layer). Its kill pays the fgw-boss award to
every present fighter who:

	dealt it damage (a row of the kill's contribution table), or
	healed a party member during the fight, while in a party with
	one of those who dealt damage

Present is the unique-kill rule's (nasrunTokenEarners): in the kill's
roster, alive, in the boss's world and within the party share range of
where it died. Unlike that award there is no level band and no
once-per-account rule: the spec pays "per party member".

"During the fight" is the last fgwBossHealWindowMs before the kill: the
kill's contribution table carries no first-hit time, and a healer who
kept the fighters up heals again well inside a minute (an inference).
Only a heal inside a Forgotten World layer on the healer's own party
member is noted, so the tally holds the layers' healers only.

The plans ride the settlement's kill honor beside the unique-kill award
(settlement.uniqueHonor) and are paid after the kill's door through
honor.Engine.Earn, so an unpriced source pays nothing and the daily cap
holds. Without the honor engine nothing is noted or planned.

===========================================================================
*/
package action

import (
	"fmt"
	"sort"
	"sync"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
)

const (
	// fgwBossHealWindowMs is how long before the kill a party heal
	// still counts as the fight's (an inference; see the header).
	fgwBossHealWindowMs = 60_000
	// fgwBossHonorRef names one kill in the honor ledger: the boss's
	// codename, its object id and the kill time.
	fgwBossHonorRef = "fgw:%s:%d:%d"
)

/*
================
fgwHealTally

When each Forgotten World healer last healed a party member.
================
*/
type fgwHealTally struct {
	mu     sync.Mutex
	lastMs map[int64]int64
}

/*
================
fgwBossKill

What one kill's earner test reads: where and when the boss died, in
which world, and who dealt it damage.
================
*/
type fgwBossKill struct {
	division string
	world    uint32
	at       simulation.Spawn
	now      int64
	dealers  map[uint32]bool
}

/*
================
inForgottenWorld

Whether a population or character world is a Forgotten World layer.
================
*/
func inForgottenWorld(world instance.ID) bool {
	_, _, banded := temple.Band(int(world.Definition()))
	return banded
}

/*
================
noteFGWHeal

The heal hook (skillHealAmounts): a heal by one character on another
member of their party, inside a Forgotten World layer.
================
*/
func (rt *Runtime) noteFGWHeal(division string, healer, patient *enterworld.Character, nowMs int64) {
	if rt.HonorAwards == nil || healer == nil || patient == nil || healer.ID == patient.ID {
		return
	}
	if !inForgottenWorld(instance.ID(domain.CharacterWorldInstance(healer))) {
		return
	}
	party := rt.rewardPartyOf(division, enterworld.ObjectIDForCharacter(healer))
	if party == nil || !partyHolds(party, enterworld.ObjectIDForCharacter(patient)) {
		return
	}
	rt.fgwHeals.mu.Lock()
	defer rt.fgwHeals.mu.Unlock()
	if rt.fgwHeals.lastMs == nil {
		rt.fgwHeals.lastMs = map[int64]int64{}
	}
	rt.fgwHeals.lastMs[healer.ID] = nowMs
}

/*
================
healedDuringFight
================
*/
func (rt *Runtime) healedDuringFight(characterID, nowMs int64) bool {
	rt.fgwHeals.mu.Lock()
	defer rt.fgwHeals.mu.Unlock()
	healed, ok := rt.fgwHeals.lastMs[characterID]
	return ok && nowMs-healed <= fgwBossHealWindowMs
}

/*
================
partyHolds
================
*/
func partyHolds(party *RewardParty, gid uint32) bool {
	for _, member := range party.Members {
		if member == gid {
			return true
		}
	}
	return false
}

/*
================
partyHoldsAny
================
*/
func partyHoldsAny(party *RewardParty, gids map[uint32]bool) bool {
	if party == nil {
		return false
	}
	for _, member := range party.Members {
		if gids[member] {
			return true
		}
	}
	return false
}

/*
================
planFGWBossHonor

The fgw-boss awards a fatal hit on a Forgotten World boss plans, in
object id order; none for any other kill. No frames and no writes: the
door's transaction stays the kill's own.
================
*/
func (rt *Runtime) planFGWBossHonor(division string, roster rewardRoster, impact simulation.MonsterDamageResult, at simulation.Spawn, now int64) []killHonorPlan {
	if rt.HonorAwards == nil || !impact.Fatal || impact.Instance.GMSpawned {
		return nil
	}
	if !monster.RarityAnnounces(impact.Instance.Rarity()) || !inForgottenWorld(impact.Population.ID) {
		return nil
	}
	kill := fgwBossKill{division: division, world: uint32(impact.Population.ID), at: at, now: now,
		dealers: make(map[uint32]bool, len(impact.Contributions))}
	for _, row := range impact.Contributions {
		if row.Damage > 0 {
			kill.dealers[row.CreditGID] = true
		}
	}
	gids := make([]uint32, 0, len(roster.actors))
	for gid, a := range roster.actors {
		if rt.fgwBossEarner(kill, gid, a) {
			gids = append(gids, gid)
		}
	}
	sort.Slice(gids, func(i, j int) bool { return gids[i] < gids[j] })
	ref := fmt.Sprintf(fgwBossHonorRef, impact.Instance.Ref.BaseCodename(), impact.Instance.Gid, now)
	plans := make([]killHonorPlan, 0, len(gids))
	for _, gid := range gids {
		plans = append(plans, killHonorPlan{character: roster.actors[gid].character, ref: ref, source: honor.SourceFGWBoss})
	}
	return plans
}

/*
================
fgwBossEarner

Whether one roster actor earns: present at the kill, and a damage
dealer or a healer of a damage dealer's party.
================
*/
func (rt *Runtime) fgwBossEarner(kill fgwBossKill, gid uint32, a rewardActor) bool {
	if a.world != kill.world || !enterworld.CharacterAlive(a.character) {
		return false
	}
	if !withinPartyRewardRange(kill.at, rt.rewardActorPose(kill.division, a, kill.now)) {
		return false
	}
	if kill.dealers[gid] {
		return true
	}
	return partyHoldsAny(a.party, kill.dealers) && rt.healedDuringFight(a.character.ID, kill.now)
}

/*
================
earnFGWBossHonor

One planned award through the engine, after the kill's door; a refusal
is logged and dropped, since the kill has nothing to retry from.
================
*/
func (rt *Runtime) earnFGWBossHonor(plan killHonorPlan) {
	if rt.HonorAwards == nil {
		return
	}
	_, err := rt.HonorAwards.Earn(honor.Earning{CharacterID: plan.character.ID, Source: plan.source, Ref: plan.ref})
	if err != nil {
		log.WithError(err).Warn("fgw boss honor: award refused")
	}
}
