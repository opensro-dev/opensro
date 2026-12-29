package action

import (
	"bytes"
	"errors"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

type fullQuestBag struct{}

func TestUnfinishedQuestDialogueCannotMutateQuest(t *testing.T) {
	c := testCharacter()
	rt := selectTestRuntime(c)
	rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
	npc := rt.NpcRoster[0]
	rt.Selected.Set(testDivision, c.Name, npc.ObjectID)
	rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, Stage: npcDialogOptions, Options: []NpcQuestOption{{Codename: "QUEST", PromptSymbol: "ONGOING", Informational: true}}})
	rt.NpcQuests.Accept = func(*enterworld.Character, string) ([]wire.Frame, error) {
		t.Fatal("informational row accepted quest")
		return nil, nil
	}
	frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{5})
	if refusal != "" || len(frames) != 1 || string(frames[0].Payload) != string(wire.EncodeNpcDialogAnswer("ONGOING")) {
		t.Fatalf("%v %q", frames, refusal)
	}
	if _, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{2}); refusal == "" {
		t.Fatal("informational row retained Yes")
	}
}

/*
================
TestSideTalkRecordsItsLineThroughFinish

A side-talk row speaks its line once and records it as heard through the
quest owner (the native pending bit); a refusal answers the NPC's base line.
================
*/
func TestSideTalkRecordsItsLineThroughFinish(t *testing.T) {
	for _, refused := range []bool{false, true} {
		c := testCharacter()
		rt := selectTestRuntime(c)
		rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
		npc := rt.NpcRoster[0]
		rt.Selected.Set(testDivision, c.Name, npc.ObjectID)
		rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, DefaultSymbol: "BASE",
			Stage: npcDialogOptions, Options: []NpcQuestOption{{Codename: "side-talk:QUEST~1", PromptSymbol: "SLAVE", SideTalk: true}}})
		var heard []string
		rt.NpcQuests.Finish = func(_ *enterworld.Character, codename, npcCodename string) ([]wire.Frame, error) {
			heard = append(heard, codename+"@"+npcCodename)
			if refused {
				return nil, errors.New("already heard")
			}
			return nil, nil
		}
		frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{5})
		want := "SLAVE"
		if refused {
			want = "BASE"
		}
		if refusal != "" || len(frames) != 1 || string(frames[0].Payload) != string(wire.EncodeNpcDialogAnswer(want)) {
			t.Fatalf("refused=%v: %v %q", refused, frames, refusal)
		}
		if len(heard) != 1 || heard[0] != "side-talk:QUEST~1@"+npc.Codename {
			t.Fatalf("side talk recorded %v", heard)
		}
		if _, ok := rt.NpcDialogs.Get(testDivision, c.Name); ok {
			t.Fatal("side talk kept the conversation open")
		}
	}
}

/*
================
TestRewardRowLeadsToTheRewardWindow

A selection quest's row speaks its line, after its story pages when it has
any, with the reply that opens the reward window. It asks no question and
pays nothing, and the reply itself ends the talk.
================
*/
func TestRewardRowLeadsToTheRewardWindow(t *testing.T) {
	for _, pages := range [][]NpcDialogPage{nil, {{PromptSymbol: "STORY", ReplySymbol: "NEXT"}}} {
		c := testCharacter()
		rt := selectTestRuntime(c)
		rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
		npc := rt.NpcRoster[0]
		rt.Selected.Set(testDivision, c.Name, npc.ObjectID)
		rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, DefaultSymbol: "BASE",
			Stage: npcDialogOptions, Options: []NpcQuestOption{{Codename: "QUEST", PromptSymbol: "THANKS", Pages: pages, Reward: true}}})
		rt.NpcQuests.Finish = func(*enterworld.Character, string, string) ([]wire.Frame, error) {
			t.Fatal("the NPC paid a selection quest")
			return nil, nil
		}
		frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{npcDialogFirstRow})
		for range pages {
			frames, refusal = rt.HandleNpcDialogResponse(testDivision, c, []byte{npcDialogFirstRow})
		}
		want := wire.EncodeNpcDialogOptions("THANKS", []string{"SN_TALK_COMMON_REWARD"})
		if refusal != "" || len(frames) != 1 || string(frames[0].Payload) != string(want) {
			t.Fatalf("%d pages: %v %q", len(pages), frames, refusal)
		}
		if _, open := rt.NpcDialogs.Get(testDivision, c.Name); open {
			t.Fatal("the reward line kept the conversation open")
		}
		if _, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{npcDialogFirstRow}); refusal != "" {
			t.Fatalf("the reward reply was refused: %q", refusal)
		}
		if _, selected := rt.Selected.Get(testDivision, c.Name); selected {
			t.Fatal("the reward reply did not end the talk")
		}
	}
}

