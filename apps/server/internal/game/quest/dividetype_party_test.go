/*
===========================================================================

dividetype_party_test.go - the party quests' (DivideType 1) admission

A party quest is offered and starts only in a party sharing
experience and items, and its kills and gathering drops count only
while that party holds; every other divide type is offered, starts
and counts alone. The sharing probe is scripted per test.

===========================================================================
*/

package quest

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
)

// The one giver, monster and item of the hand-built party fixtures.
const (
	partyQuestNpc     = "NPC_PARTY_TEST"
	partyQuestMonster = "MOB_PARTY_TEST"
	partyQuestItem    = "ITEM_PARTY_TEST"
)

// The fixture quests' reference ids.
const (
	partyKillQuestID   = 951
	soloKillQuestID    = 952
	partyGatherQuestID = 953
)

/*
================
partyQuestRuntime

Hand-built definitions at one giver: a DivideType-1 kill quest, a
plain kill quest and a DivideType-1 gather quest. The runtime's
sharing-party probe reads *sharing, so a test moves its character in
and out of a sharing party by flipping one bool.
================
*/
func partyQuestRuntime(t *testing.T, sharing *bool) (*Runtime, *Definition, *Definition, *Definition) {
	t.Helper()
	kill := &Definition{QuestSpec: QuestSpec{Codename: "QPARTY_KILL", Objective: ObjectiveKill, KindByte: 1,
		KillMonsterCodenames: []string{partyQuestMonster}, KillCount: 3, DivideType: divideTypeStartParty,
		StartNpcCodename: partyQuestNpc, OfferPromptSymbol: "SN_PARTY_KILL"}, RefID: partyKillQuestID, CountryByte: 3}
	solo := &Definition{QuestSpec: QuestSpec{Codename: "QSOLO_KILL", Objective: ObjectiveKill, KindByte: 1,
		KillMonsterCodenames: []string{partyQuestMonster}, KillCount: 3,
		StartNpcCodename: partyQuestNpc, OfferPromptSymbol: "SN_SOLO_KILL"}, RefID: soloKillQuestID, CountryByte: 3}
	gather := &Definition{QuestSpec: QuestSpec{Codename: "QPARTY_GATHER", Objective: ObjectiveCollect, KindByte: 2,
		CollectItemCodename: partyQuestItem, CollectCount: 5, DivideType: divideTypeStartParty,
		MonsterDrop:      &MonsterDropRule{ItemCodename: partyQuestItem, MonsterCodenames: []string{partyQuestMonster}, ChancePercent: 100},
		StartNpcCodename: partyQuestNpc, OfferPromptSymbol: "SN_PARTY_GATHER"}, RefID: partyGatherQuestID, CountryByte: 3}
	defs := &Definitions{
		byRefID:    map[uint32]*Definition{partyKillQuestID: kill, soloKillQuestID: solo, partyGatherQuestID: gather},
		byCodename: map[string]*Definition{kill.Codename: kill, solo.Codename: solo, gather.Codename: gather},
		ordered:    []*Definition{kill, solo, gather},
	}
	rt, err := NewRuntime(&enterworld.Deps{}, defs, nil, nil)
	if err != nil {
		t.Fatalf("NewRuntime: %v", err)
	}
	rt.InSharingParty = func(*enterworld.Character) bool { return *sharing }
	return rt, kill, solo, gather
}

/*
================
offeredAtGiver

Whether codename stands among the giver's offers (not its turn-ins).
================
*/
func offeredAtGiver(rt *Runtime, c *enterworld.Character, codename string) bool {
	for _, option := range rt.OptionsForNpc(c, partyQuestNpc) {
		if option.Codename == codename && !option.Complete {
			return true
		}
	}
	return false
}

/*
================
partyQuestProgress

The kill counter of the character's active record of def.
================
*/
func partyQuestProgress(c *enterworld.Character, def *Definition) uint32 {
	for _, record := range c.ActiveQuests {
		if record.RefID == def.RefID {
			return recordProgress(missionRecord(record, missionDefinition(def, 0)))
		}
	}
	return 0
}

