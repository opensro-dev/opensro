/*
===========================================================================

creation_gift_test.go - what a new character is handed (SetCreationGift)

===========================================================================
*/
package store

import (
	"testing"

	"opensro.online/server/internal/domain"
)

// testGiftSkill marks the record the gift wrote.
const testGiftSkill = 31120

/*
================
TestCreationGiftIsSavedWithTheNewCharacterOnly
================
*/
func TestCreationGiftIsSavedWithTheNewCharacterOnly(t *testing.T) {
	t.Parallel()
	clock := newTestClock()
	dir := t.TempDir()
	s, err := Open(dir, Options{Now: clock.Now, DefaultSkills: testSkillSeeder, DefaultInventory: testInventorySeeder})
	if err != nil {
		t.Fatal(err)
	}
	create := func(name string) {
		t.Helper()
		if err := s.CreateCharacter(testDivision, "test-account", &domain.Character{Name: name, ModelCodename: "CHAR_CH_MAN_ADVENTURER"}); err != nil {
			t.Fatal(err)
		}
	}
	create("before")
	s.SetCreationGift(func(c *domain.Character) {
		c.TimedSkillJobs = append(c.TimedSkillJobs, domain.TimedSkillJob{SkillID: testGiftSkill, RemainingMs: 1000})
	})
	create("after")
	s.Close()

	reopened, err := Open(dir, Options{Now: clock.Now, DefaultSkills: testSkillSeeder})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(reopened.Close)
	gifts := map[string]int{}
	reopened.ReadCharacters(testDivision, func(characters []*domain.Character) {
		for _, c := range characters {
			gifts[c.Name] = len(c.TimedSkillJobs)
		}
	})
	if gifts["before"] != 0 || gifts["after"] != 1 {
		t.Fatalf("saved gifts = %v, want one on the character created after the gift was installed", gifts)
	}
}
