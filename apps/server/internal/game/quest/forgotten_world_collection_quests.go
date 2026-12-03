/*
===========================================================================

forgotten_world_collection_quests.go - the Collection Book theme-reward quests

Native v1.188 (#4933): research/findings/forgotten-world-collection-quests-v1188.md.
The v1.188 server runs these four quests as Lua chunks in Quest.sct, never as
compiled classes, and the v1.150 client never shipped them. Each is one-time,
given and taken back by one town NPC, and is done when one Collection Book
theme holds all eight of its talismans: the objective is the talisman mission
(LuaSetTalismanMissionData, mission type 13), which the Collection Book quest
lane then ticks on registration instead of at the NPC.

	QNO_FW_RB1_001  THEME_GOD_TOGUI_RED_BLOOD      NPC_KT_DESIGNER         35  _08_C_RARE
	QNO_FW_BA1_001  THEME_GOD_FLAME_BURNING_ABYSS NPC_KT_MINISTER         71  _09_C_RARE
	QNO_FW_GS1_001  THEME_GOD_WRECK_GREEN_DEEP_SEE NPC_KT_GUILD            91  _10_B_RARE
	QNO_FW_RS1_001  THEME_GOD_WRECK_BLAME_SEE      NPC_SD_M_AREA_SENMUTE  101  _11_SET_A_RARE

They ride SRO_CAP110_TEMPLE through the build, not a switch of their own: the
rows come from scripts/content/temple_quest_tables.py, so a build without the switch
imports no row (catalogSpecs admits an authored spec only when its questdata
row stands) and the server admits no quest. A quest whose giver or rewards the
build does not carry is left out whole: RS1 needs SRO_ALEXANDRIA, and GS1 and
RS1 need SRO_CAP110_ITEMS.

The reward is the standard choose-one window: SelectionCnt 1 over fourteen
weapons (five Chinese, nine European) of the quest's degree, IsCheckCountry 1
so the other race's weapons are not offered, and no gold or exp. Nothing is
consumed at the turn-in: the book keeps its registrations (claim 4.4).

===========================================================================
*/
package quest

import (
	"opensro.online/server/internal/game/collectionbook"
	"opensro.online/server/internal/game/enterworld"
)

// The fourteen weapons a theme-reward quest offers, in _RefQuestRewardItems
// order: the five Chinese and nine European kinds.
var collectionThemeWeapons = []string{
	"ITEM_CH_BLADE", "ITEM_CH_BOW", "ITEM_CH_SPEAR", "ITEM_CH_SWORD", "ITEM_CH_TBLADE",
	"ITEM_EU_AXE", "ITEM_EU_CROSSBOW", "ITEM_EU_DAGGER", "ITEM_EU_DARKSTAFF", "ITEM_EU_HARP",
	"ITEM_EU_STAFF", "ITEM_EU_SWORD", "ITEM_EU_TSTAFF", "ITEM_EU_TSWORD",
}

// The degree suffix of each quest's reward family: RB1 degree 8 C rare, BA1
// degree 9 C rare, GS1 degree 10 B rare, RS1 degree 11 set A rare.
const (
	collectionThemeDegree8  = "_08_C_RARE"
	collectionThemeDegree9  = "_09_C_RARE"
	collectionThemeDegree10 = "_10_B_RARE"
	collectionThemeDegree11 = "_11_SET_A_RARE"
)

/*
================
collectionThemeChoices

One quest's fourteen reward choices: one weapon each, the degree's family.
A choice is a single item, as the native reward-selection pick list is.
================
*/
func collectionThemeChoices(degree string) []RewardChoice {
	choices := make([]RewardChoice, 0, len(collectionThemeWeapons))
	for _, weapon := range collectionThemeWeapons {
		choices = append(choices, RewardChoice{Items: []RewardItemLead{{ItemCodename: weapon + degree, Count: 1}}})
	}
	return choices
}

