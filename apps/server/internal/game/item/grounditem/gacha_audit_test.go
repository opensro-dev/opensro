/*
===========================================================================
gacha_audit_test.go - card origin survives an uncollected ground snapshot
===========================================================================
*/
package grounditem

import "testing"

func TestGachaOriginAcrossGroundRestore(t *testing.T) {
	const id = uint64(1<<56) + 1
	restored := itemFromPersisted(persistedFromItem(Item{RecordID: id, UniqueGacha: true}))
	if restored.RecordID != id {
		t.Fatal("lost ticket identity on ground restore")
	}
}
