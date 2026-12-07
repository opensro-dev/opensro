/*
===========================================================================

generalorder.go - the General's Order chain (QNO_TQ_GENERALORDER_1..4)

Grand General Sonhyeon's (NPC_CH_GENARAL) Qin-Shi tomb chain of the
later epoch: the v1.150 client ships the chain's text, its quest items
and its instance worlds (definitions 18..28), but no quest rows, so the
catalog could not resolve a single step until the build staged the
later client's rows (scripts/content/tomb_quest_tables.py, #5734).
This file authors the chain's head and its instance finale:

	1 - Sonhyeon's Call for Help: carry word to the Indian monk Kushan
	    (NPC_CH_INDIA), receive his incense and bring it back.
	4 - Removing the Danger: the instance programme of
	    generalorder4_layer.go (the secret gate, the four guardians).

Steps 2 (Collecting Tentacles) and 3 (Subjugating the Sarin Tribe)
are plain field quests of the tomb's fourth floor, repeatable five
times each; neither has a compiled class, so their specs follow
their popup texts, and step 4's prerequisite names the specced
step 3 now (definitions.go). The Sarin mapping is the shipped name
table's: Sarin Ho is MOB_TQ_SNAKEMAN_CLON2, Sarin Yeom is
MOB_TQ_SNAKEMAN_CLON, Sarin Cheon is MOB_TQ_SNAKEMAN, and all three
nest on the floor (region 32772 of the staged tomb nests).

Reward scalars follow the v1.150 advertised reward strings (the
popup's own numbers, the precedence generate_compiled_quests.py
codifies); reward items follow the later reward table. Step 1 pays
the advertised 16,000 EXP. Step 4 pays the advertised 2,200,000 EXP
and 80,000 skill EXP plus five weapon-enhancement recipes
(ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_B, a row the v1.150 item
table already carries).

===========================================================================
*/
package quest

const (
	generalOrder1QuestCodename  = "QNO_TQ_GENERALORDER_1"
	generalOrder2QuestCodename  = "QNO_TQ_GENERALORDER_2"
	generalOrder3QuestCodename  = "QNO_TQ_GENERALORDER_3"
	generalOrder4QuestCodename  = "QNO_TQ_GENERALORDER_4"
	generalOrderNpcCodename     = "NPC_CH_GENARAL"
	generalOrder1EndNpcCodename = "NPC_CH_INDIA"

	// The incense Kushan hands over (the shipped item row
	// ITEM_QNO_TQ_GENERALORDER_1_01): step 1's collect objective and
	// the completion's price at Sonhyeon.
	generalOrder1ItemCodename = "ITEM_QNO_TQ_GENERALORDER_1_01"

	// The Sharp Tentacles step 2 collects (the shipped item row
	// ITEM_QNO_TQ_GENERALORDER_2_01), and the Sarin tribe of the
	// fourth floor (the shipped name table's mapping; see banner).
	generalOrder2ItemCodename = "ITEM_QNO_TQ_GENERALORDER_2_01"
	generalOrderMonsterHo     = "MOB_TQ_SNAKEMAN_CLON2" // Sarin Ho
	generalOrderMonsterYeom   = "MOB_TQ_SNAKEMAN_CLON"  // Sarin Yeom
	generalOrderMonsterCheon  = "MOB_TQ_SNAKEMAN"       // Sarin Cheon
	generalOrder2CollectCount = 100                     // the objective's own count
	generalOrder3HoCount      = 100
	generalOrder3YeomCount    = 200
	generalOrder3CheonCount   = 300
	generalOrderFieldMaxRuns  = 5 // "Available 5 Times" (both popups)
	generalOrder2RewardExp    = 2200000
	generalOrder3RewardExp    = 2530000

	// Step 4's reward item row: five weapon-enhancement recipes (the
	// later reward table's row for this quest; the item ships in the
	// v1.150 item table).
	generalOrder4RewardItemCodename = "ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_B"
	generalOrder4RewardItemCount    = 5
)

