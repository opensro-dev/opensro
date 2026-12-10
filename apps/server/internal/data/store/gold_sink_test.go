/*
===========================================================================

gold_sink_test.go - the committed-gold observer sees each committed
change with its reason (#6176)

===========================================================================
*/
package store

import (
	"testing"
)

/*
================
TestGoldSinkSeesCommittedChanges

Every door's committed gold change reaches the observer once, signed,
with the ledger's reason.
================
*/
func TestGoldSinkSeesCommittedChanges(t *testing.T) {
	t.Parallel()

	s := openTest(t, t.TempDir(), newTestClock())
	c := newLedgerCharacter(t, s, "SinkOne", 1000)
	var seen []GoldChange
	s.SetGoldChangeSink(func(changes []GoldChange) {
		for _, change := range changes {
			if change.CharacterID == c.ID {
				seen = append(seen, change)
			}
		}
	})
	setGoldIn(s, c, "shop-transaction", 700)
	setGoldIn(s, c, "pickup-gold 1/2", 760)
	s.UpdateCharacter(c, "move", func() bool {
		c.Level = new(int64)
		return true
	})
	if len(seen) != 2 || seen[0].Reason != "shop_buy" || seen[0].Gold != -300 || seen[1].Reason != "monster_gold" || seen[1].Gold != 60 {
		t.Fatalf("observed %+v, want shop_buy -300 then monster_gold 60", seen)
	}
}
