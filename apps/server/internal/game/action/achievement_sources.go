/*
===========================================================================

achievement_sources.go - where the tracked condition kinds come from
(#6176)

Each source names the event and queues it (achievement_queue.go); the
kill kind keeps its own settlement path (achievements.go). Every kind
the in-service table asks for and v1.150 can produce has a source
here; the trade kinds (21, 22) belong to a later job system v1.150
does not have, and those achievements read unavailable.

  - Gold gained and spent (kinds 0, 1): the economy ledger's committed
    rows (store/gold_sink.go). A mint is gold acquired, a burn is
    gold spent; a transfer between holders (exchange, stall, market,
    storage) moves gold without acquiring or spending it, so two
    characters passing gold back and forth cannot farm either kind.
    The staff's own grants and corrections and a new character's
    starting gold count for neither. The native counter is not in
    either binary we hold; this is the port's inference, recorded in
    questions.txt.
  - An item used by type (kind 6): a successful use's 0xB5BD answer
    echoes the item's type-flag word, which the use door checked
    against the bag row (itemuse.go), so it names the used item's
    TypeID1-4.
  - The character level (kind 8): the level hook, after the door that
    changed it.
  - A won Battle Arena, Styria Clash or Fortress War (kinds 17, 19,
    20): the match's own verdict. An arena or Styria win counts for
    every participant the verdict pays as a winner; a Fortress War
    counts for the war's qualified entrants on the holder's side (the
    war-end honor's own test), a defended fortress included.

===========================================================================
*/

package action

import (
	"encoding/binary"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/achievement"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// The 0xB5BD success answer's shape: [1 ok][u8 slot][u16 left][u16 type].
const (
	itemUseSuccessLen      = 6
	itemUseSuccessTypeWord = 4
)

// achievementGoldExcluded are the ledger reasons neither gold kind
// counts: the staff's grants and corrections, and starting gold.
// achievementGoldBuyback undoes an NPC sale rather than spending: it
// counts as no gold spent and takes its price back off gold acquired,
// so selling and buying back fills neither counter (the restore price
// is the sale's own while no tax is set).
var achievementGoldExcluded = map[string]bool{
	"gm_grant":        true,
	"operator_adjust": true,
	"starting_gold":   true,
}

const achievementGoldBuyback = "buyback"

/*
================
NoteGoldChange

The committed-gold observer's entry (wired to the store's
SetGoldChangeSink): queues a mint as gold acquired and a burn as gold
spent. Runs under the store's lock, so it only queues.
================
*/
func (rt *Runtime) NoteGoldChange(division string, characterID int64, reason string, gold int64) {
	if gold == 0 || achievementGoldExcluded[reason] {
		return
	}
	if reason == achievementGoldBuyback {
		refund := achievement.Event{Kind: achievement.KindGoldGain, Amount: uint64(-gold), Refund: true}
		rt.queueAchievementEvent(division, characterID, refund)
		return
	}
	gain := gold > 0
	switch domain.EconomyReasonKindAt(reason, gain) {
	case domain.EconomyKindMint:
		rt.queueAchievementEvent(division, characterID, achievement.Event{Kind: achievement.KindGoldGain, Amount: uint64(gold)})
	case domain.EconomyKindBurn:
		rt.queueAchievementEvent(division, characterID, achievement.Event{Kind: achievement.KindGoldUse, Amount: uint64(-gold)})
	}
}

/*
================
NoteLevelAchievements

The level hook's entry (wired beside OnCharacterLevelChanged): queues
a level event, which evaluates every level condition.
================
*/
func (rt *Runtime) NoteLevelAchievements(division string, c *enterworld.Character) {
	if c == nil {
		return
	}
	rt.queueAchievementEvent(division, c.ID, achievement.Event{Kind: achievement.KindCharLevel})
}

/*
================
noteItemUseAchievement

Queues an item use by type when the result is a use's success.
================
*/
func (rt *Runtime) noteItemUseAchievement(division string, c *enterworld.Character, result OpResult) {
	if c == nil {
		return
	}
	for _, frame := range result.Frames {
		if frame.Opcode != wire.OpItemUseResponse || len(frame.Payload) != itemUseSuccessLen || frame.Payload[0] != wire.ResultSuccess {
			continue
		}
		typeWord := binary.LittleEndian.Uint16(frame.Payload[itemUseSuccessTypeWord:])
		event := achievement.Event{Kind: achievement.KindItemUseType, TypeIDs: wire.UnpackTypeFlags(typeWord), Amount: 1}
		rt.queueAchievementEvent(division, c.ID, event)
		return
	}
}

/*
================
noteMatchWinAchievement

Queues one won match of the given kind (17, 19 or 20); a match the
character did not win counts nothing.
================
*/
func (rt *Runtime) noteMatchWinAchievement(division string, c *enterworld.Character, kind uint32, won bool) {
	if c == nil || !won {
		return
	}
	rt.queueAchievementEvent(division, c.ID, achievement.Event{Kind: kind, Amount: 1})
}

/*
================
noteFortressWarAchievements

The war end's win: every entrant of the war's tally who qualifies as
the honor does (level 80, ten minutes inside, a kill, assist or
structure hit) and stands on the holder's side, a defended fortress
included. Standing in the fortress world at the end is not enough: a
parked alt wins nothing. Without a tally (SRO_FORTRESS_WAR_REWARD
off) no war counts.
================
*/
func (rt *Runtime) noteFortressWarAchievements(division string, holder int64, war *fortressHonorWar) {
	if war == nil || holder == 0 {
		return
	}
	for characterID, entrant := range war.entrants {
		if !entrant.qualifies() || !rt.onFortressHolderSide(division, holder, entrant.guild) {
			continue
		}
		rt.queueAchievementEvent(division, characterID, achievement.Event{Kind: achievement.KindWinFortress, Amount: 1})
	}
}
