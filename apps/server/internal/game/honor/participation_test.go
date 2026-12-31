/*
===========================================================================

participation_test.go - bonus earnings and restart safety

===========================================================================
*/
package honor

import (
	"fmt"
	"testing"
	"time"
)

/*
================
TestParticipationHonorUncappedAndDurable
================
*/
func TestParticipationHonorUncappedAndDurable(t *testing.T) {
	cfg := defaultConfig()
	cfg.Caps = nil
	h := newHarness(t, time.Date(2026, 12, 12, 12, 0, 0, 0, time.UTC), cfg)
	c := h.character(1, "alice")
	h.character(2, "bob")
	h.award(1, "base", 40)
	for _, src := range []string{SourceCaravan, SourceDuel} {
		for i := 0; i < 5; i++ {
			if _, err := h.engine.Award(Award{CharacterID: 1, Source: src, Ref: fmt.Sprint(i), Points: 2}); err != nil {
				t.Fatal(err)
			}
		}
	}
	h.reopen()
	if got, err := h.engine.Award(Award{CharacterID: 1, Source: SourceDuel, Ref: "1", Points: 2}); err != nil || !got.Duplicate {
		t.Fatal(got, err)
	}
	if got, err := h.engine.Award(Award{CharacterID: 2, Source: SourceDuel, Ref: "1", Points: 1, Unranked: true}); err != nil || got.Duplicate {
		t.Fatal("opponent lost settlement", got, err)
	}
	if got := fmt.Sprint(h.engine.DailyProgress(c)); got != "[60 10 10]" || h.engine.Balance(c) != 60 {
		t.Fatal(got, h.engine.Balance(c))
	}
	if h.store.HonorBalanceOf(testDivision, 1).Weekly != 40 {
		t.Fatal("bonus affected rank")
	}
}
