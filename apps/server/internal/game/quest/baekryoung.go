/*
===========================================================================

baekryoung.go - the Baekryoung chain (QNO_TQ_BAEKRYOUNG_1..18)

Lee Baekryong of Jangan's white-snake chain of the later epoch: the
v1.150 client ships the chain's text and its instance worlds
(definitions 19..28), but no quest rows, so the catalog could not
resolve a single step until the build staged the later client's rows
(scripts/content/tomb_quest_tables.py, #5734). This file authors the
chain's specs as their slices land:

	10 - In Search of the White Snake: Baekryong opens his secret
	    gate to the Hall of Blazing Fire, where Sinmu the Flame
	    Master waits; the instance programme of
	    baekryoung10_layer.go runs the meeting, and Baekryong hears
	    the report.

The chain's plainer steps (1..9, 11, 12, 18) and the later instance
steps (13..17) land with their own slices; step 10's prerequisite
names step 9 as an external prerequisite until then (definitions.go),
so it registers now and unlocks when the chain does.

Reward scalars follow the v1.150 advertised reward strings (the
popup's own numbers, the precedence generate_compiled_quests.py
codifies); step 10's popup advertises 16,000 EXP and no item, where
the later reward table's row (4,000,100 EXP, no items) loses on the
scalar and agrees on the rest.

===========================================================================
*/
package quest

const (
	baekryoung10QuestCodename = "QNO_TQ_BAEKRYOUNG_10"
	baekryoung9QuestCodename  = "QNO_TQ_BAEKRYOUNG_9"

	// Baekryong gives the quest and hears its report; Sinmu waits
	// inside the hall (the scene of baekryoung10_layer.go).
	baekryoung10NpcCodename  = "NPC_CH_GENARAL_SP"
	baekryoung10SceneNpcCode = "NPC_CH_SINMU"
	baekryoung10RewardExp    = 16000 // the popup's advertised EXP (see banner)
)

// In Search of the White Snake dialogue and notice symbols
// (SN_TALK_QNO_TQ_BAEKRYEONG_10_*; the epoch spells the symbol family
// BAEKRYEONG where the quest codename spells BAEKRYOUNG).
const (
	baekryoung10SymOffer       = "SN_TALK_QNO_TQ_BAEKRYEONG_10_01" // "Do you really want to meet the white snake?"
	baekryoung10SymAccept      = "SN_TALK_QNO_TQ_BAEKRYEONG_10_02" // "speak to me again when you are ready"
	baekryoung10SymDeny        = "SN_TALK_QNO_TQ_BAEKRYEONG_10_04" // "There is no shame in fearing the white snake"
	baekryoung10SymNotAchieved = baekryoung10SymAccept             // the doing-state answer; the travel row takes its place
	baekryoung10SymComplete    = "SN_TALK_QNO_TQ_BAEKRYEONG_10_13" // the report's last line, Baekryong's bitter laugh

	// The report's alternating pages (_09.._12), before _13 closes it.
	baekryoung10SymReport1 = "SN_TALK_QNO_TQ_BAEKRYEONG_10_09" // "Ohh.. you came back safely."
	baekryoung10SymReport2 = "SN_TALK_QNO_TQ_BAEKRYEONG_10_10" // "Far from meeting the white snake, I was beaten..."
	baekryoung10SymReport3 = "SN_TALK_QNO_TQ_BAEKRYEONG_10_11" // "What did you say! Sinmu?!"
	baekryoung10SymReport4 = "SN_TALK_QNO_TQ_BAEKRYEONG_10_12" // "He clearly gave his name as Sinmu."
)

var baekryoungSpecs = []QuestSpec{
	{
		// CQNO_TQ_BAEKRYOUNG_10 (its initializer): prerequisite
		// QNO_TQ_BAEKRYOUNG_9, start and end NPC_CH_GENARAL_SP, the
		// mission a meeting with NPC_CH_SINMU inside the instance
		// world it names by codename (INS_QNO_TQ_BAEKRYEONG_10,
		// definition 19). The class carries no kill or collect
		// mission: its update runs a 39 s scene and then writes the
		// progress achieved, so the port's objective is the talk -
		// gated on the scene by the programme's latch
		// (baekryoung10_layer.go), exactly where the native progress
		// word gates the completion talk (state 4). "Available
		// Once": one completion. The completion talk is the native
		// five-line report (_09.._13, NPC and traveller alternating).
		Codename: baekryoung10QuestCodename, RequiredQuests: []string{baekryoung9QuestCodename},
		KindByte: 1, Objective: ObjectiveTalk,
		MaxCompletions:   1,
		StartNpcCodename: baekryoung10NpcCodename, EndNpcCodename: baekryoung10NpcCodename,
		OfferPromptSymbol: baekryoung10SymOffer, AcceptResponseSymbol: baekryoung10SymAccept,
		DenyResponseSymbol: baekryoung10SymDeny, NotAchievedSymbol: baekryoung10SymNotAchieved,
		CompletePromptSymbol: baekryoung10SymComplete,
		TalkPages: []OfferPage{
			{PromptSymbol: baekryoung10SymReport1, ReplySymbol: baekryoung10SymReport2},
			{PromptSymbol: baekryoung10SymReport3, ReplySymbol: baekryoung10SymReport4},
		},
		RewardExp: baekryoung10RewardExp,
	},
}
