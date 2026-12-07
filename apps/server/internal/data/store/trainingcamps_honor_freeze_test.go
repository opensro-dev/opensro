/*
===========================================================================

trainingcamps_honor_freeze_test.go - the Academy under Activity Honor

With Activity Honor on (FreezeCampHonor), a graduation still graduates,
counts and pays its EXP, but accrues no Academy honor or evaluation
points; the points already stored are kept as they are.

===========================================================================
*/
package store

import (
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestFrozenCampHonorKeepsTheAcademyButNoPoints
================
*/
func TestFrozenCampHonorKeepsTheAcademyButNoPoints(t *testing.T) {
	t.Parallel()
	dir, clock := t.TempDir(), newTestClock()
	s := openTest(t, dir, clock)
	master := guildTestCharacter("frozenmaster")
	apprentice := guildTestCharacter("frozenapp")
	for _, c := range []*domain.Character{master, apprentice} {
		if err := s.CreateCharacter(testDivision, "test-account", c); err != nil {
			t.Fatal(err)
		}
	}
	setLevel := func(c *domain.Character, lvl int64) {
		s.MutateCharacter(c, "test-level", func() { c.Level = &lvl })
	}
	setLevel(master, 60)
	setLevel(apprentice, 15)
	now0 := clock.Now().UnixMilli()
	opened, refusal := s.TrainingCamps().OpenCamp(testDivision, domain.TrainingCampOpening{MasterCharID: master.ID, MinLevel: 60, KeeperInReach: true, NowMs: now0})
	if refusal != domain.TrainingCampOpenAccepted {
		t.Fatalf("open camp refused: %d", refusal)
	}
	if _, ok := s.TrainingCamps().AdmitStudent(testDivision, domain.TrainingCampAdmission{
		MasterCharID: master.ID, StudentCharID: apprentice.ID, ExpectedCampID: opened.Camp.ID,
		MasterMinLevel: 60, MemberKind: 2, MemberMinLevel: 1, MemberMaxLevel: 59, MemberLimit: 5, NowMs: now0,
	}); !ok {
		t.Fatal("admit failed")
	}
	// The master's honor from before the switch.
	s.campMembers[testDivision][opened.Camp.ID][0].HonorPoints = 7

	s.FreezeCampHonor()
	setLevel(apprentice, 40)
	graduated := s.TrainingCamps().Graduate(testDivision, apprentice.ID, 4, now0+1000)
	if graduated.Refusal != domain.TrainingCampGraduateAccepted || !graduated.AwardedExp || graduated.Camp.GraduateCount != 1 {
		t.Fatalf("the frozen Academy refused or skipped the graduation: %+v", graduated)
	}
	if graduated.Camp.EvaluationPoints != 0 || len(graduated.HonorDeltas) != 0 || len(graduated.RankChanges) != 0 {
		t.Fatalf("a frozen graduation accrued points: %+v", graduated)
	}
	if got := s.TrainingCamps().HonorPoints(testDivision, master.ID); got != 7 {
		t.Fatalf("the master's stored honor = %d, want the 7 kept", got)
	}
}
