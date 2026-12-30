/*
===========================================================================

journalrows.go - the connection journal as the census's spans

A closed journal row never changes, so it is read once and remembered.
Reading all of the 30 days for every snapshot took processor time from
the ticks that ran beside it; what is new since the last snapshot is a
small part.

===========================================================================
*/
package census

import (
	"cmp"
	"slices"
	"sync"

	"opensro.online/server/internal/platform/connjournal"
)

/*
================
journalSpan

One remembered row: its span and what orders it.
================
*/
type journalSpan struct {
	id   int64
	span Span
}

/*
================
journalMemory

The rows read so far, oldest first. since is the bound they were read
with, last the highest row id among all rows seen.
================
*/
type journalMemory struct {
	journal *connjournal.Journal

	mu    sync.Mutex
	known []journalSpan
	since int64
	last  int64
	read  bool
}

/*
================
JournalRows

The connection journal as a RowSource. The fingerprint is the client
facts joined where correlation can compare them without this package
ever printing one.
================
*/
func JournalRows(journal *connjournal.Journal) RowSource {
	return (&journalMemory{journal: journal}).spans
}

/*
================
journalMemory.spans

Every span started at or after sinceMs, oldest first, in a list of the
caller's own. A failed read leaves the memory as it was.
================
*/
func (m *journalMemory) spans(sinceMs int64) ([]Span, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.read || sinceMs < m.since {
		if err := m.readAll(sinceMs); err != nil {
			return nil, err
		}
	} else if err := m.readChanged(); err != nil {
		return nil, err
	}
	m.known = slices.DeleteFunc(m.known, func(row journalSpan) bool { return row.span.Started < sinceMs })
	m.since = sinceMs
	out := make([]Span, len(m.known))
	for i := range m.known {
		out[i] = m.known[i].span
	}
	return out, nil
}

/*
================
journalMemory.readAll
================
*/
func (m *journalMemory) readAll(sinceMs int64) error {
	rows, err := m.journal.Rows(sinceMs)
	if err != nil {
		return err
	}
	m.known, m.last, m.read = make([]journalSpan, 0, len(rows)), 0, true
	m.take(rows)
	return nil
}

/*
================
journalMemory.readChanged

Reads the rows written since and the ones that were open, and puts them in
the place of what was known of them.
================
*/
func (m *journalMemory) readChanged() error {
	open := []int64{}
	for i := range m.known {
		if m.known[i].span.Ended == 0 {
			open = append(open, m.known[i].id)
		}
	}
	rows, err := m.journal.RowsChanged(m.last, open)
	if err != nil {
		return err
	}
	m.known = slices.DeleteFunc(m.known, func(row journalSpan) bool { return row.span.Ended == 0 })
	m.take(rows)
	slices.SortFunc(m.known, func(a, b journalSpan) int {
		return cmp.Or(cmp.Compare(a.span.Started, b.span.Started), cmp.Compare(a.id, b.id))
	})
	return nil
}

/*
================
journalMemory.take
================
*/
func (m *journalMemory) take(rows []connjournal.Row) {
	for _, row := range rows {
		m.last = max(m.last, row.ID)
		m.known = append(m.known, journalSpan{id: row.ID, span: Span{
			Session: row.Session, Account: row.Account, Character: row.Character,
			Transport: row.Transport, Started: row.Started, Ended: row.Ended, Estimated: row.Estimated,
			IPKey: row.IPKey, NetKey: row.NetKey, Client: clientFingerprint(row), NoUserAgent: row.UserAgent == "",
			Activity: row.Activity}})
	}
}
