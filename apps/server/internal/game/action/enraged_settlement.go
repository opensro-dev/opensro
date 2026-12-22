/*
===========================================================================

enraged_settlement.go - an Enraged unique's death pays its ranks

Port-only, custom (SRO_SERVER_MISSIONS, the Enraged ranked rewards;
owner, 2026-12-22). Inside the fatal hit's door the native settlement
asks here first. With the event's answer (enraged_rewards.go) and at
least one eligible entry (enraged_ranking.go):

  - rank 1 takes the unique's classic loot, planned once and at its
    representative's level as the native winner's would be (equipment,
    Star seals, Magic POP, gold, alchemy materials: no rate moves);
    with the event's seals table, without the native Moon and Sun and
    the seal pity (enraged_loot.go);
  - every lower rank its own draw of the ordinary loot, each item kept
    at the rank's chance, with no once-per-kill hook;
  - every ranked entry its table seals (Moon and Sun at the level cap's
    degree) and its own bonus picks, both drawn by the event;
  - every drop is reserved to its rank's beneficiaries for the
    reservation (grounditem.Reservation), shown as its representative's,
    and each other beneficiary is told after the kill publishes that
    it may take it (0x31E2, the native ownership release, sent to it
    alone).

Everything else stays native and keyed on the native winner: the EXP
split, the unique's killer (kill history, notice, tracker), the PK
relief. With no answer, or nobody eligible, the death is a native one:
the native winner's loot under the native 30 s reservation, no bonus
(and, under an honor table, no unique honor: enraged_honor.go).

===========================================================================
*/
package action

import (
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// enragedRevealPayload is the 0x31E2 payload: the drop's gid.
const enragedRevealPayload = 4

/*
================
enragedOutcome

The ranked places and the event's answer for one death.
================
*/
type enragedOutcome struct {
	places []enragedPlace
	answer EnragedRewards
	until  time.Time
	// countSeals is whether each rank's committed seals count on the
	// weekly seal board and the Sun count (sealboard.go, sundrops.go):
	// the settlement's countSeals for a unique no GM spawned.
	countSeals bool
}

/*
================
settleEnragedRanks

The ranks an Enraged unique's death pays; nil for a native death (not
an Enraged unique, no answer, nobody eligible). ownHonor: the event has
an honor table, so the death never plans the native unique honor, even
when it ranked nobody (enraged_honor.go). Asks the event once.
================
*/
func (rt *Runtime) settleEnragedRanks(division string, roster rewardRoster, impact simulation.MonsterDamageResult, pose monster.Pose, now int64) (outcome *enragedOutcome, ownHonor bool) {
	if len(impact.EnragedLedger) == 0 || rt.EnragedUniqueKilled == nil {
		return nil, false
	}
	answer := rt.EnragedUniqueKilled(EnragedKill{Division: division, Gid: impact.Instance.Gid, NowMs: now})
	if !answer.Known || len(answer.Bonus) == 0 {
		return nil, false
	}
	ownHonor = len(answer.Honor) > 0
	places := rankEnraged(enragedRankInput{
		ledger: impact.EnragedLedger, roster: roster, rules: answer.Eligibility, ranks: len(answer.Bonus), minShareBP: answer.MinShareBP,
		world: killWorld(impact), died: simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z}, nowMs: now,
		poseOf: func(a rewardActor) simulation.Spawn { return rt.rewardActorPose(division, a, now) },
	})
	rt.reportEnragedRanking(division, impact.Instance.Gid, places)
	if len(places) == 0 {
		return nil, ownHonor
	}
	return &enragedOutcome{places: places, answer: answer, until: time.UnixMilli(now).Add(answer.Reservation)}, ownHonor
}

/*
================
killWorld

The world instance the unique died in: its population's, the main
world for the zero population.
================
*/
func killWorld(impact simulation.MonsterDamageResult) uint32 {
	if impact.Population.ID == 0 {
		return domain.DefaultWorldInstance
	}
	return uint32(impact.Population.ID)
}

/*
================
enragedOutcome.reserve

Reserves rank place's drops to its beneficiaries until the window ends.
A drop the plan made for another owner (none today) keeps its own rules.
================
*/
func (o *enragedOutcome) reserve(place enragedPlace, drops []grounditem.Item) []grounditem.Item {
	owner := enterworld.ObjectIDForCharacter(place.representative.character)
	members := make([]uint32, 0, len(place.beneficiaries))
	for _, a := range place.beneficiaries {
		members = append(members, enterworld.ObjectIDForCharacter(a.character))
	}
	reservation := grounditem.NewReservation(members, place.share)
	for i := range drops {
		if drops[i].OwnerJID != owner {
			continue
		}
		drops[i].OwnerUntil, drops[i].Reserved = o.until, reservation
	}
	return drops
}

