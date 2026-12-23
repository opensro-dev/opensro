/*
===========================================================================

fortress_quests.go - a siege quest's doer and its pay (#4979)

Port-only, not native to v1.150, behind SRO_FORTRESS_QUESTS; the steps are
world/fortress/quests.go. As in the v1.188 server the deed belongs to the
player who dealt the target the most damage. When that player is gone a
fallen player's killer takes it, and an object's next best attacker does
(natively its killer too). Alone, the doer takes the item and the points at its own
level. In a party each living member in the doer's world within 1,000 takes
one item each and an equal share of the points at the party's level. An
item that does not fit, or meets an open stall or exchange, is lost, and the
player hears 0x385F 0x18.

Damage counts for one life in one fortress, whoever ends that life. The later
server forgets it only when a player lands the last blow, so after a guard's
kill the next life's deed could go to the last one's attacker.

A death only queues its deed. The tick pays it, before a fallen fort stone
can send the attackers away.

INFERENCE: the later server also counts a player killed outside the war.
Its other deeds cannot happen then, so here every deed needs a fortress at
war.

===========================================================================
*/
package action

import (
	"cmp"
	"slices"
	"sync"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

// siegeRewardLost is 0x385F's kind for an item the bag had no room for. The
// port adds siegeRewardBusy behind it when an open stall or exchange held the bag.
const (
	siegeRewardLost uint8 = 0x18
	siegeRewardBusy uint8 = 1
)

/*
================
siegeDeed

One deed to pay, its possible doers in the order they are asked.
================
*/
type siegeDeed struct {
	division string
	kind     fortress.SiegeDeed
	doers    []uint32
}

/*
================
playerDamage

What each attacker took from one player in this life, in one fortress. top
reached its damage first.
================
*/
type playerDamage struct {
	fortress   uint32
	byAttacker map[uint32]uint32
	top        uint32
}

type siegeVictim struct {
	division string
	gid      uint32
}

/*
================
siegeQuestLedger
================
*/
type siegeQuestLedger struct {
	book   fortress.QuestBook
	mu     sync.Mutex
	damage map[siegeVictim]*playerDamage
	deeds  []siegeDeed
}

/*
================
siegeQuestLedger.hurt
================
*/
func (l *siegeQuestLedger) hurt(victim siegeVictim, fortressID, attacker, damage uint32) {
	l.mu.Lock()
	defer l.mu.Unlock()
	row := l.damage[victim]
	if row == nil || row.fortress != fortressID {
		row = &playerDamage{fortress: fortressID, byAttacker: map[uint32]uint32{}}
		if l.damage == nil {
			l.damage = map[siegeVictim]*playerDamage{}
		}
		l.damage[victim] = row
	}
	row.byAttacker[attacker] += damage
	if row.byAttacker[attacker] > row.byAttacker[row.top] {
		row.top = attacker
	}
}

/*
================
siegeQuestLedger.endLife

Forgets the damage of the life that ended and returns it, nil for none.
================
*/
func (l *siegeQuestLedger) endLife(victim siegeVictim) *playerDamage {
	l.mu.Lock()
	defer l.mu.Unlock()
	row := l.damage[victim]
	delete(l.damage, victim)
	return row
}

/*
================
siegeQuestLedger.queue
================
*/
func (l *siegeQuestLedger) queue(deed siegeDeed) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.deeds = append(l.deeds, deed)
}

/*
================
siegeQuestLedger.due
================
*/
func (l *siegeQuestLedger) due() []siegeDeed {
	l.mu.Lock()
	defer l.mu.Unlock()
	due := l.deeds
	l.deeds = nil
	return due
}

/*
================
siegeQuestLedger.reset

The division's war is over: no count, damage or unpaid deed carries on.
================
*/
func (l *siegeQuestLedger) reset(division string) {
	l.book.Reset(division)
	l.mu.Lock()
	defer l.mu.Unlock()
	for victim := range l.damage {
		if victim.division == division {
			delete(l.damage, victim)
		}
	}
	kept := l.deeds[:0]
	for _, deed := range l.deeds {
		if deed.division != division {
			kept = append(kept, deed)
		}
	}
	l.deeds = kept
}

/*
================
noteSiegeDamage

Damage one player took from another in a fortress at war.
================
*/
func (rt *Runtime) noteSiegeDamage(division string, victim, attacker *enterworld.Character, damage int64) {
	if !rt.FortressQuests || attacker == nil || damage <= 0 || attacker.ID == victim.ID {
		return
	}
	id, ok := rt.activeBattleFortress(division, victim)
	if !ok {
		return
	}
	rt.siegeQuests.hurt(siegeVictim{division, enterworld.ObjectIDForCharacter(victim)}, id,
		enterworld.ObjectIDForCharacter(attacker), uint32(damage))
}

