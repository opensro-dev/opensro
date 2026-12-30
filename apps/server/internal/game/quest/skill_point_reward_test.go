/*
===========================================================================

skill_point_reward_test.go - a direct skill-point reward pays whole points

A Forgotten World RS quest's reward row pays skill points as named
(definition.RewardSkillPoints): completion credits them to the SP balance
through progression's door-free updater inside the reward transaction and
answers with the skill-points refresh frame. A balance the SP cap already
fills refuses the turn-in rather than lose the payment, and a runtime
without the granter refuses to boot over such a definition.

===========================================================================
*/
package quest

import (
	"bytes"
	"strings"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
)

// The fixture quest and its payment (QNO_FW_RS1_002's row: 100 points).
const (
	skillPointRewardRefID  = 904
	skillPointRewardAmount = 100
	// The SP balance cap (progression.earnedSkillBalance).
	skillPointBalanceCap = 0x7fffffff
)

/*
================
skillPointRewardRuntime

One talk quest paying skill points, wired with progression's real
updaters over a detached character door: no game data.
================
*/
func skillPointRewardRuntime(t *testing.T) (*Runtime, *Definition) {
	t.Helper()
	def := &Definition{QuestSpec: QuestSpec{Codename: "QNO_FW_RS_FIXTURE", Objective: ObjectiveTalk, KindByte: 1,
		RewardSkillPoints: skillPointRewardAmount}, RefID: skillPointRewardRefID, CountryByte: 3}
	defs := &Definitions{byRefID: map[uint32]*Definition{skillPointRewardRefID: def},
		byCodename: map[string]*Definition{def.Codename: def}, ordered: []*Definition{def}}
	deps := &enterworld.Deps{}
	stats := progression.NewRuntime(deps)
	rt, err := NewRuntime(deps, defs, stats.ExperienceUpdater(), stats.SkillPointsUpdater())
	if err != nil {
		t.Fatalf("NewRuntime: %v", err)
	}
	return rt, def
}

/*
================
skillPointRewardCharacter

A character holding the fixture quest, with the given SP balance.
================
*/
func skillPointRewardCharacter(def *Definition, balance int64) *enterworld.Character {
	character := questCharacter()
	character.SkillPoints = &balance
	character.ActiveQuests = []enterworld.ActiveQuestRecord{BuildActiveQuestRecord(def, 0)}
	return character
}

/*
================
TestSkillPointRewardPaysIntoTheBalance
================
*/
func TestSkillPointRewardPaysIntoTheBalance(t *testing.T) {
	rt, def := skillPointRewardRuntime(t)
	character := skillPointRewardCharacter(def, 50)

	result, err := rt.CompleteTalkQuest(character, def.Codename)
	if err != nil {
		t.Fatalf("CompleteTalkQuest: %v", err)
	}
	if character.SkillPoints == nil || *character.SkillPoints != 50+skillPointRewardAmount {
		t.Fatalf("balance %v, want %d", character.SkillPoints, 50+skillPointRewardAmount)
	}
	if len(character.ActiveQuests) != 0 || len(character.CompletedQuestIds) != 1 ||
		character.CompletedQuestIds[0] != skillPointRewardRefID {
		t.Fatalf("journal after completion: %+v", character)
	}
	want := wire.EncodePointsSkillUpdate(50+skillPointRewardAmount, false)
	found := false
	for _, frame := range result.Frames {
		if frame.Opcode == wire.OpPointsUpdate && bytes.Equal(frame.Payload, want) {
			found = true
		}
	}
	if !found {
		t.Fatalf("no skill-points refresh frame in %v", result.Frames)
	}
}

/*
================
TestSkillPointRewardRefusesAtTheCap

A balance already at the SP cap absorbs the whole payment: the turn-in
refuses and the quest stays active, as an EXP grant at the level cap does.
================
*/
func TestSkillPointRewardRefusesAtTheCap(t *testing.T) {
	rt, def := skillPointRewardRuntime(t)
	character := skillPointRewardCharacter(def, skillPointBalanceCap)

	if _, err := rt.CompleteTalkQuest(character, def.Codename); err == nil {
		t.Fatal("completion at the SP cap paid nothing and still completed")
	}
	if len(character.ActiveQuests) != 1 || *character.SkillPoints != skillPointBalanceCap {
		t.Fatalf("refusal mutated the character: %+v", character)
	}
}

/*
================
TestNewRuntimeRefusesSkillPointRewardWithoutGranter
================
*/
func TestNewRuntimeRefusesSkillPointRewardWithoutGranter(t *testing.T) {
	def := &Definition{QuestSpec: QuestSpec{Codename: "QNO_FW_RS_FIXTURE", Objective: ObjectiveTalk, KindByte: 1,
		RewardSkillPoints: skillPointRewardAmount}, RefID: skillPointRewardRefID, CountryByte: 3}
	defs := &Definitions{byRefID: map[uint32]*Definition{skillPointRewardRefID: def},
		byCodename: map[string]*Definition{def.Codename: def}, ordered: []*Definition{def}}

	_, err := NewRuntime(&enterworld.Deps{}, defs, nil, nil)
	if err == nil || !strings.Contains(err.Error(), def.Codename) {
		t.Fatalf("an SP-paying definition with no granter must refuse naming it, got %v", err)
	}
}

/*
================
paySkillPoints

The granter of a runtime over all shipped definitions, for tests that look
at markers or dialog: some of those quests pay skill points, and a runtime
without a granter refuses to start. It accepts and changes nothing.
================
*/
func paySkillPoints(*enterworld.Character, int64) ([]wire.Frame, bool) { return nil, true }
