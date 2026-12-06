/*
===========================================================================

abovelevel_test.go - the loaded quests no character at a max level can take

Boot warns once about content above the configured max level and keeps
it (#5013); the count rides admissionLevel, the same level the quest
offer checks, so the warning can never disagree with the gate.

===========================================================================
*/
package quest

import "testing"

/*
================
TestCountAboveLevel
================
*/
func TestCountAboveLevel(t *testing.T) {
	defs := []*Definition{
		{Level: 90},
		{Level: 100},
		{QuestSpec: QuestSpec{MinLevel: 105}, Level: 1},
		{Level: 110},
		nil,
	}
	for _, test := range []struct {
		limit   int64
		count   int
		highest int64
	}{
		{90, 3, 110},
		{100, 2, 110},
		{105, 1, 110},
		{110, 0, 0},
		{140, 0, 0},
	} {
		count, highest := CountAboveLevel(defs, test.limit)
		if count != test.count || highest != test.highest {
			t.Fatalf("limit %d: count %d highest %d, want %d/%d", test.limit, count, highest, test.count, test.highest)
		}
	}
	if count, highest := CountAboveLevel(nil, 90); count != 0 || highest != 0 {
		t.Fatalf("no definitions: count %d highest %d, want 0/0", count, highest)
	}
}
