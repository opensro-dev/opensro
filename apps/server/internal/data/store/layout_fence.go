/*
===========================================================================

layout_fence.go - a store no older binary may open

An older binary opens a store one layout newer than its own and ignores
what it does not know (StoreReadHeadroom). That is wrong once the meaning of
a column it writes has changed: it would pay hourly Silk into the balance
that holds paid Silk (paidsilk.go). Such a change raises the layout stamp by
layoutFence, far past every read window, and the older binary leaves the
file alone. This binary takes the fence off as it reads the stamp. A store
without the fence reads and writes exactly as before.

===========================================================================
*/
package store

import "database/sql"

// layoutFence is what a fenced store's layout stamp stands above its layout.
const layoutFence = 1000

const (
	layoutFenceRaise = `UPDATE meta SET value = CAST(value AS INTEGER) + ? WHERE key = ? AND CAST(value AS INTEGER) < ?`
	// layoutStampRaise writes a layout that never goes down, on its own
	// side of the fence (stampVersionTx's rule).
	layoutStampRaise = `INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value =
  MAX(CAST(meta.value AS INTEGER), ?2 + CASE WHEN CAST(meta.value AS INTEGER) >= ?3 THEN ?3 ELSE 0 END)`
)

/*
================
readLayout

The store's layout, and the fence its stamp carries: layoutFence or 0.
================
*/
func readLayout(db *sql.DB) (layout, fence int, err error) {
	stamp, err := readMetaInt(db, metaKeyLayoutVersion, 0)
	if err != nil {
		return 0, 0, err
	}
	if stamp >= layoutFence {
		return stamp - layoutFence, layoutFence, nil
	}
	return stamp, 0, nil
}

/*
================
stampLayoutTx
================
*/
func stampLayoutTx(tx sqlExecer, layout int) error {
	_, err := tx.Exec(layoutStampRaise, metaKeyLayoutVersion, layout, layoutFence)
	return err
}

/*
================
raiseLayoutFenceTx
================
*/
func raiseLayoutFenceTx(tx sqlExecer) error {
	_, err := tx.Exec(layoutFenceRaise, layoutFence, metaKeyLayoutVersion, layoutFence)
	return err
}