func TestQuestAcceptanceAndDenialUseAuthoredResponses(t *testing.T) {
	for _, choice := range []byte{2, 3} {
		c := testCharacter()
		rt := selectTestRuntime(c)
		rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
		npc := rt.NpcRoster[0]
		rt.Selected.Set(testDivision, c.Name, npc.ObjectID)
		rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, DefaultSymbol: "BASE", Stage: npcDialogConfirm, Pending: NpcQuestOption{Codename: "QUEST", AcceptResponseSymbol: "ACCEPT", DenyResponseSymbol: "DENY"}})
		calls := 0
		rt.NpcQuests.Accept = func(*enterworld.Character, string) ([]wire.Frame, error) { calls++; return nil, nil }
		frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{choice})
		want, count := "DENY", 0
		if choice == 2 {
			want, count = "ACCEPT", 1
		}
		if refusal != "" || len(frames) != 1 || string(frames[0].Payload) != string(wire.EncodeNpcDialogAnswer(want)) || calls != count {
			t.Fatalf("choice %d: %v %q calls %d", choice, frames, refusal, calls)
		}
		if _, exists := rt.NpcDialogs.Get(testDivision, c.Name); exists {
			t.Fatal("response retained stale confirmation")
		}
	}
}

func TestNpcEligibilityRefusalConfirmClosesAndReselectionRefreshesOffers(t *testing.T) {
	c := testCharacter()
	rt := selectTestRuntime(c)
	rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
	rt.NpcRoster[0].TalkFlags |= simulation.NpcTalkFlagTalk
	rt.NpcRoster[0].BaseSpeechSymbol = "NPC_BS"
	npc := rt.NpcRoster[0]
	rt.Selected.Set(testDivision, c.Name, npc.ObjectID)
	eligible, calls := true, 0
	rt.NpcQuests.Options = func(string, *enterworld.Character, string) []NpcQuestOption {
		if !eligible {
			return nil
		}
		return []NpcQuestOption{{Codename: "Q_TEST", TitleSymbol: "SN_Q_TEST", PromptSymbol: "SN_TALK_Q_TEST"}}
	}
	rt.NpcQuests.Accept = func(*enterworld.Character, string) ([]wire.Frame, error) {
		calls++
		return nil, errors.New("prerequisite changed after offer")
	}
	if _, refusal := rt.HandleNpcAction(testDivision, c, npcActionBody(npc.ObjectID, simulation.NpcTalkFlagTalk)); refusal != "" {
		t.Fatal(refusal)
	}
	if _, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{5}); refusal != "" {
		t.Fatal(refusal)
	}
	eligible = false
	frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{2})
	if refusal != "" || len(frames) != 1 || string(frames[0].Payload) != string(wire.EncodeNpcDialogAnswer("NPC_BS")) {
		t.Fatalf("refusal left client waiting: %v %q", frames, refusal)
	}
	if _, exists := rt.NpcDialogs.Get(testDivision, c.Name); exists {
		t.Fatal("stale confirmation survived")
	}
	if _, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{2}); refusal == "" || calls != 1 {
		t.Fatal("duplicate Yes reached mutation owner")
	}
	frames, refusal = rt.HandleNpcDialogResponse(testDivision, c, []byte{1})
	if refusal != "" || len(frames) != 1 || frames[0].Opcode != wire.OpTalkCloseResult || string(frames[0].Payload) != "\x01" {
		t.Fatalf("Confirm did not close informational dialogue: %v %q", frames, refusal)
	}
	if _, selected := rt.Selected.Get(testDivision, c.Name); selected {
		t.Fatal("Confirm retained server selection")
	}
	if duplicate, reason := rt.HandleNpcDialogResponse(testDivision, c, []byte{1}); len(duplicate) != 0 || reason == "" {
		t.Fatal("duplicate Confirm reopened conversation")
	}
	eligible = true
	rt.Selected.Set(testDivision, c.Name, npc.ObjectID)
	frames, refusal = rt.HandleNpcAction(testDivision, c, npcActionBody(npc.ObjectID, simulation.NpcTalkFlagTalk))
	if refusal != "" || len(frames) != 1 || frames[0].Payload[0] != 4 {
		t.Fatalf("Reselection did not rebuild eligible offers: %v %q", frames, refusal)
	}
	rt.NpcDialogs.Clear(testDivision, c.Name)
	rt.Selected.Clear(testDivision, c.Name)
	if frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{1}); refusal == "" || len(frames) != 0 {
		t.Fatal("Confirm reopened an unselected NPC")
	}
}