/*
================
noteSiegePlayerDeath

Every death ends the victim's row, wherever and however it came
(settlePlayerDeathInDoor). Only another player's kill in a fortress at war is
a deed.
================
*/
func (rt *Runtime) noteSiegePlayerDeath(division string, victim, killer *enterworld.Character) {
	if !rt.FortressQuests {
		return
	}
	row := rt.siegeQuests.endLife(siegeVictim{division, enterworld.ObjectIDForCharacter(victim)})
	if killer == nil || killer.ID == victim.ID {
		return
	}
	id, ok := rt.activeBattleFortress(division, victim)
	if !ok {
		return
	}
	deed := siegeDeed{division: division, kind: fortress.DeedPlayer}
	if row != nil && row.fortress == id {
		deed.doers = append(deed.doers, row.top)
	}
	deed.doers = append(deed.doers, enterworld.ObjectIDForCharacter(killer))
	rt.siegeQuests.queue(deed)
}

/*
================
noteSiegeObjectDeath

A structure, flag or guard fell in the war.
================
*/
func (rt *Runtime) noteSiegeObjectDeath(division string, row monster.Instance) {
	if !rt.FortressQuests || rt.Fortresses == nil {
		return
	}
	kind := siegeDeedOf(row.Ref)
	if kind == fortress.DeedNone || !rt.Fortresses.WarActive(division) {
		return
	}
	rt.siegeQuests.queue(siegeDeed{division: division, kind: kind, doers: rt.siegeContributors(division, row.Gid)})
}

/*
================
siegeContributors

An object's attackers, the most damage first.
================
*/
func (rt *Runtime) siegeContributors(division string, gid uint32) []uint32 {
	rows := rt.Monsters.Contributions(division, gid)
	slices.SortStableFunc(rows, func(a, b simulation.MonsterContribution) int { return cmp.Compare(b.Damage, a.Damage) })
	attackers := make([]uint32, 0, len(rows))
	for _, row := range rows {
		attackers = append(attackers, row.CreditGID)
	}
	return attackers
}

/*
================
impactDamage

A strike's full damage, as the later server records it: not cut to the
health that was left.
================
*/
func impactDamage(impacts []wire.SkillCastTargetImpact) int64 {
	var total int64
	for _, impact := range impacts {
		total += int64(impact.Damage)
	}
	return total
}

/*
================
siegeDeedOf

The later server's target types. A barricade and a tablet's monster are
none of them.
================
*/
func siegeDeedOf(ref monster.MonsterRef) fortress.SiegeDeed {
	if ref.Structure {
		switch ref.TypeID4 {
		case structureKindGuardTower:
			return fortress.DeedGuardTower
		case structureKindGate:
			return fortress.DeedGate
		case structureKindFortStone:
			return fortress.DeedFortStone
		case structureKindHeadquarters:
			return fortress.DeedHeadquarters
		}
		return fortress.DeedNone
	}
	switch {
	case !monster.SiegeGuardTidGate(ref.TidWord):
		return fortress.DeedNone
	case monster.SiegeFlag(ref):
		return fortress.DeedFlag
	case simulation.SiegeGuardKind(ref):
		return fortress.DeedGuard
	}
	return fortress.DeedNone
}

/*
================
paySiegeDeeds
================
*/
func (rt *Runtime) paySiegeDeeds(nowMs int64) {
	if !rt.FortressQuests {
		return
	}
	for _, deed := range rt.siegeQuests.due() {
		for _, paid := range rt.paySiegeDeed(deed, nowMs) {
			rt.pushSiegeQuestFrames(paid)
		}
	}
}

/*
================
siegeQuestReceipt

What one paid player hears.
================
*/
type siegeQuestReceipt struct {
	division  string
	character string
	frames    []wire.Frame
}

/*
================
paySiegeDeed

The receipts are the caller's to send, once the division lock is free.
================
*/
func (rt *Runtime) paySiegeDeed(deed siegeDeed, nowMs int64) []siegeQuestReceipt {
	unlock := rt.lockDivision(deed.division)
	defer unlock()
	doer := rt.siegeDoer(deed)
	if doer == nil {
		return nil
	}
	quest, done := rt.siegeQuests.book.Record(deed.division, doer.ID, deed.kind)
	if !done {
		return nil
	}
	paid, share := rt.siegeQuestShares(deed.division, doer, quest.Points, nowMs)
	receipts := make([]siegeQuestReceipt, 0, len(paid))
	for _, member := range paid {
		frames := append(rt.paySiegeQuestItem(deed.division, member, quest.Item), rt.paySiegeQuestPoints(member, share)...)
		receipts = append(receipts, siegeQuestReceipt{deed.division, member.Name, frames})
	}
	return receipts
}

