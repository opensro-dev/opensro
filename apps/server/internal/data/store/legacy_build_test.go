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
	s, _, c, _ := marketFixtureIn(t, t.TempDir())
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
	if _, err := s.RebuildLegacyBuilds(cfg); err == nil || c.SkillPoints != before {
		t.Fatal("failed commit escaped")
	}
	s.commitFail = nil
	for _, want := range []RebuildReport{{Rebuilt: 1, Waiting: 1}, {Waiting: 1}, {Granted: 1}, {}} {
		space = want.Waiting == 0
		got, err := s.RebuildLegacyBuilds(cfg)
		if err != nil || got != want || c.SkillPoints == nil || *c.SkillPoints != 123 {
			t.Fatalf("want %+v got %+v err=%v points=%v", want, got, err, c.SkillPoints)
		}
	}
}