func (fullQuestBag) Error() string          { return "inventory full" }
func (fullQuestBag) DialogueSymbol() string { return "SN_TALK_QNO_CH_POTION_1_05" }

func TestNpcRewardRefusalUsesAuthoredTextAndReopenCanRetry(t *testing.T) {
	c := testCharacter()
	rt := selectTestRuntime(c)
	rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
	rt.NpcRoster[0].TalkFlags |= simulation.NpcTalkFlagTalk
	npc := rt.NpcRoster[0]
	rt.Selected.Set(testDivision, c.Name, npc.ObjectID)
	rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, Stage: npcDialogConfirm, Pending: NpcQuestOption{Codename: "Q_TEST", Complete: true}})
	calls := 0
	rt.NpcQuests.Finish = func(_ *enterworld.Character, code, npcCode string) ([]wire.Frame, error) {
		if code != "Q_TEST" || npcCode != npc.Codename {
			t.Fatal("lost selected NPC identity")
		}
		calls++
		return nil, fullQuestBag{}
	}
	frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{2})
	if refusal != "" || len(frames) != 1 || string(frames[0].Payload) != string(wire.EncodeNpcDialogAnswer(fullQuestBag{}.DialogueSymbol())) {
		t.Fatalf("inventory refusal disappeared: %v %q", frames, refusal)
	}
	if calls != 1 {
		t.Fatal("reward owner not called")
	}
	if _, exists := rt.NpcDialogs.Get(testDivision, c.Name); exists {
		t.Fatal("stale confirmation survived refusal")
	}
	if _, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{2}); refusal == "" || calls != 1 {
		t.Fatal("replayed stale confirmation")
	}
}

func npcActionBody(gid, mask uint32) []byte {
	return wire.NewWriter(8).U32(gid).U32(mask).Payload()
}