/*
================
TestPartyQuestStartsOnlyInASharingParty

Outside a party sharing experience and items the giver offers the
party quest to nobody and a forged acceptance refuses; the plain
quest beside it offers and starts as always, and in a sharing party
the party quest offers and starts.
================
*/
func TestPartyQuestStartsOnlyInASharingParty(t *testing.T) {
	sharing := false
	rt, kill, solo, _ := partyQuestRuntime(t, &sharing)
	c := questCharacter()
	if offeredAtGiver(rt, c, kill.Codename) {
		t.Fatal("the party quest was offered outside a sharing party")
	}
	if !offeredAtGiver(rt, c, solo.Codename) {
		t.Fatal("the plain quest was not offered outside a sharing party")
	}
	if _, err := rt.StartQuest(c, solo.Codename); err != nil {
		t.Fatalf("the plain quest refused to start: %v", err)
	}
	if _, err := rt.StartQuest(c, kill.Codename); err == nil {
		t.Fatal("the party quest started outside a sharing party")
	}
	if len(c.ActiveQuests) != 1 {
		t.Fatalf("a refused start left %d active quests, want the plain one", len(c.ActiveQuests))
	}
	sharing = true
	if !offeredAtGiver(rt, c, kill.Codename) {
		t.Fatal("the party quest was not offered in a sharing party")
	}
	if _, err := rt.StartQuest(c, kill.Codename); err != nil {
		t.Fatalf("the party quest refused a sharing party: %v", err)
	}
	if len(c.ActiveQuests) != 2 || partyQuestProgress(c, kill) != 0 {
		t.Fatalf("active quests %+v, want both started", c.ActiveQuests)
	}
}

/*
================
TestPartyQuestKillsCountOnlyInASharingParty

A holder's kills advance the party quest only while its holder
stands in a sharing party; the plain quest beside it counts either
way.
================
*/
func TestPartyQuestKillsCountOnlyInASharingParty(t *testing.T) {
	sharing := false
	rt, kill, solo, _ := partyQuestRuntime(t, &sharing)
	c := questCharacter()
	c.ActiveQuests = []enterworld.ActiveQuestRecord{BuildActiveQuestRecord(kill, 0), BuildActiveQuestRecord(solo, 0)}
	rt.CreditKillQuests(c, partyQuestMonster, 0, nil)
	if got := partyQuestProgress(c, kill); got != 0 {
		t.Fatalf("the party quest counted %d kills outside a sharing party", got)
	}
	if got := partyQuestProgress(c, solo); got != 1 {
		t.Fatalf("the plain quest counted %d kills, want 1", got)
	}
	sharing = true
	rt.CreditKillQuests(c, partyQuestMonster, 0, nil)
	if got := partyQuestProgress(c, kill); got != 1 {
		t.Fatalf("the party quest counted %d kills in a sharing party, want 1", got)
	}
	if got := partyQuestProgress(c, solo); got != 2 {
		t.Fatalf("the plain quest counted %d kills, want 2", got)
	}
}

/*
================
TestPartyQuestDropsOnlyInASharingParty

The party quest's gathering drop (a certain roll) falls only while
its holder stands in a sharing party.
================
*/
func TestPartyQuestDropsOnlyInASharingParty(t *testing.T) {
	sharing := false
	rt, _, _, gather := partyQuestRuntime(t, &sharing)
	c := questCharacter()
	c.ActiveQuests = []enterworld.ActiveQuestRecord{BuildActiveQuestRecord(gather, 0)}
	// A draw of 1: the native chance join fails a zero draw outright,
	// and a certain (100) chance passes every other sample.
	roll := func() (uint32, error) { return 1, nil }
	if got := rt.MonsterDropsFor(c, partyQuestMonster, 0, roll, nil); len(got) != 0 {
		t.Fatalf("the party quest dropped %+v outside a sharing party", got)
	}
	sharing = true
	got := rt.MonsterDropsFor(c, partyQuestMonster, 0, roll, nil)
	if len(got) != 1 || got[0].Codename != partyQuestItem {
		t.Fatalf("the party quest dropped %+v in a sharing party, want one %s", got, partyQuestItem)
	}
}
