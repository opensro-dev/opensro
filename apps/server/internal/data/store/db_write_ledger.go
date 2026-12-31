/*
===========================================================================

db_write_ledger.go - the ledgers' side of a character-writing transaction

A door with its own transaction (characterRowTx, db_write.go) notes the
gold, item and lost-row changes of each copy it writes (noteWrite) and
runs the commit check on them (reconcileCopies). Split from db_write.go,
which owns the transaction itself; ledger_door.go owns the one diff
both paths take.

===========================================================================
*/
package store

import "opensro.online/server/internal/domain"

/*
================
characterRowTx::noteWrite

The door wrote copy for division: the gold and item rows of the live
record becoming the copy join this transaction. The before is the live
record, or this transaction's earlier write of the same character, so
a change is never counted twice; a rolled-back door drops its rows.
================
*/
func (w *characterRowTx) noteWrite(division string, copy *domain.Character) {
	s := w.store
	live := s.characterByIDLocked(division, copy.ID)
	if live == nil {
		// A row the roster does not hold (a fixture writing a detached
		// record): nothing to attribute it to.
		return
	}
	var before *doorBefore
	for i := range w.writes {
		if w.writes[i].c == live {
			before = &w.writes[i]
		}
	}
	if before == nil {
		w.writes = append(w.writes, doorBefore{
			c: live, gold: ledgerGold(live), items: domain.AppendItemRowCounts(nil, live),
			unique: domain.AppendUniqueRows(nil, live), rowsKnown: true,
		})
		before = &w.writes[len(w.writes)-1]
	}
	gold, moved, items := s.ledgerRowsLocked(w.label, division, before, copy)
	if moved {
		w.goldRows = append(w.goldRows, gold)
	}
	w.itemRows = append(w.itemRows, items...)
	before.gold = ledgerGold(copy)
	before.items = domain.AppendItemRowCounts(before.items, copy)
	before.unique = domain.AppendUniqueRows(before.unique, copy)
}

/*
================
characterRowTx::reconcileCopies

The commit check (ledger_door.go) for this transaction's written
copies: each must differ from its committed copy by exactly the rows
the writes noted. beginTxLocked wrote every pending row before this
transaction opened, so these notes are all there are.
================
*/
func (w *characterRowTx) reconcileCopies() {
	if len(w.copies) == 0 {
		return
	}
	s := w.store
	noted := notedByCharacter(w.goldRows, w.itemRows)
	_ = visitSorted(w.copies, lessCharacterKey, func(key committedCharacterKey, written *domain.Character) error {
		committed, known := s.committedRows[key]
		if !known {
			return nil
		}
		gold, moved, items := s.reconcileWriteLocked(key, committed, written, noted[key])
		if moved {
			w.goldRows = append(w.goldRows, gold)
		}
		w.itemRows = append(w.itemRows, items...)
		return nil
	})
}
