/*
===========================================================================

spminted_test.go - the SP-mint observation the guild GP accrual counts

===========================================================================
*/

package progression

import (
	"math"
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

/*
================
TestSPMintedHookCountsWholeSP

The hook sees the whole SP each skill-EXP conversion mints (the guild GP
accrual's counting input, issue #4051): 950 skill EXP mints 2 SP; a grant
that mints nothing stays silent; and EXP-only grants never report.
================
*/
func TestSPMintedHookCountsWholeSP(t *testing.T) {
	character := levelupTestCharacter()
	runtime := newTestRuntime(character)
	var minted []int64
	runtime.SPMintedHook = func(c *enterworld.Character, spMinted int64) {
		if c != character {
			t.Errorf("hook character = %p, want the granted character", c)
		}
		minted = append(minted, spMinted)
	}

	runtime.GrantExperience(character, 0, 399, 0)
	if len(minted) != 0 {
		t.Fatalf("399 skill EXP minted %v, want no SP yet", minted)
	}
	// The pool carried 399; 551 more crosses two whole SP (950 total).
	runtime.GrantExperience(character, 0, 551, 0)
	if len(minted) != 1 || minted[0] != 2 {
		t.Fatalf("minted = %v, want [2]", minted)
	}
	runtime.GrantExperience(character, 600, 0, 0)
	if len(minted) != 1 {
		t.Fatalf("EXP-only grant reported %v, want still [2]", minted)
	}
	if character.SkillPoints == nil || *character.SkillPoints != 2 {
		t.Fatalf("SP balance = %v, want 2 (the hook counts what landed)", character.SkillPoints)
	}
}

/*
================
TestSPMintedHookNilIsSilent

No hook wired (tests, tools) changes nothing about the mint itself.
================
*/
func TestSPMintedHookNilIsSilent(t *testing.T) {
	character := levelupTestCharacter()
	runtime := newTestRuntime(character)
	runtime.GrantExperience(character, 0, 800, 0)
	if character.SkillPoints == nil || *character.SkillPoints != 2 {
		t.Fatalf("SP balance = %v, want 2", character.SkillPoints)
	}
}

/*
================
TestGrowthCommittedReportsWhatLanded

Every committed grant reports the levels, EXP and skill points it brought and
the balance after it: several levels at once, a loss, and skill points a quest
pays directly. A refused grant reports nothing.
================
*/
func TestGrowthCommittedReportsWhatLanded(t *testing.T) {
	character := levelupTestCharacter()
	runtime := newTestRuntime(character)
	var gains []GrowthGain
	var balances []int64
	runtime.GrowthCommitted = func(_ *enterworld.Character, gain GrowthGain, balance int64) {
		gains, balances = append(gains, gain), append(balances, balance)
	}
	before := characterLevel(character)
	runtime.GrantExperience(character, 5000, 950, 0)
	runtime.GrantExperience(character, -10, 0, 0)
	runtime.SkillPointsUpdater()(character, 4)
	runtime.GrantExperience(character, 0, 0, 0)
	if len(gains) != 3 {
		t.Fatalf("reported %+v, want three grants", gains)
	}
	if first := gains[0]; first.Levels != characterLevel(character)-before || first.Levels < 2 || first.Exp != 5000 || first.SkillExp != 950 || first.SkillPoints != 2 {
		t.Fatalf("a grant over several levels reported %+v (level %d to %d)", first, before, characterLevel(character))
	}
	if gains[1] != (GrowthGain{Exp: -10}) || gains[2] != (GrowthGain{SkillPoints: 4}) {
		t.Fatalf("the loss and the quest payment reported %+v", gains[1:])
	}
	if balances[0] != 2 || balances[1] != 2 || balances[2] != 6 {
		t.Fatalf("balances %v, want [2 2 6]", balances)
	}
}

/*
================
TestGrowthCommittedReportsOnlyWhatTheBalanceTakes

At the top of the balance a grant mints two skill points and one or none of
them lands. The guild still counts both; the player's history must not.
================
*/
func TestGrowthCommittedReportsOnlyWhatTheBalanceTakes(t *testing.T) {
	for room := int64(0); room < 3; room++ {
		character := levelupTestCharacter()
		held := math.MaxInt32 - room
		character.SkillPoints = &held
		runtime := newTestRuntime(character)
		var minted, landed, balance int64
		runtime.SPMintedHook = func(_ *enterworld.Character, sp int64) { minted = sp }
		runtime.GrowthCommitted = func(_ *enterworld.Character, gain GrowthGain, after int64) {
			landed, balance = gain.SkillPoints, after
		}
		runtime.GrantExperience(character, 0, 950, 0)
		if minted != 2 || landed != room || balance != math.MaxInt32 {
			t.Fatalf("with room for %d: minted %d, reported %d and a balance of %d", room, minted, landed, balance)
		}
	}
}
