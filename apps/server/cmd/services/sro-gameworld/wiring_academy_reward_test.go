/*
===========================================================================

wiring_academy_reward_test.go - the Academy reward reaches the honor ledger

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/social/mentor"
)

/*
================
TestAcademyRewardPaysThroughActivityHonor

With the setting on, one student pays the Guardian once, into the
balance and not the weekly score. With it off nothing is installed.
================
*/
func TestAcademyRewardPaysThroughActivityHonor(t *testing.T) {
	t.Setenv(honor.EnvEnabled, "1")
	authority, err := store.Open(t.TempDir(), store.Options{DefaultSkills: func(string, []uint32) ([]uint32, error) {
		return []uint32{1}, nil
	}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	game, _ := honorTestPlane(t)
	game.deps.Characters = authority.Characters()
	level := int64(mentor.RewardStudentLevel)
	guardian := &domain.Character{Name: "Guardian", ModelCodename: "CHAR_CH_MAN_ADVENTURER", Level: &level}
	if err := authority.CreateCharacter(game.divisionID, "academy-account", guardian); err != nil {
		t.Fatal(err)
	}
	engine, err := openHonorEngine(game, authority)
	if err != nil || engine == nil {
		t.Fatalf("open: %v", err)
	}
	game.honorEngine = engine
	t.Setenv(mentor.EnvAcademyReward, "")
	game.installAcademyReward()
	if game.mentorInvites.AcademyReward || game.mentorInvites.PayGuardian != nil {
		t.Fatal("the rule was installed while its setting is off")
	}

	t.Setenv(mentor.EnvAcademyReward, "on")
	game.installAcademyReward()
	for range 2 {
		game.mentorInvites.PayGuardian(guardian.ID, 99)
	}
	if got := engine.Balance(guardian); got != mentor.RewardGuardianHonor {
		t.Fatalf("balance = %d, want %d", got, mentor.RewardGuardianHonor)
	}
	if got := engine.Weekly(guardian); got != 0 {
		t.Fatalf("weekly score = %d, want 0", got)
	}
}
