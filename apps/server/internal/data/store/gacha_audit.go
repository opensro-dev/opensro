/*
===========================================================================
gacha_audit.go - Magic POP attribution in the inventory transaction
===========================================================================
*/
package store

import (
	"fmt"
	"strconv"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
)

// One immutable fact per stage. Keep IDs lossless even beyond SQLite's
// signed integer range. Missing earlier stages stay visible in the view.
const gachaAuditSchema = `
CREATE TABLE IF NOT EXISTS gacha_card_events (
 division TEXT NOT NULL, card_id TEXT NOT NULL, stage TEXT NOT NULL,
 at_ms INTEGER NOT NULL, char_id INTEGER NOT NULL, source TEXT NOT NULL,
 entry_id INTEGER NOT NULL, target_ref INTEGER NOT NULL, target TEXT NOT NULL,
 threshold INTEGER NOT NULL, win_chance REAL NOT NULL, won INTEGER NOT NULL, reward_ref INTEGER NOT NULL,
 reward TEXT NOT NULL, quantity INTEGER NOT NULL,
 PRIMARY KEY (division,card_id,stage)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS gacha_card_stage_at ON gacha_card_events(stage,at_ms);
CREATE VIEW IF NOT EXISTS gacha_card_history AS
SELECT k.division, k.card_id, COALESCE(i.source,'unknown') AS source,
 d.at_ms AS dropped_ms, i.at_ms AS issued_ms, i.char_id AS issued_to,
 r.at_ms AS rolled_ms, r.char_id AS roller, r.entry_id, r.target_ref,
 r.target, r.threshold, r.win_chance, COALESCE(r.won,x.won) AS won,
 COALESCE(r.reward_ref,x.reward_ref) AS reward_ref,
 COALESCE(r.reward,x.reward) AS reward, COALESCE(r.quantity,x.quantity) AS quantity,
 x.at_ms AS redeemed_ms, x.char_id AS redeemer, x.reward_ref AS delivered_ref,
 x.reward AS delivered, x.quantity AS delivered_quantity
FROM (SELECT DISTINCT division,card_id FROM gacha_card_events) k
LEFT JOIN gacha_card_events d ON d.division=k.division AND d.card_id=k.card_id AND d.stage='drop'
LEFT JOIN gacha_card_events i ON i.division=k.division AND i.card_id=k.card_id AND i.stage='issue'
LEFT JOIN gacha_card_events r ON r.division=k.division AND r.card_id=k.card_id AND r.stage='roll'
LEFT JOIN gacha_card_events x ON x.division=k.division AND x.card_id=k.card_id AND x.stage='redeem';
`

// NoteGachaInDoor runs under the store lock. A legacy card gets an ID
// at play so its redemption can still be joined without guessing its origin.
func (s *Store) NoteGachaInDoor(c *domain.Character, event domain.GachaEvent) uint64 {
	for i := range s.door.open {
		before := &s.door.open[i]
		if before.c != c {
			continue
		}
		if event.CardID < domain.ItemRecordBase {
			event.CardID, _ = s.allocateItemRecordLocked()
		}
		if event.CardID == 0 {
			s.warnCardGap(event, "ID allocation exhausted")
			return 0
		}
		before.gacha = append(before.gacha, event)
		return event.CardID
	}
	if c == nil || !c.RuntimeOnly {
		s.warnCardGap(event, "no matching inventory transaction")
	}
	return event.CardID
}

// Warn once per store. A wiring error must be visible without logging
// player identifiers or producing a line for every subsequent card.
func (s *Store) warnCardGap(event domain.GachaEvent, reason string) {
	if s.items.warnedCardGap {
		return
	}
	s.items.warnedCardGap = true
	log.WithFields(log.Fields{"stage": event.Stage, "reason": reason}).Warn("Magic POP: missing card history")
}

// ReserveGachaDropInDoor allocates before ground insertion. A failed
// insertion may leave a gap but can never publish a drop or a pickup.
func (s *Store) ReserveGachaDropInDoor() uint64 {
	id, _ := s.allocateItemRecordLocked()
	return id
}

type cardFact struct {
	division     string
	charID, atMs int64
	event        domain.GachaEvent
}

// Ground spawns can commit without a bag delta. Keep their facts with
// the same pending transaction as inventory, ground and the ID counter.
func (s *Store) queueCardFacts(division string, before *doorBefore) {
	now := s.now().UnixMilli()
	for _, e := range before.gacha {
		s.items.cards = append(s.items.cards, cardFact{division, before.c.ID, now, e})
	}
}

func flushGachaEventsTx(tx sqlExecer, rows []cardFact) error {
	const query = `INSERT INTO gacha_card_events
 (division,card_id,stage,at_ms,char_id,source,entry_id,target_ref,target,threshold,win_chance,won,reward_ref,reward,quantity)
 SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?`
	// An old ground item or a player re-drop cannot acquire a Unique source.
	const pickup = query + ` WHERE EXISTS (SELECT 1 FROM gacha_card_events
 WHERE division=?1 AND card_id=?2 AND stage='drop')
 ON CONFLICT(division,card_id,stage) DO NOTHING`
	for _, row := range rows {
		e := row.event
		statement := query
		if e.Stage == domain.GachaIssue && e.Source == domain.GachaUnique {
			statement = pickup
		}
		_, err := tx.Exec(statement, row.division, strconv.FormatUint(e.CardID, 10), e.Stage, row.atMs, row.charID, e.Source,
			e.EntryID, e.TargetRef, e.Target, e.Threshold, e.WinChance, e.Won, e.RewardRef, e.Reward, e.Quantity)
		if err != nil {
			return fmt.Errorf("gacha card %d %s: %w", e.CardID, e.Stage, err)
		}
	}
	return nil
}

/*
================
Store.GachaIssuedByAccount

The cards one source issued since sinceMs, by account, over every
division. A daily limit seeds itself from it at boot: the issue facts
commit with the bag that took the cards, so a restart loses neither. A
character counts for the account that owns it now: one an operator moved
(TransferCharacterOwnership, offline) takes its cards along, and one
that no longer exists counts for nobody.
================
*/
func (s *Store) GachaIssuedByAccount(source string, sinceMs int64) (map[string]int, error) {
	issued := map[string]int{}
	db := s.honorDB()
	if db == nil {
		return issued, nil
	}
	type holder struct {
		division string
		charID   int64
	}
	accounts := map[holder]string{}
	for _, owner := range s.CharacterOwnerships() {
		accounts[holder{owner.DivisionID, owner.CharacterID}] = owner.AccountID
	}
	rows, err := db.Query(`SELECT division, char_id, count(*) FROM gacha_card_events
WHERE stage = ? AND at_ms >= ? AND source = ? GROUP BY division, char_id`, domain.GachaIssue, sinceMs, source)
	if err != nil {
		return nil, fmt.Errorf("count issued gacha cards: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var by holder
		var cards int
		if err := rows.Scan(&by.division, &by.charID, &cards); err != nil {
			return nil, fmt.Errorf("scan issued gacha cards: %w", err)
		}
		if account := accounts[by]; account != "" {
			issued[account] += cards
		}
	}
	return issued, rows.Err()
}
