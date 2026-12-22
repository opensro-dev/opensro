/*
===========================================================================

events.go - the fortress facts the operator history keeps

Port-only, not native. A war beginning, a capture, a war's end and a tax
collection each report one Event from the change itself, under the
authority's lock, so the row says what happened and not what was asked
for. The tax merchants and gates pay in reaches no event of its own
(it moves with every sale): each event carries the treasury, so the
income between two of them is their difference plus what was collected.

===========================================================================
*/
package fortress

// EventKind names what happened to a fortress.
type EventKind string

const (
	EventWarStart  EventKind = "war-start"
	EventCaptured  EventKind = "captured"
	EventWarEnd    EventKind = "war-end"
	EventCollected EventKind = "tax-collected"
)

/*
================
Event

Guild holds the fortress after the event and Former held it before.
Character and Amount are a collection's. Saved is false when the store
refused the change, which then stands in memory only.
================
*/
type Event struct {
	Division      string
	Fortress      uint32
	Kind          EventKind
	Guild, Former int64
	Character     int64
	Amount        int64
	Treasury      int64
	Saved         bool
}

/*
================
Observe

Sends every later event to observer, which runs under the authority's
lock: it must not block or call back into the authority.
================
*/
func (a *Authority) Observe(observer func(Event)) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.observer = observer
}

/*
================
reportLocked
================
*/
func (a *Authority) reportLocked(divisionID string, record *Record, event Event) {
	if a.observer == nil {
		return
	}
	event.Division, event.Fortress = divisionID, record.ID
	event.Guild, event.Treasury = record.Holder(), record.TaxGold
	a.observer(event)
}

/*
================
reportWarStartLocked

One event per served fortress: the war is the shard's, its holder and
treasury are each fortress's own.
================
*/
func (a *Authority) reportWarStartLocked(divisionID string, state *division) {
	for _, row := range a.catalog {
		if record, ok := state.records[row.ID]; ok {
			a.reportLocked(divisionID, record, Event{Kind: EventWarStart, Former: record.Holder(), Saved: true})
		}
	}
}
