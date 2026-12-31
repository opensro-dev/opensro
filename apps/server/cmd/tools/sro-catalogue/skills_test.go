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

const (
	laterRevival     = "SKILL_EU_CLERIC_REBIRTHA_SPECIAL_B_02"
	laterRevivalBuff = "SKILL_EU_CLERIC_REBIRTHA_SPECIAL_B_BUFF_02"
)

// unlearnableSkillHoles are the base player ranks left without a standing: the
// Cleric REBIRTHA specials of mastery 518, every one of them spCost 0.
// Nothing can learn one, and the cost is not what shuts the door: each
// hole is a companion record the parent skill names in its own parameter
// block. In the v1.150 client (SRO_Client.exe sha256 f6580bf6...) the
// client's CSkillData parameter dispatcher (0x0084c6a0-0x0084cba0)
// compares each 4-byte token and stores that token's first argument at a
// fixed offset of the info block GetData() returns; the "rmut" case
// in the client image at 0x0084c89d stores it at info+0x270. Column 70 of
// SKILL_EU_CLERIC_REBIRTHA_SPECIAL_A_01..05 and of REBIRTHA_SPECIAL_B_01
// is that argument, and it names exactly these six, level for level
// (10263 -> 10268, ... 10267 -> 10272, 10273 -> 10275). Nothing else among
// the 27,835 shipped 118-column rows names any of them.
//
// The window's train/level-up gate does not refuse a 0-SP rank:
// CIFSkillSlot (0x00588bd7-0x00588e1a) compares the character's SP with
// the row's m_nReq_Sp (info+0xc8) and refuses only "SP < cost" (`jb`), so
// a 0-SP row passes it. The native statement about a 0-SP rank is the
// assert in CIFSkillBoard_RefreshLearnedSkillCells (0x00585094, line 205
// of .\ifskillboard.cpp) on the field it names,
// "pSkill->pSkillData->GetData()->m_nReq_Sp": every cell of a learned
// skill costs SP. What the loader
// does not model is the parent's parameter - ChainSub covers the col 9
// chain link only - which is why these six read as holes. Not re-read
// here: the v1.188 reference server's learn-request refusal, whose binary
// is not on this workstation. A rank added to this list that costs SP is
// not one of these.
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
pinRevivalCompanion

The optional later tier renumbers skills. Only exempt its free companion
when a castable resurrection names that exact row after the import.
================
*/
func pinRevivalCompanion(t *testing.T, source *enterworld.TextdataSkills, pinned map[uint32]bool) {
	t.Helper()
	parent, hasParent := source.SkillByCodename(laterRevival)
	buff, hasBuff := source.SkillByCodename(laterRevivalBuff)
	if !hasParent && !hasBuff {
		return
	}
	if !hasParent || !hasBuff || buff.SPCost != 0 || !parent.Abnormal.AdmitDeadParty ||
		parent.Abnormal.Rmut != buff.ID {
		t.Fatalf("revival %d names %d, want free companion %d", parent.ID, parent.Abnormal.Rmut, buff.ID)
	}
	pinned[buff.ID] = true
}

/*
================
TestUncastablePlayerSkillsAreUnlearnable

The holes a player cannot reach: the set of ranks without a standing is
exactly the REBIRTHA specials. Each one is a companion record a castable
parent names in its own parameter block (unlearnableSkillHoles carries the
addresses), and each costs no SP, so a player pays nothing and learns
nothing. Closer to a hole than that is a defect; wider is a stale list.
================
*/
func TestUncastablePlayerSkillsAreUnlearnable(t *testing.T) {
	source := enterworld.NewTextdataSkills(gamedatatest.TextdataDir(t))
	skills := buildSkills(source, skillRows(source))
	pinned := map[uint32]bool{}
	for _, id := range unlearnableSkillHoles {
		pinned[id] = true
	}
	pinRevivalCompanion(t, source, pinned)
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
	if len(holes) != len(pinned) {
		t.Fatalf("player ranks without a standing = %v, want %v; run what the router no longer claims, or update unlearnableSkillHoles",
			holes, pinned)
	}
}