func TestNpcDialogQuestSessionIsSelectionBound(t *testing.T) {
	character := testCharacter()
	rt := selectTestRuntime(character)
	rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
	rt.NpcRoster[0].BaseSpeechSymbol = "NPC_BS"
	rt.NpcRoster[0].QuestSpeechSymbol = "NPC_PS"
	rt.NpcRoster[0].TalkFlags |= simulation.NpcTalkFlagTalk
	gid := rt.NpcRoster[0].ObjectID
	rt.Selected.Set(testDivision, character.Name, gid)

	accepted := ""
	rt.NpcQuests = NpcQuestHooks{
		Options: func(string, *enterworld.Character, string) []NpcQuestOption {
			return []NpcQuestOption{{Codename: "Q_TEST", TitleSymbol: "SN_Q_TEST", PromptSymbol: "SN_TALK_Q_TEST"}}
		},
		Accept: func(_ *enterworld.Character, codename string) ([]wire.Frame, error) {
			accepted = codename
			return []wire.Frame{{Opcode: 0x31ED, Payload: []byte{1}}}, nil
		},
	}

	frames, refusal := rt.HandleNpcAction(testDivision, character, npcActionBody(gid, simulation.NpcTalkFlagTalk))
	if refusal != "" || len(frames) != 1 || frames[0].Opcode != wire.OpNpcDialog || frames[0].Payload[0] != 4 {
		t.Fatalf("talk open = frames %#v refusal %q, want kind-4", frames, refusal)
	}
	frames, refusal = rt.HandleNpcDialogResponse(testDivision, character, []byte{5})
	if refusal != "" || len(frames) != 1 || frames[0].Payload[0] != 3 || accepted != "" {
		t.Fatalf("option = frames %#v refusal %q accepted %q, want confirm only", frames, refusal, accepted)
	}
	frames, refusal = rt.HandleNpcDialogResponse(testDivision, character, []byte{2})
	if refusal != "" || accepted != "Q_TEST" || len(frames) != 2 || frames[0].Opcode != 0x31ED || frames[1].Payload[0] != 4 {
		t.Fatalf("confirm = frames %#v refusal %q accepted %q", frames, refusal, accepted)
	}

	// Re-open, then replace selection. A delayed response must not mutate.
	rt.Selected.Set(testDivision, character.Name, gid)
	_, _ = rt.HandleNpcAction(testDivision, character, npcActionBody(gid, simulation.NpcTalkFlagTalk))
	rt.Selected.Set(testDivision, character.Name, gid+1)
	accepted = ""
	if _, refusal = rt.HandleNpcDialogResponse(testDivision, character, []byte{5}); refusal == "" || accepted != "" {
		t.Fatalf("stale response refusal=%q accepted=%q", refusal, accepted)
	}
}

/*
================
TestNpcDialogOfferAtTheQuestCapShowsTheMaxQuestRow

At 33 quests under way the offer's confirmation is the single
SN_TALK_COMMON_MAXQUEST row and nothing can be accepted; a hand-in at
the cap still confirms.
================
*/
func TestNpcDialogOfferAtTheQuestCapShowsTheMaxQuestRow(t *testing.T) {
	character := testCharacter()
	for i := 0; i < enterworld.MaxActiveQuests; i++ {
		character.ActiveQuests = append(character.ActiveQuests, enterworld.ActiveQuestRecord{RefID: 900000 + uint32(i)})
	}
	rt := selectTestRuntime(character)
	rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
	rt.NpcRoster[0].BaseSpeechSymbol = "NPC_BS"
	rt.NpcRoster[0].QuestSpeechSymbol = "NPC_PS"
	rt.NpcRoster[0].TalkFlags |= simulation.NpcTalkFlagTalk
	gid := rt.NpcRoster[0].ObjectID
	rt.Selected.Set(testDivision, character.Name, gid)

	calls := 0
	rt.NpcQuests = NpcQuestHooks{
		Options: func(string, *enterworld.Character, string) []NpcQuestOption {
			return []NpcQuestOption{
				{Codename: "Q_NEW", TitleSymbol: "SN_Q_NEW", PromptSymbol: "SN_TALK_Q_NEW"},
				{Codename: "Q_DONE", TitleSymbol: "SN_Q_DONE", PromptSymbol: "SN_TALK_Q_DONE", Complete: true},
			}
		},
		Accept: func(_ *enterworld.Character, _ string) ([]wire.Frame, error) {
			calls++
			return nil, nil
		},
		Finish: func(_ *enterworld.Character, _ string, _ string) ([]wire.Frame, error) {
			calls++
			return []wire.Frame{{Opcode: 0x31ED, Payload: []byte{1}}}, nil
		},
	}

	frames, refusal := rt.HandleNpcAction(testDivision, character, npcActionBody(gid, simulation.NpcTalkFlagTalk))
	if refusal != "" || len(frames) != 1 || frames[0].Payload[0] != 4 {
		t.Fatalf("talk open = frames %#v refusal %q, want kind-4", frames, refusal)
	}
	frames, refusal = rt.HandleNpcDialogResponse(testDivision, character, []byte{5})
	if refusal != "" || len(frames) != 1 || frames[0].Payload[0] != 4 {
		t.Fatalf("capped offer = frames %#v refusal %q, want kind-4 rows", frames, refusal)
	}
	if !bytes.Contains(frames[0].Payload, []byte(npcDialogMaxQuestRow)) {
		t.Fatalf("capped offer rows = %x, want the max-quest row", frames[0].Payload)
	}
	if calls != 0 {
		t.Fatal("a capped offer called the quest owner")
	}
	if _, exists := rt.NpcDialogs.Get(testDivision, character.Name); exists {
		t.Fatal("the max-quest row left a live conversation")
	}

	// The second row is a hand-in: it still confirms at the cap.
	rt.Selected.Set(testDivision, character.Name, gid)
	_, _ = rt.HandleNpcAction(testDivision, character, npcActionBody(gid, simulation.NpcTalkFlagTalk))
	frames, refusal = rt.HandleNpcDialogResponse(testDivision, character, []byte{6})
	if refusal != "" || len(frames) != 1 || frames[0].Payload[0] != 3 {
		t.Fatalf("capped hand-in = frames %#v refusal %q, want the confirm", frames, refusal)
	}
	frames, refusal = rt.HandleNpcDialogResponse(testDivision, character, []byte{2})
	if refusal != "" || calls != 1 || len(frames) != 2 {
		t.Fatalf("capped hand-in confirm = frames %#v refusal %q calls %d", frames, refusal, calls)
	}
}