// The General's Order dialogue and notice symbols
// (SN_TALK_QNO_TQ_GENERALORDER_1_* and _4_*).
const (
	generalOrder1SymOffer       = "SN_TALK_QNO_TQ_GENERALORDER_1_01"
	generalOrder1SymAccept      = "SN_TALK_QNO_TQ_GENERALORDER_1_02"
	generalOrder1SymDeny        = "SN_TALK_QNO_TQ_GENERALORDER_1_03"
	generalOrder1SymNotAchieved = "SN_TALK_QNO_TQ_GENERALORDER_1_04"
	generalOrder1SymBagFull     = "SN_TALK_QNO_TQ_GENERALORDER_1_07" // Kushan: no room for the incense
	generalOrder1SymComplete    = "SN_TALK_QNO_TQ_GENERALORDER_1_08"
	generalOrder1SymAchievedNow = "SN_TALK_QNO_TQ_GENERALORDER_1_09"
	generalOrder1SymDelivery    = "SN_TALK_QNO_TQ_GENERALORDER_1_05" // Kushan's greeting, the delivery row's prompt

	// Steps 2 and 3 share the script-quest dialogue shape; _02 is
	// the repeat offer ("I ask again" / "once more?").
	generalOrder2SymOffer       = "SN_TALK_QNO_TQ_GENERALORDER_2_01"
	generalOrder2SymRepeatOffer = "SN_TALK_QNO_TQ_GENERALORDER_2_02"
	generalOrder2SymAccept      = "SN_TALK_QNO_TQ_GENERALORDER_2_03"
	generalOrder2SymDeny        = "SN_TALK_QNO_TQ_GENERALORDER_2_04"
	generalOrder2SymNotAchieved = "SN_TALK_QNO_TQ_GENERALORDER_2_05"
	generalOrder2SymComplete    = "SN_TALK_QNO_TQ_GENERALORDER_2_06"
	generalOrder2SymAchievedNow = "SN_TALK_QNO_TQ_GENERALORDER_2_07"

	generalOrder3SymOffer       = "SN_TALK_QNO_TQ_GENERALORDER_3_01"
	generalOrder3SymRepeatOffer = "SN_TALK_QNO_TQ_GENERALORDER_3_02"
	generalOrder3SymAccept      = "SN_TALK_QNO_TQ_GENERALORDER_3_03"
	generalOrder3SymDeny        = "SN_TALK_QNO_TQ_GENERALORDER_3_04"
	generalOrder3SymNotAchieved = "SN_TALK_QNO_TQ_GENERALORDER_3_05"
	generalOrder3SymComplete    = "SN_TALK_QNO_TQ_GENERALORDER_3_06"
	generalOrder3SymAchievedNow = "SN_TALK_QNO_TQ_GENERALORDER_3_07"

	generalOrder4SymOffer       = "SN_TALK_QNO_TQ_GENERALORDER_4_01"
	generalOrder4SymAccept      = "SN_TALK_QNO_TQ_GENERALORDER_4_02"
	generalOrder4SymDeny        = "SN_TALK_QNO_TQ_GENERALORDER_4_03"
	generalOrder4SymNotAchieved = "SN_TALK_QNO_TQ_GENERALORDER_4_04"
	generalOrder4SymBagFull     = "SN_TALK_QNO_TQ_GENERALORDER_4_05"
	generalOrder4SymComplete    = "SN_TALK_QNO_TQ_GENERALORDER_4_18" // "You came back safely. Well done."
	generalOrder4SymAchievedNow = "SN_TALK_QNO_TQ_GENERALORDER_4_19"
)

