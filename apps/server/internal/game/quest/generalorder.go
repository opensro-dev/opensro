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

Steps 2 (Collecting Tentacles) and 3 (Subjugating the Sarin Tribe) are
plain field quests; their specs land with the chain's field slice, and
step 4's prerequisite names step 3 as an external prerequisite until
then (definitions.go), so the finale registers now and unlocks when
the chain does.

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
	generalOrder4QuestCodename  = "QNO_TQ_GENERALORDER_4"
	generalOrderNpcCodename     = "NPC_CH_GENARAL"
	generalOrder1EndNpcCodename = "NPC_CH_INDIA"

	// The incense Kushan hands over (the shipped item row
	// ITEM_QNO_TQ_GENERALORDER_1_01): step 1's collect objective and
	// the completion's price at Sonhyeon.
	generalOrder1ItemCodename = "ITEM_QNO_TQ_GENERALORDER_1_01"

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