/*
================
TestQuestOfferPagesTurnBeforeTheQuestion

Rahid 5's offer pages through four story prompts, each with one reply row,
before the authored offer asks for acceptance. Only the reply row turns a
page; acceptance is reachable only after the last page.
================
*/
func TestQuestOfferPagesTurnBeforeTheQuestion(t *testing.T) {
	c := testCharacter()
	rt := selectTestRuntime(c)
	rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
	npc := rt.NpcRoster[0]
	rt.Selected.Set(testDivision, c.Name, npc.ObjectID)
	pages := []NpcDialogPage{{PromptSymbol: "P1", ReplySymbol: "R1"}, {PromptSymbol: "P2", ReplySymbol: "R2"}}
	rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, DefaultSymbol: "BASE",
		Stage: npcDialogOptions, Options: []NpcQuestOption{{Codename: "QUEST", PromptSymbol: "OFFER", AcceptResponseSymbol: "ACCEPT", Pages: pages}}})
	accepted := 0
	rt.NpcQuests.Accept = func(*enterworld.Character, string) ([]wire.Frame, error) { accepted++; return nil, nil }
	for _, page := range pages {
		frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{npcDialogFirstRow})
		want := wire.EncodeNpcDialogOptions(page.PromptSymbol, []string{page.ReplySymbol})
		if refusal != "" || len(frames) != 1 || string(frames[0].Payload) != string(want) {
			t.Fatalf("page %s: %v %q", page.PromptSymbol, frames, refusal)
		}
		if _, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{2}); refusal == "" || accepted != 0 {
			t.Fatal("a page accepted the quest")
		}
	}
	frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{npcDialogFirstRow})
	if refusal != "" || len(frames) != 1 || string(frames[0].Payload) != string(wire.EncodeNpcDialogConfirm("OFFER")) {
		t.Fatalf("last page did not open the offer: %v %q", frames, refusal)
	}
	frames, refusal = rt.HandleNpcDialogResponse(testDivision, c, []byte{2})
	if refusal != "" || accepted != 1 || string(frames[len(frames)-1].Payload) != string(wire.EncodeNpcDialogAnswer("ACCEPT")) {
		t.Fatalf("offer after pages did not accept: %v %q %d", frames, refusal, accepted)
	}
}

