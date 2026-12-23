/*
===========================================================================

skillcooldown_reverse_test.go - which reverse return wait an entry sends

===========================================================================
*/

package enterworld

import (
	"testing"
	"time"

	"opensro.online/server/internal/domain"
)

/*
================
TestEntrySendsTheReverseWaitNotTheMapOne

The scroll's icon draws the wait of every reverse return. The map's own
wait stays on the server: the other destinations are still open. With the
setting off, clocks saved while it was on send nothing.
================
*/
func TestEntrySendsTheReverseWaitNotTheMapOne(t *testing.T) {
	const waitMs = 120_000
	now := time.UnixMilli(1_000_000)
	c := &Character{ItemGroupCooldowns: map[uint32]int64{
		domain.ReverseReturnCooldownGroup: now.UnixMilli() + waitMs,
		domain.ReverseMapCooldownGroup:    now.UnixMilli() + 5*waitMs,
	}}
	deps := &Deps{Now: func() time.Time { return now }}
	if rows := entryItemCooldowns(deps, c); len(rows) != 0 {
		t.Fatalf("entry rows %+v with the setting off, want none", rows)
	}
	deps.ReverseReturnLimits = true
	rows := entryItemCooldowns(deps, c)
	want := EntryItemCooldown{Group: domain.ReverseReturnCooldownGroup, RemainingMs: waitMs}
	if len(rows) != 1 || rows[0] != want {
		t.Fatalf("entry rows %+v, want only %+v", rows, want)
	}
}
