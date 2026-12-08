/*
===========================================================================

skills_test.go - the skill standings cover every rank a player can train

Measured 2026-12-08: of the 3,817 player ranks the loader holds (SKILL_CH_ /
SKILL_EU_, chain stages left out), 3,811 carry a standing. The six holes are
the Cleric REBIRTHA specials, which no character can learn. The published
status column *is* the server's press router (action.SkillPressHandled) plus
the learn-applied passives, so no gate but this one watches it: a route that
stops claiming a learnable rank, or a reader that stops seeing one, would
ship as "Using this skill does nothing yet." to a player who paid the SP.

The guard runs the catalogue's own build (buildSkills), not a copy of it.

===========================================================================
*/
package main

import (
	"testing"

	"opensro.online/server/internal/catalogue"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

// unlearnableSkillHoles are the player ranks left without a standing: the
// Cleric REBIRTHA specials of mastery 518, every one of them spCost 0.
// Nothing can learn one - the client's trainable flag (spawnskillparams'
// SkillUiRow.Trainable) and the server's skill learn
// (progression.HandleSkillLearn) both refuse a rank that costs no SP, and
// the creation seed grants only the basic attacks - so a hole here is
// invisible to a player. A rank added to this list that costs SP is not.
var unlearnableSkillHoles = []uint32{10268, 10269, 10270, 10271, 10272, 10275}

/*
================
publishedSkills

skills.json as the build publishes it: the loader's rows through the
catalogue's own build.
================
*/
func publishedSkills(t *testing.T) []catalogue.Skill {
	t.Helper()
	source := enterworld.NewTextdataSkills(gamedatatest.TextdataDir(t))
	return buildSkills(source, skillRows(source))
}

/*
================
TestEveryLearnablePlayerSkillRuns

Every rank a character can train must be claimed by an owner: the press
router runs it, or its execution plan is a passive the learn applies.
================
*/
func TestEveryLearnablePlayerSkillRuns(t *testing.T) {
	skills := publishedSkills(t)
	learnable := 0
	for _, skill := range skills {
		if skill.SPCost <= 0 {
			continue
		}
		learnable++
		if skill.Status == catalogue.StatusMissing {
			t.Errorf("%s (%d, mastery %d) costs %d SP and nothing runs it; a player trains it and pressing it does nothing",
				skill.Codename, skill.ID, skill.Mastery, skill.SPCost)
		}
	}
	if learnable == 0 {
		t.Fatalf("the shipped table holds no learnable rank: %d player ranks read", len(skills))
	}
	t.Logf("%d player ranks, %d of them learnable", len(skills), learnable)
}

/*
================
TestUncastablePlayerSkillsAreUnlearnable

The holes a player cannot reach: the set of ranks without a standing is
exactly the REBIRTHA specials, and each of them costs no SP, so the three
doors that lead to a skill - the skill window's trainable flag, the learn
handler and the creation seed - are all shut on it. Closer to a hole than
that is a defect; wider is a stale list.
================
*/
func TestUncastablePlayerSkillsAreUnlearnable(t *testing.T) {
	skills := publishedSkills(t)
	pinned := map[uint32]bool{}
	for _, id := range unlearnableSkillHoles {
		pinned[id] = true
	}
	var holes []uint32
	for _, skill := range skills {
		if skill.Status != catalogue.StatusMissing {
			continue
		}
		holes = append(holes, skill.ID)
		switch {
		case !pinned[skill.ID]:
			t.Errorf("%s (%d, mastery %d, %d SP) lost its standing; run it, or add it to unlearnableSkillHoles with the reason it cannot be learned",
				skill.Codename, skill.ID, skill.Mastery, skill.SPCost)
		case skill.SPCost != 0:
			t.Errorf("%s (%d) has no standing and costs %d SP, so a player can train it and walk into the hole; unlearnableSkillHoles may not hold it",
				skill.Codename, skill.ID, skill.SPCost)
		}
	}
	if len(holes) != len(unlearnableSkillHoles) {
		t.Fatalf("player ranks without a standing = %v, want %v; run what the router no longer claims, or update unlearnableSkillHoles",
			holes, unlearnableSkillHoles)
	}
}