/*
================
TestQuestOfferAcceptRowAcceptsWithoutAQuestion

QNO_WC_POTION_4's _01 shows one NEXT row and NEXT accepts: no
yes/no confirm opens, and only that row is answered.
================
*/
func TestQuestOfferAcceptRowAcceptsWithoutAQuestion(t *testing.T) {
	c := testCharacter()
	rt := selectTestRuntime(c)
	rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
	npc := rt.NpcRoster[0]
	rt.Selected.Set(testDivision, c.Name, npc.ObjectID)
	rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, DefaultSymbol: "BASE",
		Stage: npcDialogOptions, Options: []NpcQuestOption{{Codename: "QUEST", PromptSymbol: "OFFER", AcceptResponseSymbol: "ACCEPT", AcceptRowSymbol: "NEXT"}}})
	accepted := 0
	rt.NpcQuests.Accept = func(*enterworld.Character, string) ([]wire.Frame, error) { accepted++; return nil, nil }
	frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{npcDialogFirstRow})
	if refusal != "" || len(frames) != 1 || string(frames[0].Payload) != string(wire.EncodeNpcDialogOptions("OFFER", []string{"NEXT"})) {
		t.Fatalf("offer did not show its accept row: %v %q", frames, refusal)
	}
	if _, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{npcDialogConfirmYes}); refusal == "" || accepted != 0 {
		t.Fatal("a confirm yes answered the accept row")
	}
	frames, refusal = rt.HandleNpcDialogResponse(testDivision, c, []byte{npcDialogFirstRow})
	if refusal != "" || accepted != 1 || string(frames[len(frames)-1].Payload) != string(wire.EncodeNpcDialogAnswer("ACCEPT")) {
		t.Fatalf("the accept row did not accept: %v %q %d", frames, refusal, accepted)
	}
	if _, open := rt.NpcDialogs.Get(testDivision, c.Name); open {
		t.Fatal("acceptance kept the conversation open")
	}
}

/*
================
TestQuestOfferPageRefusalRow

KT_SMITH_2's _01 page shows a second row (_04). Choosing it refuses the
quest through the Refuse hook and answers the page's refusal line; a
refusal the quest owner turns down answers the base prompt instead.
================
*/
func TestQuestOfferPageRefusalRow(t *testing.T) {
	page := NpcDialogPage{PromptSymbol: "P1", ReplySymbol: "GO_ON", RefuseSymbol: "NEVER", RefuseResponseSymbol: "SO_BE_IT"}
	for _, refuseError := range []error{nil, errors.New("not on offer")} {
		c := testCharacter()
		rt := selectTestRuntime(c)
		rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
		npc := rt.NpcRoster[0]
		rt.Selected.Set(testDivision, c.Name, npc.ObjectID)
		rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, DefaultSymbol: "BASE",
			Stage: npcDialogOptions, Options: []NpcQuestOption{{Codename: "QUEST", PromptSymbol: "OFFER", Pages: []NpcDialogPage{page}}}})
		refused := ""
		rt.NpcQuests.Refuse = func(_ *enterworld.Character, codename string) ([]wire.Frame, error) {
			refused = codename
			return nil, refuseError
		}
		frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{npcDialogFirstRow})
		want := wire.EncodeNpcDialogOptions("P1", []string{"GO_ON", "NEVER"})
		if refusal != "" || len(frames) != 1 || string(frames[0].Payload) != string(want) {
			t.Fatalf("page frame = %v %q, want both rows", frames, refusal)
		}
		frames, refusal = rt.HandleNpcDialogResponse(testDivision, c, []byte{npcDialogFirstRow + 1})
		answer := "SO_BE_IT"
		if refuseError != nil {
			answer = "BASE"
		}
		if refusal != "" || refused != "QUEST" || len(frames) != 1 || string(frames[0].Payload) != string(wire.EncodeNpcDialogAnswer(answer)) {
			t.Fatalf("refusal row (owner error %v) = %v %q refused %q, want %s", refuseError, frames, refusal, refused, answer)
		}
		if _, live := rt.NpcDialogs.Get(testDivision, c.Name); live {
			t.Fatal("the refusal left the conversation open")
		}
	}
}

