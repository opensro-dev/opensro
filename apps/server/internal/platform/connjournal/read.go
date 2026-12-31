/*
===========================================================================

read.go - the connection journal's read side (opensro#2717)

Part 2 of the player census reads what part 1 recorded: every row
whose span starts at or after a bound, open rows included. The read
runs on the writer's own handle, so it can only ever see a committed
row; the census (internal/platform/census) does its arithmetic in
memory and never touches the file itself.

The hashes stay hashes here: Row carries ip_key and net_key because
correlation needs them, and the census is the only caller. Nothing in
this package knows how to turn a hash back into an address - there is
no way back, by design (key.go).

===========================================================================
*/
package connjournal

import (
	"database/sql"
	"encoding/json"
)

// rowColumns are the columns scanRows reads, in its order.
const rowColumns = `SELECT id, session, account, character, shard, transport,
 started, seen, ended, estimated, ip_key, net_key, user_agent, build, screen,
 frames_in, first_handled_ms, opcodes
 FROM connections `

const (
	rowsSinceSQL = rowColumns + `WHERE started >= ? ORDER BY started, id`
	// A row is written only while it is open, so these two sets are all a
	// reader that has the rest can have missed.
	rowsChangedSQL = rowColumns + `WHERE id > ? OR id IN (SELECT value FROM json_each(?)) ORDER BY started, id`
)

/*
================
Row

One connections row as the census reads it. Times are UTC
milliseconds; Ended is 0 while the session is still entered, and
Estimated marks a row a crash closed at its last checkpoint. Activity
is the span's traffic (activity.go), nil while the row is open or when
it closed without one.
================
*/
type Row struct {
	ID        int64
	Session   string
	Account   string
	Character string
	Shard     string
	Transport string
	Started   int64
	Seen      int64
	Ended     int64
	Estimated bool
	IPKey     string
	NetKey    string
	UserAgent string
	Build     string
	Screen    string
	Activity  *Activity
}

/*
================
Rows

Every row started at or after sinceMs, oldest first. A nil journal
has no rows and says so without an error: the census flag off is a
shard posture, not a read failure.
================
*/
func (j *Journal) Rows(sinceMs int64) ([]Row, error) {
	if j == nil {
		return nil, nil
	}
	return scanRows(j.db.Query(rowsSinceSQL, sinceMs))
}

/*
================
RowsChanged

What a reader that holds every row up to the id last is missing: the rows
written since, and the rows it knew as open, closed by now or not. A nil
journal has no rows, as in Rows.
================
*/
func (j *Journal) RowsChanged(last int64, open []int64) ([]Row, error) {
	if j == nil {
		return nil, nil
	}
	ids, err := json.Marshal(open)
	if err != nil {
		return nil, err
	}
	return scanRows(j.db.Query(rowsChangedSQL, last, string(ids)))
}

/*
================
scanRows
================
*/
func scanRows(rows *sql.Rows, err error) ([]Row, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Row
	for rows.Next() {
		var row Row
		var estimated, framesIn, firstHandledMs int64
		var opcodes string
		if err := rows.Scan(&row.ID, &row.Session, &row.Account, &row.Character, &row.Shard, &row.Transport,
			&row.Started, &row.Seen, &row.Ended, &estimated, &row.IPKey, &row.NetKey,
			&row.UserAgent, &row.Build, &row.Screen, &framesIn, &firstHandledMs, &opcodes); err != nil {
			return nil, err
		}
		row.Estimated = estimated != 0
		activity, err := decodeActivity(framesIn, firstHandledMs, opcodes)
		if err != nil {
			return nil, err
		}
		row.Activity = activity
		out = append(out, row)
	}
	return out, rows.Err()
}