/*
================
collectionThemeQuest

One theme-reward quest: the giver offers it and takes it back, the talked
answer symbols are the script's seven menu rows (_01 offer, _02 accept,
_03 deny, _04 not done, _05 full bag, _06 turn-in, _07 achieved-now),
beside the NPC's own greeting line (SN_<giver>_QS), and the objective is
the theme. DivideType 5 is the script's LuaSetDivideType call; it cannot
move this objective (kills share, book registrations do not), but the
spec keeps the script's byte.
================
*/
func collectionThemeQuest(code, giver, theme, degree string, minLevel uint8) QuestSpec {
	talk := "SN_TALK_" + code + "_"
	return QuestSpec{
		Codename: code, KindByte: 1, MaxCompletions: 1, MinLevel: minLevel, DivideType: 5,
		Objective: ObjectiveCollectionTheme, CollectionThemeCodename: theme,
		StartNpcCodename: giver, EndNpcCodename: giver,
		OfferPromptSymbol: talk + "01", AcceptResponseSymbol: talk + "02", DenyResponseSymbol: talk + "03",
		NotAchievedSymbol: talk + "04", InventoryFullSymbol: talk + "05",
		CompletePromptSymbol: talk + "06", AchievedNowSymbol: talk + "07",
		RewardSelectionCount: 1, RewardChoiceCheckCountry: true,
		RewardChoices: collectionThemeChoices(degree),
	}
}

/*
================
forgottenWorldCollectionQuestSpecs

The four quests, in quest id order (717, 757, 784, 799). Their minimum
levels are the script's QSC_LEVEL argument; the imported questdata level
(60/90/100/110) only picks the NPC marker.
================
*/
func forgottenWorldCollectionQuestSpecs() []QuestSpec {
	return []QuestSpec{
		collectionThemeQuest("QNO_FW_RB1_001", "NPC_KT_DESIGNER", "THEME_GOD_TOGUI_RED_BLOOD", collectionThemeDegree8, 35),
		collectionThemeQuest("QNO_FW_BA1_001", "NPC_KT_MINISTER", "THEME_GOD_FLAME_BURNING_ABYSS", collectionThemeDegree9, 71),
		collectionThemeQuest("QNO_FW_GS1_001", "NPC_KT_GUILD", "THEME_GOD_WRECK_GREEN_DEEP_SEE", collectionThemeDegree10, 91),
		collectionThemeQuest("QNO_FW_RS1_001", "NPC_SD_M_AREA_SENMUTE", "THEME_GOD_WRECK_BLAME_SEE", collectionThemeDegree11, 101),
	}
}

/*
================
collectionTheme

The Collection Book theme a quest's objective names. The loader resolves
the codename before a character can accept the quest; a definition that
carries none answers false.
================
*/
func collectionTheme(def *Definition) (collectionbook.Theme, bool) {
	return collectionbook.ThemeByCodeName(def.CollectionThemeCodename)
}

/*
================
collectionThemeRegistered

The theme's registered count: the progress the journal shows and the count
completion compares against CompleteNum.

Port choice: the v1.150 client has no talisman mission display, so the port
shows the count the way a collect objective shows its "(n)". The native
check reads the same number: registered count == CompleteNum.
================
*/
func collectionThemeRegistered(c *enterworld.Character, def *Definition) uint32 {
	theme, ok := collectionTheme(def)
	if !ok {
		return 0
	}
	return collectionbook.RegisteredCount(c.CollectionBook, theme.ID)
}

/*
================
collectionThemeAccomplished

The native objective predicate (CMissionTalismanCollection::Check): the
theme's registered count equals its CompleteNum, after registration, never
at the NPC.
================
*/
func collectionThemeAccomplished(c *enterworld.Character, def *Definition) bool {
	theme, ok := collectionTheme(def)
	if !ok {
		return false
	}
	return collectionbook.ThemeAccomplished(c.CollectionBook, theme.ID)
}