/*
================
dialogRefusalFixture

A live selected roster NPC with the spawn gate the dialog liveness
checks read; the caller stores the conversation it wants refused.
================
*/
func dialogRefusalFixture(t *testing.T) (*Runtime, *enterworld.Character, simulation.NpcDef) {
	t.Helper()
	c := testCharacter()
	rt := selectTestRuntime(c)
	rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true, AtPlayer: true}
	npc := rt.NpcRoster[0]
	rt.Selected.Set(testDivision, c.Name, npc.ObjectID)
	return rt, c, npc
}

/*
================
assertDialogRefused

A refused choice answers the one closing dialog line (the base symbol
with its Exit row), leaves no conversation behind, and counts once
under its reason class (#2293).
================
*/
func assertDialogRefused(t *testing.T, rt *Runtime, c *enterworld.Character, frames []wire.Frame, refusal, symbol string) {
	t.Helper()
	if refusal == "" || len(frames) != 1 || frames[0].Opcode != wire.OpNpcDialog ||
		string(frames[0].Payload) != string(wire.EncodeNpcDialogAnswer(symbol)) {
		t.Fatalf("refusal = %+v / %q, want one closing answer %q", frames, refusal, symbol)
	}
	if _, live := rt.NpcDialogs.Get(testDivision, c.Name); live {
		t.Fatal("the refusal left the conversation open")
	}
}

/*
================
TestNpcDialogMalformedChoiceIsAnswered
================
*/
func TestNpcDialogMalformedChoiceIsAnswered(t *testing.T) {
	rt, c, npc := dialogRefusalFixture(t)
	for _, payload := range [][]byte{{}, {5, 5}} {
		rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, DefaultSymbol: "BASE",
			Stage: npcDialogOptions, Options: []NpcQuestOption{{Codename: "QUEST", PromptSymbol: "OFFER", Informational: true}}})
		frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, payload)
		assertDialogRefused(t, rt, c, frames, refusal, "BASE")
	}
	if got := rt.npcDialogRefusals.count(npcDialogRefusalMalformed); got != 2 {
		t.Fatalf("malformed refusals counted %d, want 2", got)
	}
}

/*
================
TestNpcDialogChoiceWithoutConversationIsAnswered

The still-selected live NPC's base line closes a pane the server has
forgotten; with no selection there is no line, only the count.
================
*/
func TestNpcDialogChoiceWithoutConversationIsAnswered(t *testing.T) {
	rt, c, _ := dialogRefusalFixture(t)
	rt.NpcRoster[0].BaseSpeechSymbol = "NPC_BS"
	frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{7})
	assertDialogRefused(t, rt, c, frames, refusal, "NPC_BS")
	rt.Selected.Clear(testDivision, c.Name)
	frames, refusal = rt.HandleNpcDialogResponse(testDivision, c, []byte{7})
	if refusal == "" || len(frames) != 0 {
		t.Fatalf("unanswerable refusal = %+v / %q, want no frames and a reason", frames, refusal)
	}
	if got := rt.npcDialogRefusals.count(npcDialogRefusalNoConversation); got != 2 {
		t.Fatalf("no-conversation refusals counted %d, want 2", got)
	}
}

/*
================
TestNpcDialogChoiceForUnselectedNpcIsAnswered
================
*/
func TestNpcDialogChoiceForUnselectedNpcIsAnswered(t *testing.T) {
	rt, c, npc := dialogRefusalFixture(t)
	rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, DefaultSymbol: "BASE",
		Stage: npcDialogOptions, Options: []NpcQuestOption{{Codename: "QUEST", PromptSymbol: "OFFER", Informational: true}}})
	rt.Selected.Set(testDivision, c.Name, npc.ObjectID+1)
	frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{5})
	assertDialogRefused(t, rt, c, frames, refusal, "BASE")
	if got := rt.npcDialogRefusals.count(npcDialogRefusalNpcUnselected); got != 1 {
		t.Fatalf("unselected refusals counted %d, want 1", got)
	}
}

