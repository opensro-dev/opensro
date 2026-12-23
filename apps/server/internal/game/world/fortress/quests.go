/*
===========================================================================

quests.go - the siege quests' table and each player's counts (#4979)

Port-only, not native to v1.150: the v1.188 server rewards deeds in a
fortress war. A structure, flag or headquarters pays every time; guard and
player kills count up and pay at each step (_RefSiegeQuest and
_RefSiegeQuestReward, the same rows in both later shard backups). There is
nothing to accept and the later server sends no progress, only the reward.

The later server keeps the counts in memory, so they are not saved here
either. Each war starts them from nothing.

===========================================================================
*/
package fortress

import (
	"math"
	"os"
	"strings"
	"sync"
)

// EnvFortressQuests turns the siege quests on; the build stages the reward
// items under the same switch.
const EnvFortressQuests = "SRO_FORTRESS_QUESTS"

// SiegeDeed is what was done, by the later server's target type.
type SiegeDeed uint8

const (
	DeedNone SiegeDeed = iota
	DeedGuardTower
	DeedGate
	DeedFortStone
	DeedFlag
	DeedHeadquarters
	DeedGuard
	DeedPlayer
	siegeDeedCount
)

const (
	questDamageItem  = "ITEM_ETC_SIEGE_DAMAGE_UP"
	questDefenceItem = "ITEM_ETC_SIEGE_DEFENSE_UP"
	questSpeedItem   = "ITEM_ETC_SIEGE_SPEED_UP"
	questParryItem   = "ITEM_ETC_SIEGE_EVATION_SCROLL"
	questHitItem     = "ITEM_ETC_SIEGE_HIT_SCROLL"
)

/*
================
SiegeQuest

One reward step. Points multiply the level's monster experience basis into
skill experience. Item is "" where the step pays none.
================
*/
type SiegeQuest struct {
	Deed   SiegeDeed
	Count  uint8
	Points int64
	Item   string
}

var siegeQuests = []SiegeQuest{
	{Deed: DeedGuardTower, Count: 1, Points: 15},
	{Deed: DeedGate, Count: 1, Points: 15},
	{Deed: DeedFortStone, Count: 1, Points: 25},
	{Deed: DeedFlag, Count: 1, Points: 10},
	{Deed: DeedHeadquarters, Count: 1, Points: 10},
	{Deed: DeedGuard, Count: 10, Points: 3, Item: questParryItem},
	{Deed: DeedGuard, Count: 20, Points: 7, Item: questHitItem},
	{Deed: DeedGuard, Count: 30, Points: 10, Item: questSpeedItem},
	{Deed: DeedPlayer, Count: 10, Points: 10, Item: questParryItem},
	{Deed: DeedPlayer, Count: 30, Points: 20, Item: questHitItem},
	{Deed: DeedPlayer, Count: 60, Points: 30, Item: questDamageItem},
	{Deed: DeedPlayer, Count: 100, Points: 40, Item: questDefenceItem},
}

/*
================
QuestsEnabled
================
*/
func QuestsEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(EnvFortressQuests))) {
	case "1", "on", "true":
		return true
	}
	return false
}

/*
================
accumulates

Kills add up through the war; every other deed pays each time.
================
*/
func (deed SiegeDeed) accumulates() bool {
	return deed == DeedGuard || deed == DeedPlayer
}

/*
================
QuestBook

Every player's deed counts in the running war.
================
*/
type QuestBook struct {
	mu     sync.Mutex
	counts map[questKey][siegeDeedCount]uint8
}

type questKey struct {
	division  string
	character int64
}

/*
================
QuestBook.Record

Counts one deed and answers the step it completes, if any. The count stops
at its byte's end: natively it wraps, which would pay a player's first step
again at 266 kills.
================
*/
func (b *QuestBook) Record(division string, character int64, deed SiegeDeed) (SiegeQuest, bool) {
	if deed == DeedNone || deed >= siegeDeedCount {
		return SiegeQuest{}, false
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	key := questKey{division, character}
	counts := b.counts[key]
	if counts[deed] == math.MaxUint8 {
		return SiegeQuest{}, false
	}
	counts[deed]++
	quest, done := questAt(deed, counts[deed])
	if done && !deed.accumulates() {
		counts[deed] = 0
	}
	if b.counts == nil {
		b.counts = map[questKey][siegeDeedCount]uint8{}
	}
	b.counts[key] = counts
	return quest, done
}

/*
================
questAt
================
*/
func questAt(deed SiegeDeed, count uint8) (SiegeQuest, bool) {
	for _, quest := range siegeQuests {
		if quest.Deed == deed && quest.Count == count {
			return quest, true
		}
	}
	return SiegeQuest{}, false
}

/*
================
QuestBook.Reset

A division's war is over.
================
*/
func (b *QuestBook) Reset(division string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for key := range b.counts {
		if key.division == division {
			delete(b.counts, key)
		}
	}
}