var generalOrderSpecs = []QuestSpec{
	{
		// CQNO_TQ_GENERALORDER_1 (its initializer): no prerequisite,
		// start NPC_CH_GENARAL, the mission a talk at NPC_CH_INDIA
		// whose exchange item is the incense, taken back to Sonhyeon.
		// The port's delivery contract is that shape exactly: Kushan
		// hands the incense over (his greeting _05 is the delivery
		// row, the obtained line _10 the collect recompute's), and
		// the completion at Sonhyeon takes it and pays the
		// advertised EXP (_08).
		Codename: generalOrder1QuestCodename,
		KindByte: 2, Objective: ObjectiveCollect, CollectItemCodename: generalOrder1ItemCodename, CollectCount: 1,
		MaxCompletions:   1,
		StartNpcCodename: generalOrderNpcCodename, EndNpcCodename: generalOrderNpcCodename,
		DeliveryNpcCodename: generalOrder1EndNpcCodename, DeliveryPromptSymbol: generalOrder1SymDelivery,
		OfferPromptSymbol: generalOrder1SymOffer, AcceptResponseSymbol: generalOrder1SymAccept,
		DenyResponseSymbol: generalOrder1SymDeny, NotAchievedSymbol: generalOrder1SymNotAchieved,
		CompletePromptSymbol: generalOrder1SymComplete, InventoryFullSymbol: generalOrder1SymBagFull,
		AchievedNowSymbol: generalOrder1SymAchievedNow,
		RewardExp:         16000,
	},
	{
		// Collecting Tentacles (script quest; its popup): 100 Sharp
		// Tentacles from Sarin Ho and Sarin Yeom of the fourth
		// floor, five runs. The epoch's script drop chance does not
		// survive, so the port drops them whole, as its collect
		// quests do; the completion at Sonhyeon takes the stack.
		Codename: generalOrder2QuestCodename, RequiredQuests: []string{generalOrder1QuestCodename},
		KindByte: 2, Objective: ObjectiveCollect, CollectItemCodename: generalOrder2ItemCodename,
		CollectCount: generalOrder2CollectCount,
		MonsterDrop: &MonsterDropRule{ItemCodename: generalOrder2ItemCodename,
			MonsterCodenames: []string{generalOrderMonsterHo, generalOrderMonsterYeom}, ChancePercent: 100},
		MaxCompletions:   generalOrderFieldMaxRuns,
		StartNpcCodename: generalOrderNpcCodename, EndNpcCodename: generalOrderNpcCodename,
		OfferPromptSymbol: generalOrder2SymOffer, RepeatOfferPromptSymbol: generalOrder2SymRepeatOffer,
		AcceptResponseSymbol: generalOrder2SymAccept, DenyResponseSymbol: generalOrder2SymDeny,
		NotAchievedSymbol: generalOrder2SymNotAchieved, CompletePromptSymbol: generalOrder2SymComplete,
		AchievedNowSymbol: generalOrder2SymAchievedNow,
		RewardExp:         generalOrder2RewardExp,
	},
	{
		// Subjugating the Sarin Tribe (script quest; its popup and
		// contents): three parallel hunts of the fourth floor -
		// 100 Sarin Ho, 200 Sarin Yeom, 300 Sarin Cheon - in any
		// order, five runs. Sonhyeon hears the report.
		Codename: generalOrder3QuestCodename, RequiredQuests: []string{generalOrder2QuestCodename},
		KindByte: 1, Objective: ObjectiveParallel,
		Objectives: []MissionSpec{
			{ContentsSymbol: "SN_CON_QNO_TQ_GENERALORDER_3_01", Objective: ObjectiveKill,
				KillMonsterCodenames: []string{generalOrderMonsterHo}, KillCount: generalOrder3HoCount},
			{ContentsSymbol: "SN_CON_QNO_TQ_GENERALORDER_3_02", Objective: ObjectiveKill,
				KillMonsterCodenames: []string{generalOrderMonsterYeom}, KillCount: generalOrder3YeomCount},
			{ContentsSymbol: "SN_CON_QNO_TQ_GENERALORDER_3_03", Objective: ObjectiveKill,
				KillMonsterCodenames: []string{generalOrderMonsterCheon}, KillCount: generalOrder3CheonCount},
		},
		MaxCompletions:   generalOrderFieldMaxRuns,
		StartNpcCodename: generalOrderNpcCodename, EndNpcCodename: generalOrderNpcCodename,
		OfferPromptSymbol: generalOrder3SymOffer, RepeatOfferPromptSymbol: generalOrder3SymRepeatOffer,
		AcceptResponseSymbol: generalOrder3SymAccept, DenyResponseSymbol: generalOrder3SymDeny,
		NotAchievedSymbol: generalOrder3SymNotAchieved, CompletePromptSymbol: generalOrder3SymComplete,
		AchievedNowSymbol: generalOrder3SymAchievedNow,
		RewardExp:         generalOrder3RewardExp,
	},
	{
		// CQNO_TQ_GENERALORDER_4 (its initializer): prerequisite
		// QNO_TQ_GENERALORDER_3, start and end NPC_CH_GENARAL, one
		// kill mission MOB_QT_TQ_EASTGUARDIAN x1 inside the instance
		// world it names by codename (INS_QNO_TQ_GENERALORDER_4,
		// definition 18). The four-guardian sequence itself is the
		// programme of generalorder4_layer.go; the mission counts
		// only the last guardian, exactly as the class writes it,
		// and the published rules make it a party quest throughout
		// (shared experience and items, rule 1) whose objective
		// completes for every near holder, the dead included
		// (rule 4): DivideType 1.
		Codename: generalOrder4QuestCodename, RequiredQuests: []string{"QNO_TQ_GENERALORDER_3"},
		KindByte: 1, Objective: ObjectiveKill,
		KillMonsterCodenames: []string{generalOrder4EastGuardian}, KillCount: 1,
		DivideType:       1,
		MaxCompletions:   1,
		StartNpcCodename: generalOrderNpcCodename, EndNpcCodename: generalOrderNpcCodename,
		OfferPromptSymbol: generalOrder4SymOffer, AcceptResponseSymbol: generalOrder4SymAccept,
		DenyResponseSymbol: generalOrder4SymDeny, NotAchievedSymbol: generalOrder4SymNotAchieved,
		CompletePromptSymbol: generalOrder4SymComplete, InventoryFullSymbol: generalOrder4SymBagFull,
		AchievedNowSymbol: generalOrder4SymAchievedNow,
		RewardExp:         2200000, RewardSkillExp: 80000,
		RewardItems: []RewardItemLead{{ItemCodename: generalOrder4RewardItemCodename, Count: generalOrder4RewardItemCount}},
	},
}
