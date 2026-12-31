/*
===========================================================================

temple_ap_reward_test.go - a quest reward row's Egypt temple area points

Port-only, not native to v1.150 (#5994). A completion with
RewardAP/RewardAPType pays through the composed temple door with the job
byte read under the character door; the native rewards still complete
when the door is off or its save fails, and the spec validation refuses
a reward without one of the two associations.

===========================================================================
*/
package quest

import (
	"errors"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/pharaohtemple"
)

const templeAPRewardRefID = 905

// One recorded AwardTempleAP call.
type templeAPCall struct {
	job    uint8
	apType string
	points int32
}

/*
================
templeAPRewardRuntime

A runtime and one talk quest paying temple area points through the
AwardTempleAP door, with no game data.
================
*/
func templeAPRewardRuntime(t *testing.T, calls *[]templeAPCall) (*Runtime, *Definition) {
	t.Helper()
	def := &Definition{QuestSpec: QuestSpec{Codename: "QNO_TEMPLE_AP_FIXTURE", Objective: ObjectiveTalk, KindByte: 1,
		RewardAP: 100, RewardAPType: pharaohtemple.AssociationAnubis}, RefID: templeAPRewardRefID, CountryByte: 3}
	defs := &Definitions{byRefID: map[uint32]*Definition{templeAPRewardRefID: def},
		byCodename: map[string]*Definition{def.Codename: def}, ordered: []*Definition{def}}
	rt, err := NewRuntime(&enterworld.Deps{}, defs, nil, nil)
	if err != nil {
		t.Fatalf("NewRuntime: %v", err)
	}
	rt.AwardTempleAP = func(job uint8, apType string, points int32) error {
		*calls = append(*calls, templeAPCall{job: job, apType: apType, points: points})
		return nil
	}
	return rt, def
}

/*
================
templeAPCharacter

A character holding the fixture quest, dressed in the given job suit
(0 for no suit).
================
*/
func templeAPCharacter(def *Definition, job uint8) *enterworld.Character {
	c := questCharacter()
	if job != 0 {
		c.MissionInventory = []enterworld.InventoryRow{{Slot: enterworld.JobSuitSlot,
			TypeFlags: wire.PackTypeFlags(3, 1, 7, job), StackCount: 1}}
	}
	c.ActiveQuests = []enterworld.ActiveQuestRecord{BuildActiveQuestRecord(def, 0)}
	return c
}

/*
================
TestTempleAPRewardPaysWithTheDressedJob

Completing the quest calls the composed door once with the dressed job
byte, the row's association and its points; a jobless character passes
job 0 so the action lane pays no union.
================
*/
func TestTempleAPRewardPaysWithTheDressedJob(t *testing.T) {
	for _, job := range []uint8{0, 1, 2, 3, 4} {
		var calls []templeAPCall
		rt, def := templeAPRewardRuntime(t, &calls)
		character := templeAPCharacter(def, job)
		if _, err := rt.CompleteTalkQuest(character, def.Codename); err != nil {
			t.Fatalf("job %d completion: %v", job, err)
		}
		wantJob := job
		if wantJob == 4 { // not a job suit: DressedJob answers 0
			wantJob = 0
		}
		if len(calls) != 1 || calls[0] != (templeAPCall{job: wantJob, apType: pharaohtemple.AssociationAnubis, points: 100}) {
			t.Fatalf("job %d calls = %+v, want one award", job, calls)
		}
		if len(character.CompletedQuestIds) != 1 || character.CompletedQuestIds[0] != templeAPRewardRefID {
			t.Fatalf("job %d journal after completion: %+v", job, character)
		}
	}
}

/*
================
TestTempleAPRewardOffOrFailedSaveKeepsTheCompletion

With the door absent (SRO_PHARAOH_TEMPLE off) the quest still completes;
a refused save is logged after the commit and never refuses the turn-in.
================
*/
func TestTempleAPRewardOffOrFailedSaveKeepsTheCompletion(t *testing.T) {
	var calls []templeAPCall
	rt, def := templeAPRewardRuntime(t, &calls)
	rt.AwardTempleAP = nil
	if _, err := rt.CompleteTalkQuest(templeAPCharacter(def, 1), def.Codename); err != nil {
		t.Fatalf("completion with the door off: %v", err)
	}
	if len(calls) != 0 {
		t.Fatalf("door off still called: %+v", calls)
	}
	rt, def = templeAPRewardRuntime(t, &calls)
	rt.AwardTempleAP = func(uint8, string, int32) error { return errors.New("store closed") }
	character := templeAPCharacter(def, 1)
	if _, err := rt.CompleteTalkQuest(character, def.Codename); err != nil {
		t.Fatalf("completion after a failed AP save: %v", err)
	}
	if len(character.CompletedQuestIds) != 1 {
		t.Fatalf("journal after failed AP save: %+v", character)
	}
}

/*
================
TestValidateTempleAPReward

The spec validation refuses a non-positive AP, a missing association and
an unknown association, and accepts the two native APType names.
================
*/
func TestValidateTempleAPReward(t *testing.T) {
	for _, valid := range []QuestSpec{
		{},
		{Codename: "Q", RewardAP: 100, RewardAPType: pharaohtemple.AssociationAnubis},
		{Codename: "Q", RewardAP: 100, RewardAPType: pharaohtemple.AssociationHaroeris},
	} {
		if err := validateTempleAPReward(valid); err != nil {
			t.Fatalf("valid spec %+v = %v", valid, err)
		}
	}
	for _, invalid := range []QuestSpec{
		{Codename: "Q", RewardAP: -1},
		{Codename: "Q", RewardAP: 100},
		{Codename: "Q", RewardAP: 100, RewardAPType: "TEMPLE_UNKNOWN"},
		{Codename: "Q", RewardAPType: pharaohtemple.AssociationAnubis},
	} {
		if err := validateTempleAPReward(invalid); err == nil {
			t.Fatalf("invalid spec %+v accepted", invalid)
		}
	}
}