/*
================
siegeDoer

The first of the deed's doers still inside a fortress at war.
================
*/
func (rt *Runtime) siegeDoer(deed siegeDeed) *enterworld.Character {
	for _, gid := range deed.doers {
		c := rt.findCharacterByGid(deed.division, gid)
		if _, ok := rt.activeBattleFortress(deed.division, c); ok {
			return c
		}
	}
	return nil
}

/*
================
siegeQuestShares

Who the step pays and the skill experience each one gets. Members out of
reach still divide the points, as natively.

INFERENCE: the party's level is its online members' average.
================
*/
func (rt *Runtime) siegeQuestShares(division string, doer *enterworld.Character, points, nowMs int64) ([]*enterworld.Character, int64) {
	party := rt.rewardPartyOf(division, enterworld.ObjectIDForCharacter(doer))
	if party == nil {
		return []*enterworld.Character{doer}, rt.siegeQuestExperience(rewardLevel(doer), points)
	}
	origin := rt.liveSpawn(simulation.WorldKey(division, doer.Name), doer, nowMs)
	var paid []*enterworld.Character
	var levels, online int64
	for _, gid := range party.Members {
		member := rt.findCharacterByGid(division, gid)
		snapshot := rt.characterSnapshot(division, member)
		if snapshot == nil {
			continue
		}
		levels += rewardLevel(snapshot)
		online++
		if enterworld.CharacterAlive(snapshot) && domain.CharacterWorldInstance(snapshot) == domain.CharacterWorldInstance(doer) &&
			withinPartyRewardRange(origin, rt.liveSpawn(simulation.WorldKey(division, snapshot.Name), snapshot, nowMs)) {
			paid = append(paid, member)
		}
	}
	if online == 0 {
		return nil, 0
	}
	return paid, rt.siegeQuestExperience(levels/online, points) / int64(len(party.Members))
}

/*
================
siegeQuestExperience
================
*/
func (rt *Runtime) siegeQuestExperience(level, points int64) int64 {
	levels := rt.deps.LevelData()
	if levels == nil {
		return 0
	}
	basis, ok := levels.MonsterExpBasis(level)
	if !ok {
		return 0
	}
	return basis * points
}

/*
================
paySiegeQuestPoints
================
*/
func (rt *Runtime) paySiegeQuestPoints(c *enterworld.Character, amount int64) []wire.Frame {
	if rt.GrantFixedSkillExperience == nil || amount <= 0 {
		return nil
	}
	var frames []wire.Frame
	rt.deps.Update(c, "siege-quest-points", func() bool {
		var changed bool
		frames, changed = rt.GrantFixedSkillExperience(c, amount)
		return changed
	})
	return frames
}

/*
================
paySiegeQuestItem

One reward item. A build that staged none of them pays the points alone.
================
*/
func (rt *Runtime) paySiegeQuestItem(division string, c *enterworld.Character, codename string) []wire.Frame {
	if codename == "" {
		return nil
	}
	refs := rt.deps.ItemReferences()
	if refs == nil {
		return nil
	}
	if ref, ok := refs.ItemRefByCodename(codename); !ok || ref == nil {
		log.WithField("item", codename).Warn("siege quest: the reward item is not in the item data; build with " + fortress.EnvFortressQuests)
		return nil
	}
	if rt.Stalls != nil && rt.Stalls.Keeping(division, c.Name) || rt.Exchanges != nil && rt.Exchanges.Trading(division, c.Name) {
		return []wire.Frame{{Opcode: opFortressWarState, Payload: []byte{siegeRewardLost, siegeRewardBusy}}}
	}
	var frames []wire.Frame
	granted := rt.deps.Update(c, "siege-quest-item", func() bool {
		rows, receipts, err := rt.PlanQuestInventory(c, nil, []inventory.ItemAmount{{Codename: codename, Count: 1}})
		if err != nil {
			return false
		}
		c.MissionInventory, frames = rows, receipts
		return true
	})
	if !granted {
		frames = []wire.Frame{{Opcode: opFortressWarState, Payload: []byte{siegeRewardLost}}}
	}
	return frames
}

/*
================
pushSiegeQuestFrames
================
*/
func (rt *Runtime) pushSiegeQuestFrames(paid siegeQuestReceipt) {
	if rt.PushCharacterFrames != nil && len(paid.frames) > 0 {
		rt.PushCharacterFrames(paid.division, paid.character, paid.frames)
	}
}