/*
================
enragedOutcome.classicMode

How rank 1's classic loot is planned: without the native Moon and Sun
and the pity when the event's seals table pays them; native otherwise
and for a native death (a nil outcome).
================
*/
func (o *enragedOutcome) classicMode() lootPlanMode {
	return lootPlanMode{enragedSeals: o != nil && o.answer.Seals != nil}
}

/*
================
payEnragedBonus

Lands every rank's own rewards at the death, each rank's reserved to it:
its table seals, a lower rank's ordinary draw, its bonus picks. Each
rank's committed seals count for its representative, as the classic
loot's count for rank 1's (sealboard.go: every sealed item committed
monster loot pays is counted once for its representative).
================
*/
func (rt *Runtime) payEnragedBonus(division string, o *enragedOutcome, impact simulation.MonsterDamageResult, pose monster.Pose, now int64) []grounditem.Item {
	at := simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z, Angle: pose.Heading}
	var out []grounditem.Item
	for i, place := range o.places {
		if i >= len(o.answer.Bonus) {
			break
		}
		rep := place.representative.character
		planned := rt.enragedRankDrops(o, i, rep, impact, pose, now)
		bonus := rt.planTreasureChestDrops(rep, TreasureChestReward{Items: o.answer.Bonus[i]}, at, now)
		for j := range bonus {
			planned = append(planned, rt.scatterMonsterDrop(bonus[j], at, impact.Instance.Rarity()))
		}
		_, drops, _ := rt.applyMonsterKillInsideDoor(division, rep, 0, 0, impact.Instance.Gid, o.reserve(place, planned), sealPityDelta{}, now)
		if o.countSeals {
			rt.countSealDrops(rep, drops, now)
			rt.countSunDrops(rep, drops, now)
		}
		out = append(out, drops...)
	}
	return out
}

/*
================
Runtime.enragedRankDrops

Rank i's table seals and, below rank 1, its own ordinary draw kept at
the rank's chance.
================
*/
func (rt *Runtime) enragedRankDrops(o *enragedOutcome, i int, rep *enterworld.Character, impact simulation.MonsterDamageResult, pose monster.Pose, now int64) []grounditem.Item {
	var planned []grounditem.Item
	at := simulation.Spawn{RegionID: pose.RegionID, X: pose.X, Y: pose.Y, Z: pose.Z, Angle: pose.Heading}
	if i < len(o.answer.Seals) {
		planned = rt.prepareEnragedSeals(rep, impact.Instance, at, time.UnixMilli(now), o.answer.Seals[i])
	}
	if i == 0 || i >= len(o.answer.OrdinaryKeepPPM) {
		return planned
	}
	ordinary, _ := rt.planKillLoot(rep, impact.Instance, pose, now, lootPlanMode{ordinaryOnly: true})
	return append(planned, rt.keepEnragedOrdinary(ordinary, o.answer.OrdinaryKeepPPM[i])...)
}

/*
================
queueEnragedReveals

Tells each beneficiary other than a drop's shown owner that it may take
the drop (the native ownership release frame, to it alone). Queued for
the action tick, so it follows the drops' spawn whichever lane killed
the unique; a beneficiary out of sight ignores it and meets the drop
ownerless later (grounditem.Item.PresentedTo).
================
*/
func (rt *Runtime) queueEnragedReveals(division string, o *enragedOutcome, drops []grounditem.Item) {
	ids := map[uint32]int64{}
	for _, place := range o.places {
		for _, a := range place.beneficiaries {
			ids[enterworld.ObjectIDForCharacter(a.character)] = a.character.ID
		}
	}
	var recipients []RecipientFrames
	byMember := map[uint32]int{}
	for _, d := range drops {
		frame := wire.Frame{Opcode: wire.OpGroundOwnershipExpired, Payload: wire.NewWriter(enragedRevealPayload).U32(d.Gid).Payload()}
		for _, gid := range d.Reserved.Members() {
			if gid == d.OwnerJID {
				continue
			}
			i, seen := byMember[gid]
			if !seen {
				i = len(recipients)
				byMember[gid] = i
				recipients = append(recipients, RecipientFrames{CharacterID: ids[gid]})
			}
			recipients[i].Frames = append(recipients[i].Frames, frame)
		}
	}
	rt.queueMonsterLegFrames(recipientDivisionFrames(division, recipients))
}
