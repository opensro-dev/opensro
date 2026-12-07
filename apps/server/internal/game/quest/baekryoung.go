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

The chain's plain steps land here too (#5983): the deliveries and
talks 1, 2, 3, 5, 7, the tear collection 8, and the two hand-over
deliveries 9 and 11, each following its class record or, for the
script steps, its story and dialogue. Step 6's courtesan rounds
run on the framework's visit missions (#5999), and step 12's
ash-gem tear conversion burns on the kill lane
(baekryoung12_conversion.go, #6000). Step 4 escorts its captured
Sarin Yeom to Yangyun (capture_escort.go, #5998); steps 13 and 14
run their instance programmes (baekryoung13_layer.go,
baekryoung14_layer.go, #5985), steps 15 and 16 close the escort
arc with theirs (baekryoung15_layer.go, baekryoung16_layer.go,
#5986), step 17 runs its three-stage hunt
(baekryoung17_layer.go, #5987), and step 18 ends it with the blood
delivery (#6008); the prerequisites of steps not yet landed stay
external (definitions.go), so the chain registers now and unlocks
in order.

Reward scalars follow the v1.150 advertised reward strings (the
popup's own numbers, the precedence generate_compiled_quests.py
codifies); step 10's popup advertises 16,000 EXP and no item, where
the later reward table's row (4,000,100 EXP, no items) loses on the
scalar and agrees on the rest.

===========================================================================
*/
package quest

const (
	baekryoung1QuestCodename  = "QNO_TQ_BAEKRYOUNG_1"
	baekryoung2QuestCodename  = "QNO_TQ_BAEKRYOUNG_2"
	baekryoung3QuestCodename  = "QNO_TQ_BAEKRYOUNG_3"
	baekryoung4QuestCodename  = "QNO_TQ_BAEKRYOUNG_4"
	baekryoung5QuestCodename  = "QNO_TQ_BAEKRYOUNG_5"
	baekryoung6QuestCodename  = "QNO_TQ_BAEKRYOUNG_6"
	baekryoung7QuestCodename  = "QNO_TQ_BAEKRYOUNG_7"
	baekryoung8QuestCodename  = "QNO_TQ_BAEKRYOUNG_8"
	baekryoung9QuestCodename  = "QNO_TQ_BAEKRYOUNG_9"
	baekryoung10QuestCodename = "QNO_TQ_BAEKRYOUNG_10"
	baekryoung11QuestCodename = "QNO_TQ_BAEKRYOUNG_11"
	baekryoung12QuestCodename = "QNO_TQ_BAEKRYOUNG_12"
	baekryoung13QuestCodename = "QNO_TQ_BAEKRYOUNG_13"
	baekryoung14QuestCodename = "QNO_TQ_BAEKRYOUNG_14"
	baekryoung15QuestCodename = "QNO_TQ_BAEKRYOUNG_15"
	baekryoung16QuestCodename = "QNO_TQ_BAEKRYOUNG_16"
	baekryoung17QuestCodename = "QNO_TQ_BAEKRYOUNG_17"
	baekryoung18QuestCodename = "QNO_TQ_BAEKRYOUNG_18"

	// The chain's people: beggar Sochil, herbal doctor Yangyun,
	// Moonshadow of the Rich Village, Lee Baekryong of Jangan, and
	// Mamoje the Hotan jewel lapidary.
	baekryoungNpcSochil     = "NPC_CH_BEGGARBOY"
	baekryoungNpcYangyun    = "NPC_CH_POTION"
	baekryoungNpcMoonshadow = "NPC_CH_MOONSHADOW"
	baekryoung10NpcCodename = "NPC_CH_GENARAL_SP"
	baekryoungNpcMamoje     = "NPC_KT_ACCESSORY"
	// Sinmu in his own right: the Flame Master waiting inside
	// step 13's hall (NPC_CH_SINMU is his step-10 speech shape).
	baekryoungNpcFlameMaster = "NPC_CH_QT_FLAMEMASTER"

	// Sinmu (NPC_CH_SINMU) waits inside step 10's hall as speech
	// only (baekryoung10_layer.go); no spec names him as an NPC.

	// The popups advertise 16,000 EXP for the chain's plain steps
	// (step 10's reward row is the one generate_compiled_quests.py
	// documents); the collection pays its own advertised number.
	baekryoungStepRewardExp = 16000 // the popup's advertised EXP (see banner)
	baekryoung4RewardExp    = 930000
	baekryoung8RewardExp    = 440000
	baekryoung10RewardExp   = baekryoungStepRewardExp

	// Quest items the later client ships and the chain moves: the
	// tears the Serpent Beasts drop are step 9's item, collected a
	// step early and handed back by Baekryong with his letter.
	baekryoungItemGourd       = "ITEM_QNO_TQ_BAEKRYEONG_1_01"
	baekryoungItemBloodBottle = "ITEM_QNO_TQ_BAEKRYEONG_3_01"
	baekryoungItemDreamPowder = "ITEM_QNO_TQ_BAEKRYEONG_4_01"
	baekryoungItemRemedy      = "ITEM_QNO_TQ_BAEKRYEONG_5_01"
	baekryoungItemTears       = "ITEM_QNO_TQ_BAEKRYEONG_9_03"
	baekryoungItemLetter      = "ITEM_QNO_TQ_BAEKRYEONG_9_01"
	baekryoungItemReplyLetter = "ITEM_QNO_TQ_BAEKRYEONG_9_02"
	baekryoungItemRequest     = "ITEM_QNO_TQ_BAEKRYEONG_11_01"
	baekryoungItemMamojeNote  = "ITEM_QNO_TQ_BAEKRYEONG_11_02"
	baekryoungItemAshGems     = "ITEM_QNO_TQ_BAEKRYEONG_11_03"

	// Step 8's quarry: SN_MOB_TQ_SNAKEDEMON is the Flame Serpent
	// Beast, and the payload the collection counts.
	baekryoung8MonsterCodename = "MOB_TQ_SNAKEDEMON"
	baekryoung8CollectCount    = 20 // the objective's own count
	baekryoung11AshGemCount    = 100

	// Step 12 burns step 11's Ash Gems into Tears of the Sarin
	// Tribe on Sarin Cheon kills (SN_MOB_TQ_SNAKEMAN), one for one;
	// the accept line itself hands over the 100-gem stock
	// (baekryoung12_conversion.go).
	baekryoungItemSarinTears    = "ITEM_QNO_TQ_BAEKRYEONG_12_01"
	baekryoung12MonsterCodename = "MOB_TQ_SNAKEMAN"
	baekryoung12CollectCount    = 100
	baekryoung12GemStock        = 100
	baekryoung12RewardExp       = 2300000

	// The chain's last delivery: the white snake's blood in its
	// bottle (the _17_02 item; _17_01 is the empty bottle). The
	// scenario text advertises Exp 865000 / Skill Exp 10000, where
	// the later reward row (4,865,100 EXP, 10,000 SP) loses on EXP
	// and agrees on SP.
	baekryoungItemWhiteSnakeBlood = "ITEM_QNO_TQ_BAEKRYEONG_17_02"
	// Baekryong's letter to Sinmu, carried through step 13's hall.
	baekryoungItemSinmuLetter = "ITEM_QNO_TQ_BAEKRYEONG_13_01"
	// Moonshadow's thanks: the Instant Recovery Potions the
	// escort's popup advertises (5 of them).
	baekryoungItemRecoveryPotion = "ITEM_QNO_TQ_BAEKRYEONG_16_01"
	baekryoung16PotionCount      = 5 // the popup's own count
	baekryoung18RewardExp        = 865000
	baekryoung18RewardSkillExp   = 10000

	// Step 17's quarry and its bottles: the kill fills the empty
	// bottle (_17_01) the stage passages hand out, and the filled
	// bottle (_17_02, baekryoungItemWhiteSnakeBlood above) is what
	// the report - and step 18's delivery - hold. The scenario
	// text advertises Exp 2740000 and one 10th Degree Class C
	// Ring, where the later reward row's own 6,740,100 EXP loses.
	// The rings are degree-10 items the v1.150 itemdata does not
	// carry; the cap110 equipment import stages the two rows with
	// the degree-10 accessory set (#6011), and the report offers the
	// completer's own country's ring, as the later reward row's
	// country-checked one-of selection names them.
	baekryoung17MonsterCodename = "MOB_QT_TQ_WHITESNAKE"
	baekryoungItemEmptyBottle   = "ITEM_QNO_TQ_BAEKRYEONG_17_01"
	baekryoungItemChineseRing   = "ITEM_CH_RING_10_C"
	baekryoungItemEuropeanRing  = "ITEM_EU_RING_10_C"
	baekryoung17RewardExp       = 2740000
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

// The plain steps share the script-quest dialogue shape (offer,
// accept, deny, doing, bag-full, complete, received); each block
// below quotes its first line. Step 2's offer pages through the
// player's question before its offer closes. (SN_TALK_QNO_TQ_
// BAEKRYEONG_<step>_<line>.)
const (
	baekryoung1SymOffer        = "SN_TALK_QNO_TQ_BAEKRYEONG_1_01" // Sochil asks for the gourd's delivery
	baekryoung1SymAccept       = "SN_TALK_QNO_TQ_BAEKRYEONG_1_02"
	baekryoung1SymDeny         = "SN_TALK_QNO_TQ_BAEKRYEONG_1_03"
	baekryoung1SymNotAchieved  = "SN_TALK_QNO_TQ_BAEKRYEONG_1_04"
	baekryoung1SymBagFull      = "SN_TALK_QNO_TQ_BAEKRYEONG_1_05"
	baekryoung1SymComplete     = "SN_TALK_QNO_TQ_BAEKRYEONG_1_06" // Yangyun receives the gourd
	baekryoung1SymAcceptNotice = "SN_TALK_QNO_TQ_BAEKRYEONG_1_07" // "You received the gourd from Sochil"

	baekryoung2SymOfferPage   = "SN_TALK_QNO_TQ_BAEKRYEONG_2_01" // Yangyun tells who Moonshadow is
	baekryoung2SymOfferReply  = "SN_TALK_QNO_TQ_BAEKRYEONG_2_02" // "Who is the person who survived?"
	baekryoung2SymOffer       = "SN_TALK_QNO_TQ_BAEKRYEONG_2_03" // "A woman named Moonshadow. That's it."
	baekryoung2SymAccept      = "SN_TALK_QNO_TQ_BAEKRYEONG_2_04" // "You can find Moonshadow in the Rich Village"
	baekryoung2SymDeny        = "SN_TALK_QNO_TQ_BAEKRYEONG_2_05"
	baekryoung2SymNotAchieved = "SN_TALK_QNO_TQ_BAEKRYEONG_2_06"
	baekryoung2SymComplete    = "SN_TALK_QNO_TQ_BAEKRYEONG_2_07" // Moonshadow names herself
	baekryoung2SymAchievedNow = "SN_TALK_QNO_TQ_BAEKRYEONG_2_08"

	baekryoung3SymOffer        = "SN_TALK_QNO_TQ_BAEKRYEONG_3_01" // Moonshadow gives the bottle of blood
	baekryoung3SymAccept       = "SN_TALK_QNO_TQ_BAEKRYEONG_3_02"
	baekryoung3SymDeny         = "SN_TALK_QNO_TQ_BAEKRYEONG_3_03"
	baekryoung3SymNotAchieved  = "SN_TALK_QNO_TQ_BAEKRYEONG_3_04"
	baekryoung3SymBagFull      = "SN_TALK_QNO_TQ_BAEKRYEONG_3_05"
	baekryoung3SymComplete     = "SN_TALK_QNO_TQ_BAEKRYEONG_3_06" // Yangyun takes the blood
	baekryoung3SymAcceptNotice = "SN_TALK_QNO_TQ_BAEKRYEONG_3_07"

	baekryoung4SymOffer           = "SN_TALK_QNO_TQ_BAEKRYEONG_4_01" // Yangyun names the thousand-year snake
	baekryoung4SymAccept          = "SN_TALK_QNO_TQ_BAEKRYEONG_4_02" // "take this Dream Powder"
	baekryoung4SymDeny            = "SN_TALK_QNO_TQ_BAEKRYEONG_4_03"
	baekryoung4SymNotAchieved     = "SN_TALK_QNO_TQ_BAEKRYEONG_4_04" // "You have not captured a Sarin Yeom yet"
	baekryoung4SymSupplyPrompt    = "SN_TALK_QNO_TQ_BAEKRYEONG_4_05" // "Have you used up all the Dream Powder?"
	baekryoung4SymSupplyRow       = "SN_TALK_QNO_TQ_BAEKRYEONG_4_06" // "Receive Dream Powder"
	baekryoung4SymSupplyGranted   = "SN_TALK_QNO_TQ_BAEKRYEONG_4_07" // fresh powder given
	baekryoung4SymSupplyExhausted = "SN_TALK_QNO_TQ_BAEKRYEONG_4_08" // "Come back tomorrow"
	baekryoung4SymBagFull         = "SN_TALK_QNO_TQ_BAEKRYEONG_4_09" // no room for the Dream Powder
	baekryoung4SymComplete        = "SN_TALK_QNO_TQ_BAEKRYEONG_4_10" // "Well done. I knew you could do it."
	baekryoung4SymAchievedNow     = "SN_TALK_QNO_TQ_BAEKRYEONG_4_11" // "You have captured a Sarin Yeom"
	baekryoung4SymCaptureFailed   = "SN_TALK_QNO_TQ_BAEKRYEONG_4_12" // "Failed to capture the Sarin Yeom"
	baekryoung4SymEscaped         = "SN_TALK_QNO_TQ_BAEKRYEONG_4_13" // the powder wore off; the snake escaped
	baekryoung4SymOwnerDied       = "SN_TALK_QNO_TQ_BAEKRYEONG_4_14" // the snake escaped because the player died
	baekryoung4SymSnakeDied       = "SN_TALK_QNO_TQ_BAEKRYEONG_4_15" // "The captured Sarin Yeom died"
	baekryoung4SymAlready         = "SN_TALK_QNO_TQ_BAEKRYEONG_4_17" // a Sarin Yeom is already captured
	baekryoung4SymWrongTarget     = "SN_TALK_QNO_TQ_BAEKRYEONG_4_18" // the selected monster is no Sarin Yeom
	baekryoung4SymTenMinutes      = "SN_TALK_QNO_TQ_BAEKRYEONG_4_19" // ten minutes of powder left
	baekryoung4SymFiveMinutes     = "SN_TALK_QNO_TQ_BAEKRYEONG_4_20" // five minutes of powder left

	baekryoung5SymOffer        = "SN_TALK_QNO_TQ_BAEKRYEONG_5_01" // Yangyun's temporary remedy
	baekryoung5SymAccept       = "SN_TALK_QNO_TQ_BAEKRYEONG_5_02"
	baekryoung5SymDeny         = "SN_TALK_QNO_TQ_BAEKRYEONG_5_03"
	baekryoung5SymNotAchieved  = "SN_TALK_QNO_TQ_BAEKRYEONG_5_04"
	baekryoung5SymBagFull      = "SN_TALK_QNO_TQ_BAEKRYEONG_5_05"
	baekryoung5SymThanks       = "SN_TALK_QNO_TQ_BAEKRYEONG_5_06" // Sochil receives the medicine
	baekryoung5SymWarning      = "SN_TALK_QNO_TQ_BAEKRYEONG_5_07" // the player relays the three-day warning
	baekryoung5SymComplete     = "SN_TALK_QNO_TQ_BAEKRYEONG_5_08" // Sochil's parting line
	baekryoung5SymAcceptNotice = "SN_TALK_QNO_TQ_BAEKRYEONG_5_09" // "You received the temporary antidote"

	baekryoung7SymOffer       = "SN_TALK_QNO_TQ_BAEKRYEONG_7_01" // Sochil sends the player to Baekryong
	baekryoung7SymAccept      = "SN_TALK_QNO_TQ_BAEKRYEONG_7_02"
	baekryoung7SymDeny        = "SN_TALK_QNO_TQ_BAEKRYEONG_7_03"
	baekryoung7SymNotAchieved = "SN_TALK_QNO_TQ_BAEKRYEONG_7_04"
	baekryoung7SymComplete    = "SN_TALK_QNO_TQ_BAEKRYEONG_7_05" // Baekryong introduces himself
	baekryoung7SymAchievedNow = "SN_TALK_QNO_TQ_BAEKRYEONG_7_06"

	baekryoung8SymOffer       = "SN_TALK_QNO_TQ_BAEKRYEONG_8_01" // twenty Serpent Beast's Tears
	baekryoung8SymAccept      = "SN_TALK_QNO_TQ_BAEKRYEONG_8_02"
	baekryoung8SymDeny        = "SN_TALK_QNO_TQ_BAEKRYEONG_8_03"
	baekryoung8SymNotAchieved = "SN_TALK_QNO_TQ_BAEKRYEONG_8_04"
	baekryoung8SymComplete    = "SN_TALK_QNO_TQ_BAEKRYEONG_8_05" // Baekryong takes the tears
	baekryoung8SymAchievedNow = "SN_TALK_QNO_TQ_BAEKRYEONG_8_06" // "You have finished collecting the Tears"

	baekryoung9SymOffer        = "SN_TALK_QNO_TQ_BAEKRYEONG_9_01" // the tears and a letter for Moonshadow
	baekryoung9SymAccept       = "SN_TALK_QNO_TQ_BAEKRYEONG_9_02"
	baekryoung9SymDeny         = "SN_TALK_QNO_TQ_BAEKRYEONG_9_03"
	baekryoung9SymNotAchieved  = "SN_TALK_QNO_TQ_BAEKRYEONG_9_04"
	baekryoung9SymBagFull      = "SN_TALK_QNO_TQ_BAEKRYEONG_9_05" // "Free up 2 or more slots"
	baekryoung9SymHandOver     = "SN_TALK_QNO_TQ_BAEKRYEONG_9_06" // Moonshadow takes Baekryong's letter
	baekryoung9SymExchangeFull = "SN_TALK_QNO_TQ_BAEKRYEONG_9_10"
	baekryoung9SymComplete     = "SN_TALK_QNO_TQ_BAEKRYEONG_9_11" // Baekryong reads the reply
	baekryoung9SymAcceptNotice = "SN_TALK_QNO_TQ_BAEKRYEONG_9_12" // "You received the Serpent Beast's Tears and a letter"
	baekryoung9SymAchievedNow  = "SN_TALK_QNO_TQ_BAEKRYEONG_9_13" // "You obtained Moonshadow's letter"

	baekryoung11SymOffer        = "SN_TALK_QNO_TQ_BAEKRYEONG_11_01" // a letter asking Mamoje for help
	baekryoung11SymAccept       = "SN_TALK_QNO_TQ_BAEKRYEONG_11_02"
	baekryoung11SymDeny         = "SN_TALK_QNO_TQ_BAEKRYEONG_11_03"
	baekryoung11SymNotAchieved  = "SN_TALK_QNO_TQ_BAEKRYEONG_11_04"
	baekryoung11SymBagFull      = "SN_TALK_QNO_TQ_BAEKRYEONG_11_05"
	baekryoung11SymHandOver     = "SN_TALK_QNO_TQ_BAEKRYEONG_11_06" // Mamoje reads the letter
	baekryoung11SymExchangeFull = "SN_TALK_QNO_TQ_BAEKRYEONG_11_08"
	baekryoung11SymComplete     = "SN_TALK_QNO_TQ_BAEKRYEONG_11_09" // Baekryong reads Mamoje's answer
	baekryoung11SymAcceptNotice = "SN_TALK_QNO_TQ_BAEKRYEONG_11_10" // "You received a letter from Lee Baekryong"
	baekryoung11SymAchievedNow  = "SN_TALK_QNO_TQ_BAEKRYEONG_11_11" // "You received the Ash Gems and Mamoje's letter"

	baekryoung6SymOffer       = "SN_TALK_QNO_TQ_BAEKRYEONG_6_01" // Sochil asks after the white snake
	baekryoung6SymAccept      = "SN_TALK_QNO_TQ_BAEKRYEONG_6_02"
	baekryoung6SymDeny        = "SN_TALK_QNO_TQ_BAEKRYEONG_6_03"
	baekryoung6SymNotAchieved = "SN_TALK_QNO_TQ_BAEKRYEONG_6_04"
	baekryoung6SymComplete    = "SN_TALK_QNO_TQ_BAEKRYEONG_6_21" // "Welcome. You worked hard gathering information."
	baekryoung6SymAchievedNow = "SN_TALK_QNO_TQ_BAEKRYEONG_6_22" // "You have finished gathering information"

	// Each courtesan's visit pair: her answer while the visit stands
	// (the dialogue mission's prompt) and her line once it is heard
	// (its repeat). Five of the six repeats are the one dismissal.
	baekryoung6SymSoOkPrompt     = "SN_TALK_QNO_TQ_BAEKRYEONG_6_05"
	baekryoung6SymNokjuPrompt    = "SN_TALK_QNO_TQ_BAEKRYEONG_6_09"
	baekryoung6SymNokjuRepeat    = "SN_TALK_QNO_TQ_BAEKRYEONG_6_11" // "Ask the other courtesans about the white snake."
	baekryoung6SymAhjinPrompt    = "SN_TALK_QNO_TQ_BAEKRYEONG_6_13"
	baekryoung6SymHyangokPrompt  = "SN_TALK_QNO_TQ_BAEKRYEONG_6_15"
	baekryoung6SymJuryeongPrompt = "SN_TALK_QNO_TQ_BAEKRYEONG_6_17"
	baekryoung6SymYumiPrompt     = "SN_TALK_QNO_TQ_BAEKRYEONG_6_19"
	baekryoung6SymAskAgain       = "SN_TALK_QNO_TQ_BAEKRYEONG_6_07" // "Ask the other courtesans about the white snake."

	baekryoung12SymOffer       = "SN_TALK_QNO_TQ_BAEKRYEONG_12_01" // "we can make the Tears of the Sarin Tribe"
	baekryoung12SymAccept      = "SN_TALK_QNO_TQ_BAEKRYEONG_12_02" // "Here, take 100 Ash Gems"
	baekryoung12SymDeny        = "SN_TALK_QNO_TQ_BAEKRYEONG_12_03"
	baekryoung12SymNotAchieved = "SN_TALK_QNO_TQ_BAEKRYEONG_12_04"
	baekryoung12SymBagFull     = "SN_TALK_QNO_TQ_BAEKRYEONG_12_05" // no room for the Ash Gems
	baekryoung12SymComplete    = "SN_TALK_QNO_TQ_BAEKRYEONG_12_06" // "You really have worked hard"
	baekryoung12SymAchievedNow = "SN_TALK_QNO_TQ_BAEKRYEONG_12_07" // "You have finished collecting 100 Tears"

	baekryoung18SymOffer        = "SN_TALK_QNO_TQ_BAEKRYEONG_18_01" // "a precious life can be saved"
	baekryoung18SymAccept       = "SN_TALK_QNO_TQ_BAEKRYEONG_18_02" // "Here, take the white snake's blood"
	baekryoung18SymDeny         = "SN_TALK_QNO_TQ_BAEKRYEONG_18_03"
	baekryoung18SymNotAchieved  = "SN_TALK_QNO_TQ_BAEKRYEONG_18_04" // "You haven't given the blood to Sochil"
	baekryoung18SymBagFull      = "SN_TALK_QNO_TQ_BAEKRYEONG_18_05" // no room for the blood bottle
	baekryoung18SymComplete     = "SN_TALK_QNO_TQ_BAEKRYEONG_18_06" // "Now my friend can live, right?"
	baekryoung18SymAcceptNotice = "SN_TALK_QNO_TQ_BAEKRYEONG_18_07" // "You received the white snake's blood"

	// Step 13's letter run and step 14's escort (the class slots;
	// step 14 is never offered - its scene accepts it as step 13
	// pays, so it carries no offer family).
	baekryoung13SymOffer        = "SN_TALK_QNO_TQ_BAEKRYEONG_13_01" // Baekryong entrusts his letter
	baekryoung13SymAccept       = "SN_TALK_QNO_TQ_BAEKRYEONG_13_02" // "Take this letter to Sinmu"
	baekryoung13SymDeny         = "SN_TALK_QNO_TQ_BAEKRYEONG_13_04"
	baekryoung13SymBagFull      = "SN_TALK_QNO_TQ_BAEKRYEONG_13_12" // no room for the letter
	baekryoung13SymComplete     = "SN_TALK_QNO_TQ_BAEKRYEONG_13_08" // "Th..this is?! How could she be here..."
	baekryoung13SymCompleteWord = "SN_TALK_QNO_TQ_BAEKRYEONG_13_09" // "You gave Lee Baekryong's letter to Sinmu"
	baekryoung14SymGone         = "SN_TALK_QNO_TQ_BAEKRYEONG_14_09" // "They won't follow us this far. Well done."
	baekryoung14SymAsk          = "SN_TALK_QNO_TQ_BAEKRYEONG_14_14" // Sinmu's request, first part
	baekryoung14SymAskMore      = "SN_TALK_QNO_TQ_BAEKRYEONG_14_15" // Sinmu's request, second part
	baekryoung14SymReturn       = "SN_TALK_QNO_TQ_BAEKRYEONG_14_10" // "Now I will send you back to where you were."
	baekryoung14SymTenMinutes   = "SN_TALK_QNO_TQ_BAEKRYEONG_14_16" // "The quest will be terminated in 10 minutes."
	baekryoung14SymFiveMinutes  = "SN_TALK_QNO_TQ_BAEKRYEONG_14_17" // five minutes left
	baekryoung14SymEscort       = "SN_TALK_QNO_TQ_BAEKRYEONG_14_18" // "Go with Sinmu to the entrance leading to the fourth underground floor."
	baekryoung14SymFailed       = "SN_TALK_QNO_TQ_BAEKRYEONG_14_19" // "The quest failed. Talk to Lee Baekryong and start again"
	baekryoung14SymNotAchieved  = "SN_TALK_QNO_TQ_BAEKRYEONG_14_20" // "I don't know what you are talking about."

	// The Truth steps (15 and 16): Baekryong's apology and gift,
	// Moonshadow's plea and her escort to Sinmu.
	baekryoung15SymOffer        = "SN_TALK_QNO_TQ_BAEKRYEONG_15_01" // "You're safe?! What a relief!"
	baekryoung15SymAccept       = "SN_TALK_QNO_TQ_BAEKRYEONG_15_02" // "talk to me again to receive the gift"
	baekryoung15SymDeny         = "SN_TALK_QNO_TQ_BAEKRYEONG_15_16" // the refused gift
	baekryoung15SymComplete     = "SN_TALK_QNO_TQ_BAEKRYEONG_15_09" // "Sinmu?! How could that name..."
	baekryoung15SymCompleteNote = "SN_TALK_QNO_TQ_BAEKRYEONG_15_15" // "The Truth quest is complete."
	baekryoung16SymGuide        = "SN_TALK_QNO_TQ_BAEKRYEONG_16_09" // "Now that we're here, guide me to Sinmu."
	baekryoung16SymComplete     = "SN_TALK_QNO_TQ_BAEKRYEONG_16_19" // "The truth is revealed. Thank you."
	baekryoung16SymBagFull      = "SN_TALK_QNO_TQ_BAEKRYEONG_16_20" // no room for the potions
	baekryoung16SymTenMinutes   = "SN_TALK_QNO_TQ_BAEKRYEONG_16_38" // "The quest will be terminated in 10 minutes."
	baekryoung16SymFiveMinutes  = "SN_TALK_QNO_TQ_BAEKRYEONG_16_39" // five minutes left
	baekryoung16SymEscort       = "SN_TALK_QNO_TQ_BAEKRYEONG_16_40" // "Go to the Hall of Blazing Fire with Moonshadow."
	baekryoung16SymNotAchieved  = "SN_TALK_QNO_TQ_BAEKRYEONG_16_41" // "I don't know what you are talking about."
	baekryoung16SymFailed       = "SN_TALK_QNO_TQ_BAEKRYEONG_16_42" // "The quest failed. Talk to Lee Baekryong and start again"

	baekryoung17SymOffer       = "SN_TALK_QNO_TQ_BAEKRYEONG_17_01" // "all that remains is to get the white snake's blood"
	baekryoung17SymAccept      = "SN_TALK_QNO_TQ_BAEKRYEONG_17_02" // "Use the secret passage to meet Sinmu"
	baekryoung17SymDeny        = "SN_TALK_QNO_TQ_BAEKRYEONG_17_03"
	baekryoung17SymNotAchieved = "SN_TALK_QNO_TQ_BAEKRYEONG_17_04" // "You have not gotten the white snake's blood yet"
	baekryoung17SymBagFull     = "SN_TALK_QNO_TQ_BAEKRYEONG_17_05" // no room (the ring's refusal)
	baekryoung17SymComplete    = "SN_TALK_QNO_TQ_BAEKRYEONG_17_06" // "You came back safely. Well done."
	baekryoung17SymAchievedNow = "SN_TALK_QNO_TQ_BAEKRYEONG_17_16" // "You obtained the white snake's blood"
)

var baekryoungSpecs = []QuestSpec{
	{
		// Deliver Sochil's gourd to Herbal Doctor Yangyun: the
		// chain's script opening (no class; its story and dialogue
		// name both ends). "Available Once".
		Codename: baekryoung1QuestCodename,
		KindByte: 1, Objective: ObjectiveDelivery, MaxCompletions: 1,
		StartNpcCodename: baekryoungNpcSochil, EndNpcCodename: baekryoungNpcYangyun,
		DeliveryItems:     []RewardItemLead{{ItemCodename: baekryoungItemGourd, Count: 1}},
		OfferPromptSymbol: baekryoung1SymOffer, AcceptResponseSymbol: baekryoung1SymAccept,
		DenyResponseSymbol: baekryoung1SymDeny, NotAchievedSymbol: baekryoung1SymNotAchieved,
		InventoryFullSymbol: baekryoung1SymBagFull, CompletePromptSymbol: baekryoung1SymComplete,
		AcceptNoticeSymbol: baekryoung1SymAcceptNotice,
		RewardExp:          baekryoungStepRewardExp,
	},
	{
		// CQNO_TQ_BAEKRYOUNG_2 (its initializer): Yangyun sends the
		// player to Moonshadow; the class's offer pages through the
		// player's question (_01/_02) before the offer closes (_03),
		// so the accept answers with where she lives (_04).
		Codename: baekryoung2QuestCodename, RequiredQuests: []string{baekryoung1QuestCodename},
		KindByte: 1, Objective: ObjectiveTalk, MaxCompletions: 1,
		StartNpcCodename: baekryoungNpcYangyun, EndNpcCodename: baekryoungNpcMoonshadow,
		OfferPages:        []OfferPage{{PromptSymbol: baekryoung2SymOfferPage, ReplySymbol: baekryoung2SymOfferReply}},
		OfferPromptSymbol: baekryoung2SymOffer, AcceptResponseSymbol: baekryoung2SymAccept,
		DenyResponseSymbol: baekryoung2SymDeny, NotAchievedSymbol: baekryoung2SymNotAchieved,
		CompletePromptSymbol: baekryoung2SymComplete, AchievedNowSymbol: baekryoung2SymAchievedNow,
		RewardExp: baekryoungStepRewardExp,
	},
	{
		// Deliver the bottle of blood to Yangyun: Moonshadow's
		// script answer to step 2, the gourd run in reverse.
		Codename: baekryoung3QuestCodename, RequiredQuests: []string{baekryoung2QuestCodename},
		KindByte: 1, Objective: ObjectiveDelivery, MaxCompletions: 1,
		StartNpcCodename: baekryoungNpcMoonshadow, EndNpcCodename: baekryoungNpcYangyun,
		DeliveryItems:     []RewardItemLead{{ItemCodename: baekryoungItemBloodBottle, Count: 1}},
		OfferPromptSymbol: baekryoung3SymOffer, AcceptResponseSymbol: baekryoung3SymAccept,
		DenyResponseSymbol: baekryoung3SymDeny, NotAchievedSymbol: baekryoung3SymNotAchieved,
		InventoryFullSymbol: baekryoung3SymBagFull, CompletePromptSymbol: baekryoung3SymComplete,
		AcceptNoticeSymbol: baekryoung3SymAcceptNotice,
		RewardExp:          baekryoungStepRewardExp,
	},
	{
		// CQNO_TQ_BAEKRYOUNG_4 (its initializer): Yangyun's capture.
		// Five Dream Powder at acceptance and again a day (the capture
		// supply in capture_supply.go); the powder spent on a Sarin
		// Yeom deep in the tomb raises it as a follower for sixty
		// minutes (capture_escort.go), and Yangyun pays while it
		// stands. Available once; its popup advertises 930,000 EXP
		// where the later reward table's 4,930,100 loses.
		Codename: baekryoung4QuestCodename, RequiredQuests: []string{baekryoung3QuestCodename},
		KindByte: 1, Objective: ObjectiveTalk, MaxCompletions: 1,
		StartNpcCodename: baekryoungNpcYangyun, EndNpcCodename: baekryoungNpcYangyun,
		OfferPromptSymbol: baekryoung4SymOffer, AcceptResponseSymbol: baekryoung4SymAccept,
		DenyResponseSymbol: baekryoung4SymDeny, NotAchievedSymbol: baekryoung4SymNotAchieved,
		InventoryFullSymbol: baekryoung4SymBagFull, CompletePromptSymbol: baekryoung4SymComplete,
		AchievedNowSymbol: baekryoung4SymAchievedNow,
		RewardExp:         baekryoung4RewardExp,
	},
	{
		// CQNO_TQ_BAEKRYOUNG_5 (its initializer): the temporary
		// remedy, Yangyun to Sochil; the receipt pages through the
		// warning (_06/_07) before Sochil closes it (_08).
		Codename: baekryoung5QuestCodename, RequiredQuests: []string{baekryoung4QuestCodename},
		KindByte: 1, Objective: ObjectiveDelivery, MaxCompletions: 1,
		StartNpcCodename: baekryoungNpcYangyun, EndNpcCodename: baekryoungNpcSochil,
		DeliveryItems:     []RewardItemLead{{ItemCodename: baekryoungItemRemedy, Count: 1}},
		OfferPromptSymbol: baekryoung5SymOffer, AcceptResponseSymbol: baekryoung5SymAccept,
		DenyResponseSymbol: baekryoung5SymDeny, NotAchievedSymbol: baekryoung5SymNotAchieved,
		InventoryFullSymbol:  baekryoung5SymBagFull,
		TalkPages:            []OfferPage{{PromptSymbol: baekryoung5SymThanks, ReplySymbol: baekryoung5SymWarning}},
		CompletePromptSymbol: baekryoung5SymComplete, AcceptNoticeSymbol: baekryoung5SymAcceptNotice,
		RewardExp: baekryoungStepRewardExp,
	},
	{
		// CQNO_TQ_BAEKRYOUNG_6 (its initializer): Sochil sends the
		// player round Jangan's six courtesans. Six dialogue
		// missions (the native visit kind), one per courtesan, each
		// with its own contents line, her answer as the talk's
		// prompt and her dismissal as its repeat; the talks latch
		// in any order and Sochil hears the report. Its NPC table
		// names Sochil and all six sisters.
		Codename: baekryoung6QuestCodename, RequiredQuests: []string{baekryoung5QuestCodename},
		KindByte: 1, Objective: ObjectiveParallel, MaxCompletions: 1,
		Objectives: []MissionSpec{
			{ContentsSymbol: "SN_CON_QNO_TQ_BAEKRYOUNG_6_01", Objective: ObjectiveTalk,
				HandOverNpcCodename: "NPC_CH_KISAENG1", HandOverSymbol: baekryoung6SymSoOkPrompt,
				RepeatSymbol: baekryoung6SymAskAgain},
			{ContentsSymbol: "SN_CON_QNO_TQ_BAEKRYOUNG_6_02", Objective: ObjectiveTalk,
				HandOverNpcCodename: "NPC_CH_KISAENG2", HandOverSymbol: baekryoung6SymNokjuPrompt,
				RepeatSymbol: baekryoung6SymNokjuRepeat},
			{ContentsSymbol: "SN_CON_QNO_TQ_BAEKRYOUNG_6_03", Objective: ObjectiveTalk,
				HandOverNpcCodename: "NPC_CH_KISAENG3", HandOverSymbol: baekryoung6SymAhjinPrompt,
				RepeatSymbol: baekryoung6SymAskAgain},
			{ContentsSymbol: "SN_CON_QNO_TQ_BAEKRYOUNG_6_04", Objective: ObjectiveTalk,
				HandOverNpcCodename: "NPC_CH_KISAENG4", HandOverSymbol: baekryoung6SymHyangokPrompt,
				RepeatSymbol: baekryoung6SymAskAgain},
			{ContentsSymbol: "SN_CON_QNO_TQ_BAEKRYOUNG_6_05", Objective: ObjectiveTalk,
				HandOverNpcCodename: "NPC_CH_KISAENG5", HandOverSymbol: baekryoung6SymJuryeongPrompt,
				RepeatSymbol: baekryoung6SymAskAgain},
			{ContentsSymbol: "SN_CON_QNO_TQ_BAEKRYOUNG_6_06", Objective: ObjectiveTalk,
				HandOverNpcCodename: "NPC_CH_KISAENG6", HandOverSymbol: baekryoung6SymYumiPrompt,
				RepeatSymbol: baekryoung6SymAskAgain},
		},
		StartNpcCodename: baekryoungNpcSochil, EndNpcCodename: baekryoungNpcSochil,
		OfferPromptSymbol: baekryoung6SymOffer, AcceptResponseSymbol: baekryoung6SymAccept,
		DenyResponseSymbol: baekryoung6SymDeny, NotAchievedSymbol: baekryoung6SymNotAchieved,
		CompletePromptSymbol: baekryoung6SymComplete, AchievedNowSymbol: baekryoung6SymAchievedNow,
		RewardExp: baekryoungStepRewardExp,
	},
	{
		// Talk to Lee Baekryong: Sochil's script pointer once the
		// courtesan rounds (step 6) are done.
		Codename: baekryoung7QuestCodename, RequiredQuests: []string{baekryoung6QuestCodename},
		KindByte: 1, Objective: ObjectiveTalk, MaxCompletions: 1,
		StartNpcCodename: baekryoungNpcSochil, EndNpcCodename: baekryoung10NpcCodename,
		OfferPromptSymbol: baekryoung7SymOffer, AcceptResponseSymbol: baekryoung7SymAccept,
		DenyResponseSymbol: baekryoung7SymDeny, NotAchievedSymbol: baekryoung7SymNotAchieved,
		CompletePromptSymbol: baekryoung7SymComplete, AchievedNowSymbol: baekryoung7SymAchievedNow,
		RewardExp: baekryoungStepRewardExp,
	},
	{
		// Collect 20 Serpent Beast's Tears: Baekryong's script
		// price for the white snake's story. The tears are step 9's
		// item, dropped whole by the Flame Serpent Beast (the
		// name table's SN_MOB_TQ_SNAKEDEMON) that nests round the
		// tomb; the epoch's script drop chance does not survive, so
		// the port drops them whole, as its collect quests do.
		Codename: baekryoung8QuestCodename, RequiredQuests: []string{baekryoung7QuestCodename},
		KindByte: 2, Objective: ObjectiveCollect, MaxCompletions: 1,
		CollectItemCodename: baekryoungItemTears, CollectCount: baekryoung8CollectCount,
		MonsterDrop: &MonsterDropRule{ItemCodename: baekryoungItemTears,
			MonsterCodenames: []string{baekryoung8MonsterCodename}, ChancePercent: 100},
		StartNpcCodename: baekryoung10NpcCodename, EndNpcCodename: baekryoung10NpcCodename,
		OfferPromptSymbol: baekryoung8SymOffer, AcceptResponseSymbol: baekryoung8SymAccept,
		DenyResponseSymbol: baekryoung8SymDeny, NotAchievedSymbol: baekryoung8SymNotAchieved,
		CompletePromptSymbol: baekryoung8SymComplete, AchievedNowSymbol: baekryoung8SymAchievedNow,
		RewardExp: baekryoung8RewardExp,
	},
	{
		// CQNO_TQ_BAEKRYOUNG_9 (its initializer): Baekryong hands
		// over the tears and his letter (the mission's two delivery
		// items, one each); Moonshadow answers with her own letter,
		// and Baekryong hears the report. The class's second-leg
		// doing line (her "you haven't given the letter yet") has no
		// spec home - the one doing slot carries the first leg - a
		// presentation gap the hand-over shares with step 11.
		Codename: baekryoung9QuestCodename, RequiredQuests: []string{baekryoung8QuestCodename},
		KindByte: 1, Objective: ObjectiveDelivery, MaxCompletions: 1,
		StartNpcCodename: baekryoung10NpcCodename, EndNpcCodename: baekryoung10NpcCodename,
		DeliveryItems: []RewardItemLead{
			{ItemCodename: baekryoungItemTears, Count: 1},
			{ItemCodename: baekryoungItemLetter, Count: 1},
		},
		HandOverNpcCodename: baekryoungNpcMoonshadow, HandOverSymbol: baekryoung9SymHandOver,
		ExchangeItems:      []RewardItemLead{{ItemCodename: baekryoungItemReplyLetter, Count: 1}},
		ExchangeFullSymbol: baekryoung9SymExchangeFull,
		OfferPromptSymbol:  baekryoung9SymOffer, AcceptResponseSymbol: baekryoung9SymAccept,
		DenyResponseSymbol: baekryoung9SymDeny, NotAchievedSymbol: baekryoung9SymNotAchieved,
		InventoryFullSymbol: baekryoung9SymBagFull, CompletePromptSymbol: baekryoung9SymComplete,
		AcceptNoticeSymbol: baekryoung9SymAcceptNotice, AchievedNowSymbol: baekryoung9SymAchievedNow,
		RewardExp: baekryoungStepRewardExp,
	},
	{
		// CQNO_TQ_BAEKRYOUNG_11 (its initializer): Baekryong's
		// letter goes to Mamoje in Hotan; she answers with her
		// letter and 100 Ash Gems (the class's two exchange items),
		// the stock step 12 burns. The report closes at Baekryong.
		Codename: baekryoung11QuestCodename, RequiredQuests: []string{baekryoung10QuestCodename},
		KindByte: 1, Objective: ObjectiveDelivery, MaxCompletions: 1,
		StartNpcCodename: baekryoung10NpcCodename, EndNpcCodename: baekryoung10NpcCodename,
		DeliveryItems:       []RewardItemLead{{ItemCodename: baekryoungItemRequest, Count: 1}},
		HandOverNpcCodename: baekryoungNpcMamoje, HandOverSymbol: baekryoung11SymHandOver,
		ExchangeItems: []RewardItemLead{
			{ItemCodename: baekryoungItemMamojeNote, Count: 1},
			{ItemCodename: baekryoungItemAshGems, Count: baekryoung11AshGemCount},
		},
		ExchangeFullSymbol: baekryoung11SymExchangeFull,
		OfferPromptSymbol:  baekryoung11SymOffer, AcceptResponseSymbol: baekryoung11SymAccept,
		DenyResponseSymbol: baekryoung11SymDeny, NotAchievedSymbol: baekryoung11SymNotAchieved,
		InventoryFullSymbol: baekryoung11SymBagFull, CompletePromptSymbol: baekryoung11SymComplete,
		AcceptNoticeSymbol: baekryoung11SymAcceptNotice, AchievedNowSymbol: baekryoung11SymAchievedNow,
		RewardExp: baekryoungStepRewardExp,
	},
	{
		// CQNO_TQ_BAEKRYOUNG_12 (its initializer and item check):
		// three missions share the one contents line - a kill of
		// Sarin Cheon (MOB_TQ_SNAKEMAN) x100, the conversion the
		// item check runs on each kill (one held Ash Gem burns
		// into one Tear of the Sarin Tribe, while tears stand
		// under 100 and gems remain), and the collection the
		// contents counts. The port's objective is the collection;
		// the conversion burns on the kill lane
		// (baekryoung12_conversion.go), and the accept line's own
		// 100-gem stock replaces what step 11's completion swept.
		Codename: baekryoung12QuestCodename, RequiredQuests: []string{baekryoung11QuestCodename},
		KindByte: 2, Objective: ObjectiveCollect, MaxCompletions: 1,
		CollectItemCodename: baekryoungItemSarinTears, CollectCount: baekryoung12CollectCount,
		StartNpcCodename: baekryoung10NpcCodename, EndNpcCodename: baekryoung10NpcCodename,
		OfferPromptSymbol: baekryoung12SymOffer, AcceptResponseSymbol: baekryoung12SymAccept,
		DenyResponseSymbol: baekryoung12SymDeny, NotAchievedSymbol: baekryoung12SymNotAchieved,
		InventoryFullSymbol: baekryoung12SymBagFull, CompletePromptSymbol: baekryoung12SymComplete,
		AchievedNowSymbol: baekryoung12SymAchievedNow,
		RewardExp:         baekryoung12RewardExp,
	},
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
	{
		// The chain's close (no class; its scenario and dialogue
		// name both ends): Moonshadow hands over the bottle of
		// white snake's blood - its accept line is the grant - and
		// Sochil's poisoned friend waits on the delivery. Steps
		// 13..17 land with their instance slices, so the step's
		// prerequisite stays external until #5987.
		Codename: baekryoung18QuestCodename, RequiredQuests: []string{baekryoung17QuestCodename},
		KindByte: 1, Objective: ObjectiveDelivery, MaxCompletions: 1,
		StartNpcCodename: baekryoungNpcMoonshadow, EndNpcCodename: baekryoungNpcSochil,
		DeliveryItems:     []RewardItemLead{{ItemCodename: baekryoungItemWhiteSnakeBlood, Count: 1}},
		OfferPromptSymbol: baekryoung18SymOffer, AcceptResponseSymbol: baekryoung18SymAccept,
		DenyResponseSymbol: baekryoung18SymDeny, NotAchievedSymbol: baekryoung18SymNotAchieved,
		InventoryFullSymbol: baekryoung18SymBagFull, CompletePromptSymbol: baekryoung18SymComplete,
		AcceptNoticeSymbol: baekryoung18SymAcceptNotice,
		RewardExp:          baekryoung18RewardExp, RewardSkillExp: baekryoung18RewardSkillExp,
	},
	{
		// CQNO_TQ_BAEKRYOUNG_17 (its initializer): Moonshadow's
		// secret passage runs the three-stage hunt - Sinmu, the
		// Black Snake, the White Snake - in the party instances
		// it names (definitions 25..27); its one mission is the
		// White Snake kill. The programme (baekryoung17_layer.go)
		// runs the stages, hands out the empty bottle on each
		// passage and fills it at the kill; the report at
		// Moonshadow pays with the blood held. Its prerequisite
		// (step 16) stays external until #5986.
		Codename: baekryoung17QuestCodename, RequiredQuests: []string{baekryoung16QuestCodename},
		KindByte: 1, Objective: ObjectiveKill, MaxCompletions: 1,
		KillMonsterCodenames: []string{baekryoung17MonsterCodename}, KillCount: 1,
		StartNpcCodename: baekryoungNpcMoonshadow, EndNpcCodename: baekryoungNpcMoonshadow,
		OfferPromptSymbol: baekryoung17SymOffer, AcceptResponseSymbol: baekryoung17SymAccept,
		DenyResponseSymbol: baekryoung17SymDeny, NotAchievedSymbol: baekryoung17SymNotAchieved,
		InventoryFullSymbol: baekryoung17SymBagFull, CompletePromptSymbol: baekryoung17SymComplete,
		AchievedNowSymbol:    baekryoung17SymAchievedNow,
		RewardExp:            baekryoung17RewardExp,
		RewardSelectionCount: 1, RewardChoiceCheckCountry: true,
		RewardChoices: []RewardChoice{
			{Items: []RewardItemLead{{ItemCodename: baekryoungItemChineseRing, Count: 1}}},
			{Items: []RewardItemLead{{ItemCodename: baekryoungItemEuropeanRing, Count: 1}}},
		},
	},
	{
		// CQNO_TQ_BAEKRYOUNG_13 (its initializer): Baekryong's
		// letter goes to Sinmu in the Hall of Blazing Fire
		// (INS_QNO_TQ_BAEKRYEONG_13, definition 20). The mission
		// is the one delivery; acceptance hands over the letter,
		// the Flame Master's own talk pays, and his word rides
		// the pay. The popup advertises no reward and one
		// running, so the step pays nothing (the later reward
		// row's 4,000,100 EXP loses). Its instance programme -
		// the gate at Baekryong and step 14's start as the pay
		// lands - is baekryoung13_layer.go.
		Codename: baekryoung13QuestCodename, RequiredQuests: []string{baekryoung12QuestCodename},
		KindByte: 1, Objective: ObjectiveDelivery, MaxCompletions: 1,
		StartNpcCodename: baekryoung10NpcCodename, EndNpcCodename: baekryoungNpcFlameMaster,
		DeliveryItems:     []RewardItemLead{{ItemCodename: baekryoungItemSinmuLetter, Count: 1}},
		OfferPromptSymbol: baekryoung13SymOffer, AcceptResponseSymbol: baekryoung13SymAccept,
		DenyResponseSymbol: baekryoung13SymDeny, InventoryFullSymbol: baekryoung13SymBagFull,
		CompletePromptSymbol: baekryoung13SymComplete, CompleteNoticeSymbol: baekryoung13SymCompleteWord,
	},
	{
		// CQNO_TQ_BAEKRYOUNG_14 (its initializer): the escort of
		// Sinmu to the fourth floor's entrance. The class is
		// never offered: step 13's scene accepts it as the letter
		// pays (baekryoung13_layer.go), and its own programme
		// (baekryoung14_layer.go) raises Sinmu, walks the
		// thirty-minute clock and pays in the caves - the popup
		// again advertises no reward (the later row's 4,000,100
		// EXP loses). The native failure line fills both the
		// complete slot and the restart notice: losing the escort
		// fails the step and reopens step 13, which the give-up
		// forgets list and the programme's own failure path
		// share. Baekryong's doing line is his confused answer;
		// the completion row never opens at his talk (the scene
		// pays), so the talk gate stays shut for this codename.
		// No start NPC: never offered, no offer row opens either.
		Codename: baekryoung14QuestCodename, RequiredQuests: []string{baekryoung13QuestCodename},
		KindByte: 1, Objective: ObjectiveTalk, MaxCompletions: 1,
		EndNpcCodename:    baekryoung10NpcCodename,
		NotAchievedSymbol: baekryoung14SymNotAchieved, CompletePromptSymbol: baekryoung14SymFailed,
		GiveUpForgetsQuests: []string{baekryoung13QuestCodename},
	},
	{
		// CQNO_TQ_BAEKRYOUNG_15 (its initializer): The Truth 1.
		// Baekryong's apology gift waits inside the Hall of
		// Blazing Fire (INS_QNO_TQ_BAEKRYEONG_15, definition 22),
		// where the confrontation scene plays; the update holds
		// its 202 s and then pays and accepts step 16 in the
		// world, with Baekryong's own talk as the claim. The
		// popup advertises no reward and one running (the later
		// row's EXP loses). Its programme is
		// baekryoung15_layer.go; the completion talk waits for
		// the scene's latch, as step 10's report does.
		Codename: baekryoung15QuestCodename, RequiredQuests: []string{baekryoung14QuestCodename},
		KindByte: 1, Objective: ObjectiveTalk, MaxCompletions: 1,
		StartNpcCodename: baekryoung10NpcCodename, EndNpcCodename: baekryoung10NpcCodename,
		OfferPromptSymbol: baekryoung15SymOffer, AcceptResponseSymbol: baekryoung15SymAccept,
		DenyResponseSymbol: baekryoung15SymDeny, CompletePromptSymbol: baekryoung15SymComplete,
		CompleteNoticeSymbol: baekryoung15SymCompleteNote,
	},
	{
		// CQNO_TQ_BAEKRYOUNG_16 (its initializer): The Truth 2,
		// Moonshadow's escort to Sinmu. The class is never
		// offered: step 15's scene accepts it as the truth pays
		// (baekryoung15_layer.go), and its own programme
		// (baekryoung16_layer.go) raises Moonshadow, walks the
		// thirty-minute clock past the Sarin Cheon ambushes,
		// and latches the arrival at the hall; her thanks in
		// Jangan then pays the popup's five Instant Recovery
		// Potions (the bag-full line refuses a full claim). The
		// failure line names the restart, and the give-up
		// forgets step 15 with it, as the native fail handler
		// resets both quests. No start NPC: never offered.
		Codename: baekryoung16QuestCodename, RequiredQuests: []string{baekryoung15QuestCodename},
		KindByte: 1, Objective: ObjectiveTalk, MaxCompletions: 1,
		EndNpcCodename:    baekryoungNpcMoonshadow,
		NotAchievedSymbol: baekryoung16SymNotAchieved, CompletePromptSymbol: baekryoung16SymComplete,
		RewardFullSymbol:    baekryoung16SymBagFull,
		RewardItems:         []RewardItemLead{{ItemCodename: baekryoungItemRecoveryPotion, Count: baekryoung16PotionCount}},
		GiveUpForgetsQuests: []string{baekryoung15QuestCodename},
	},
}
