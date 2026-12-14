/*
===========================================================================

legacy_build_test.go - rebuild rollback, pending grants and exactly-once receipts

===========================================================================
*/
package store

import (
	"errors"
	"opensro.online/server/internal/domain"
	"testing"
)

/*
================
TestRebuildLegacyAtomic
================
*/
func TestRebuildLegacyAtomic(t *testing.T) {
	dir := t.TempDir()
	s, clock, c, _ := marketFixtureIn(t, dir)
	before := c.SkillPoints
	space := false
	cfg := LegacyRebuild{Division: testDivision, Plan: func(r *domain.Character) (*domain.Character, error) {
		if r.ID != c.ID {
			return nil, nil
		}
		next := r.Snapshot()
		value := int64(123)
		next.SkillPoints = &value
		return next, nil
	}, Grant: func(next *domain.Character) bool { return space }}
	s.commitFail = errors.New("write refused")
	if failed, err := s.RebuildLegacyBuilds(cfg); err == nil || len(failed.Receipts) != 0 || c.SkillPoints != before {
		t.Fatal("failed commit escaped")
	}
	s.commitFail = nil
	for _, want := range []RebuildTotals{{Rebuilt: 1, Waiting: 1}, {Waiting: 1}, {Granted: 1}, {}} {
		space = want.Waiting == 0
		got, err := s.RebuildLegacyBuilds(cfg)
		if entry, ok := got.Receipts[c.ID]; !ok || entry.WaitingForSlot == space || len(got.Receipts) != 1 {
			t.Fatalf("wrong receipt on boot: %+v", got)
		}
		if err != nil || got.RebuildTotals != want || c.SkillPoints == nil || *c.SkillPoints != 123 {
			t.Fatalf("want %+v got %+v err=%v points=%v", want, got, err, c.SkillPoints)
		}
	}

	s.Close()
	reopened := openTest(t, dir, clock)
	defer reopened.Close()
	got, err := reopened.RebuildLegacyBuilds(cfg)
	if err != nil || got.RebuildTotals != (RebuildTotals{}) {
		t.Fatal("replayed after restart", got, err)
	}
	if receipt, ok := got.Receipts[c.ID]; !ok || receipt.WaitingForSlot {
		t.Fatal("missing login explanation after cold restart")
	}
	for _, saved := range reopened.characters[testDivision] {
		if saved.ID != c.ID {
			continue
		}
		if saved.SkillPoints == nil || *saved.SkillPoints != 123 {
			t.Fatal("refund missing on disk")
		}
		return
	}
	t.Fatal("missing character after restart")
}