/*
================
TestNpcDialogChoiceForOutOfScopeNpcIsAnswered
================
*/
func TestNpcDialogChoiceForOutOfScopeNpcIsAnswered(t *testing.T) {
	rt, c, npc := dialogRefusalFixture(t)
	rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, DefaultSymbol: "BASE",
		Stage: npcDialogOptions, Options: []NpcQuestOption{{Codename: "QUEST", PromptSymbol: "OFFER", Informational: true}}})
	rt.NpcRoster = nil
	frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{5})
	assertDialogRefused(t, rt, c, frames, refusal, "BASE")
	if got := rt.npcDialogRefusals.count(npcDialogRefusalNpcOutOfScope); got != 1 {
		t.Fatalf("out-of-scope refusals counted %d, want 1", got)
	}
}

/*
================
TestNpcDialogChoiceOutsideRowsIsCounted

A choice byte that matches no row on screen (an options row past the
end, a confirm choice that is neither yes nor no) cannot come from the
rows the client shows: the live conversation is kept for the real
click, and the refusal is only counted.
================
*/
func TestNpcDialogChoiceOutsideRowsIsCounted(t *testing.T) {
	rt, c, npc := dialogRefusalFixture(t)
	rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, DefaultSymbol: "BASE",
		Stage: npcDialogOptions, Options: []NpcQuestOption{{Codename: "QUEST", PromptSymbol: "OFFER", Informational: true}}})
	frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{9})
	if refusal == "" || len(frames) != 0 {
		t.Fatalf("options mismatch = %+v / %q, want no frames and a reason", frames, refusal)
	}
	rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, DefaultSymbol: "BASE",
		Stage: npcDialogConfirm, Pending: NpcQuestOption{Codename: "QUEST"}})
	frames, refusal = rt.HandleNpcDialogResponse(testDivision, c, []byte{7})
	if refusal == "" || len(frames) != 0 {
		t.Fatalf("confirm mismatch = %+v / %q, want no frames and a reason", frames, refusal)
	}
	if _, live := rt.NpcDialogs.Get(testDivision, c.Name); !live {
		t.Fatal("a mismatched choice ended the live conversation")
	}
	if got := rt.npcDialogRefusals.count(npcDialogRefusalChoiceMismatch); got != 2 {
		t.Fatalf("mismatched-choice refusals counted %d, want 2", got)
	}
}

/*
================
TestNpcDialogChoiceWithoutOwnerIsAnswered
================
*/
func TestNpcDialogChoiceWithoutOwnerIsAnswered(t *testing.T) {
	rt, c, npc := dialogRefusalFixture(t)
	rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, DefaultSymbol: "BASE",
		Stage: npcDialogOptions, Options: []NpcQuestOption{{Codename: "SERVICE", PromptSymbol: "OFFER", Immediate: true}}})
	frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{5})
	assertDialogRefused(t, rt, c, frames, refusal, "BASE")
	if got := rt.npcDialogRefusals.count(npcDialogRefusalOwnerMissing); got != 1 {
		t.Fatalf("owner-missing refusals counted %d, want 1", got)
	}
}

/*
================
TestNpcDialogChoiceWithUnknownStageIsAnswered
================
*/
func TestNpcDialogChoiceWithUnknownStageIsAnswered(t *testing.T) {
	rt, c, npc := dialogRefusalFixture(t)
	rt.NpcDialogs.Put(testDivision, c.Name, npcDialogSession{NpcGID: npc.ObjectID, NpcCode: npc.Codename, DefaultSymbol: "BASE",
		Stage: npcDialogStage(99), Pending: NpcQuestOption{Codename: "QUEST"}})
	frames, refusal := rt.HandleNpcDialogResponse(testDivision, c, []byte{5})
	assertDialogRefused(t, rt, c, frames, refusal, "BASE")
	if got := rt.npcDialogRefusals.count(npcDialogRefusalUnknownStage); got != 1 {
		t.Fatalf("unknown-stage refusals counted %d, want 1", got)
	}
}
