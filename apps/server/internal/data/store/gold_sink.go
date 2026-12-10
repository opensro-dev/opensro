/*
===========================================================================

gold_sink.go - the committed gold changes, handed to one observer

The economy ledger attributes every gold change at the door boundary
(economy_ledger.go, ledger_door.go): no gold path can be missed. The
achievement tracker (#6176) counts gold gained and spent from the
same rows, once they are committed, so it reads exactly what the
ledger keeps and never a change a failed commit dropped.

The observer runs where the rows are counted, which may hold the
store's lock: it must only queue the changes, never open a door.

===========================================================================
*/
package store

/*
================
GoldChange

One committed gold change: whose, in which division, the ledger's
reason for it, and the signed amount.
================
*/
type GoldChange struct {
	Division    string
	CharacterID int64
	Reason      string
	Gold        int64
}

/*
================
SetGoldChangeSink

Installs the committed-gold observer before the store serves
gameplay; nil removes it.
================
*/
func (s *Store) SetGoldChangeSink(sink func([]GoldChange)) {
	s.goldChangeSink = sink
}

/*
================
emitGoldChanges

Hands the committed rows to the observer, if one is installed.
================
*/
func (s *Store) emitGoldChanges(rows []ledgerRow) {
	if s.goldChangeSink == nil || len(rows) == 0 {
		return
	}
	changes := make([]GoldChange, 0, len(rows))
	for _, row := range rows {
		changes = append(changes, GoldChange{Division: row.division, CharacterID: row.charID, Reason: row.reason, Gold: row.gold})
	}
	s.goldChangeSink(changes)
}
