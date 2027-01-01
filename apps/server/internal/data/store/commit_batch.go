/*
===========================================================================

commit_batch.go - one commit's statements, built under the lock, applied after

A commit has two halves (#2802). Building it reads the in-memory planes,
encodes the dirty rows and decides what to write: that must run under
Store.mu, because the planes are the store's. Applying it runs the
statements and the SQLite commit: that needs only the database. The
commitBatch is the hand-off between them, an ordered list of statements
whose arguments are already plain values, so the apply half touches no
store state and can run on another goroutine.

Every encoder that writes inside a transaction takes a sqlExecer, which
both *sql.Tx (a door's own transaction) and *commitBatch (the commit)
satisfy, so one encoder serves both paths byte for byte.

===========================================================================
*/

package store

import (
	"database/sql"
	"sync"
	"time"
)

/*
================
sqlExecer

The statement half of *sql.Tx: what an encoder needs to write rows.
*sql.Tx and *commitBatch both satisfy it.
================
*/
type sqlExecer interface {
	Exec(query string, args ...any) (sql.Result, error)
}

/*
================
sqlPreparer

The prepare half of *sql.Tx. A row writer that holds one prepares its
repeated statement once (#1943 W3); a commitBatch has none, because its
apply prepares every distinct statement once by itself.
================
*/
type sqlPreparer interface {
	Prepare(query string) (*sql.Stmt, error)
}

/*
================
batchStatement

One recorded statement. args holds plain values only: strings, integers
and the like, never a slice an encoder reuses, so the statement still
reads the same bytes when it runs after the lock is released. The one
slice allowed is a record the batch keeps itself (keepRecord).
================
*/
type batchStatement struct {
	query string
	args  []any
}

/*
================
commitBatch

One commit attempt's statements in the order the build wrote them.
================
*/
type commitBatch struct {
	statements []batchStatement
	// records are the buffers keepRecord took, given back by release.
	records []*[]byte
}

// Buffers for the records a batch keeps until they are on disk. A text made
// for each written character was the GameWorld's largest single source of
// garbage, 6.3% of all bytes it allocated (#4587).
var recordBuffers = sync.Pool{New: func() any { return new([]byte) }}

/*
================
batchResult

What commitBatch.Exec returns: a recorded statement has not run, so it
has no row id and no row count. No encoder reads either.
================
*/
type batchResult struct{}

func (batchResult) LastInsertId() (int64, error) { return 0, nil }
func (batchResult) RowsAffected() (int64, error) { return 0, nil }

/*
================
commitBatch::Exec

Records the statement. The argument slice is copied: a variadic slice
belongs to the caller.
================
*/
func (b *commitBatch) Exec(query string, args ...any) (sql.Result, error) {
	b.statements = append(b.statements, batchStatement{query: query, args: append([]any(nil), args...)})
	return batchResult{}, nil
}

/*
================
commitBatch::keepRecord

The batch's own copy of an encoder's borrowed record. It stays as it is
until release.
================
*/
func (b *commitBatch) keepRecord(record []byte) []byte {
	kept := recordBuffers.Get().(*[]byte)
	*kept = append((*kept)[:0], record...)
	b.records = append(b.records, kept)
	return *kept
}

/*
================
commitBatch::release

Gives the kept records back for the next commits. Only the batch's last
owner calls it, when the batch is on disk or given up for good: a retry
runs the same statements again. The statements go too, so a batch that
was released can never write another commit's bytes. A batch nobody
releases is ordinary garbage.
================
*/
func (b *commitBatch) release() {
	for _, kept := range b.records {
		recordBuffers.Put(kept)
	}
	b.statements, b.records = nil, nil
}

/*
================
commitStatements

The statements commits run, compiled once for the database handle and
kept with it. SQLite spent 2.2% of the GameWorld's CPU at 250 players
compiling the same few texts for every commit, under the store lock
(#4587). Every text is a constant of this package, so the set is small.
database/sql compiles a kept statement again by itself when the handle
had to open a new connection.

One owner at a time uses a set: the store under its lock, the
asynchronous writer on its goroutine. Each has its own.
================
*/
type commitStatements struct {
	db       *sql.DB
	compiled map[string]*sql.Stmt
}

/*
================
commitStatements::compile

Compiles what a batch needs and no commit ran before. It runs before the
batch's transaction begins, because the transaction holds the handle's one
connection and a compile would wait for it forever.
================
*/
func (c *commitStatements) compile(db *sql.DB, batch []batchStatement) error {
	if c.db != db {
		// A closed handle took its statements with it.
		c.db, c.compiled = db, map[string]*sql.Stmt{}
	}
	for i := range batch {
		query := batch[i].query
		if c.compiled[query] != nil {
			continue
		}
		stmt, err := db.Prepare(query)
		if err != nil {
			return err
		}
		c.compiled[query] = stmt
	}
	return nil
}

/*
================
batchApply

What one apply needs besides the batch: the database and its compiled
statements, the clock the commit timing uses, and the test seam that runs
inside the sqlite phase.
================
*/
type batchApply struct {
	db           *sql.DB
	statements   *commitStatements
	now          func() time.Time
	beforeCommit func()
}

/*
================
commitBatch::apply

Runs the batch as one transaction, on statements compiled once for the
handle (commitStatements). Returns the time spent running statements and
the time of the SQLite commit itself, the two apply phases lock_timing.go
reports.
================
*/
func (b *commitBatch) apply(a batchApply) (statements, commit time.Duration, err error) {
	begun := a.now()
	if err := a.statements.compile(a.db, b.statements); err != nil {
		return 0, 0, err
	}
	tx, err := a.db.Begin()
	if err != nil {
		return 0, 0, err
	}
	defer func() { _ = tx.Rollback() }()
	// The transaction closes its own form of a statement; the kept one stays.
	inTx := map[string]*sql.Stmt{}
	for i := range b.statements {
		st := &b.statements[i]
		stmt, ok := inTx[st.query]
		if !ok {
			stmt = tx.Stmt(a.statements.compiled[st.query])
			inTx[st.query] = stmt
		}
		if _, err = stmt.Exec(st.args...); err != nil {
			return 0, 0, err
		}
	}
	statements = a.now().Sub(begun)
	committing := a.now()
	if a.beforeCommit != nil {
		a.beforeCommit()
	}
	err = tx.Commit()
	return statements, a.now().Sub(committing), err
}
