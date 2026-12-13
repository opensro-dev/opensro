/*
===========================================================================

party_strip.go - the worlds that create no party monsters

In the v1.188 server, a world whose config group names
GAME_WORLD_NORMALIZE_TYPE_A is built as a data-driven world (the world
factory's last branch). Its
PARTYMONSTER_SPAWN member starts 0 (ctor 0x608370), and its loader writes
it only for the value ON (LoadParams, 0x608630). Its spawn entry (vf06,
0x609900) turns a party monster's kind byte, high nibble 1, into kind 0
before the ordinary creation. The nest still rolls the party grade and
still disarms on it (AI::CNest::Spawn tests the kind byte it rolled), so
an armed nest in such a world spends its arm on an ordinary monster.

The source world table (_RefGame_World with _RefGame_World_Config) gives
the worlds below: every NORMALIZE_TYPE_A world but the three Jupiter
worlds that set PARTYMONSTER_SPAWN ON (90, 93 and 94). The fortresses and
the default world are other world classes and keep party monsters.

This leaf owns only that table and the kind-byte rule. The catalogue
marks each nest from its source world; the nest spawn applies the rule.

===========================================================================
*/

package monster

const (
	// partyKindMask is the kind byte's high nibble; partyKind is its
	// party-monster value (0x609900 compares the masked byte with 0x10).
	partyKindMask = 0xf0
	partyKind     = 0x10
	// monsterKindMask is the low nibble, the monster grade the strip keeps.
	monsterKindMask = 0x0f
)

/*
================
partyStripWorld

One source world that creates no party monsters: its _RefGame_World id and
the code its nests join in this catalogue.
================
*/
type partyStripWorld struct {
	ID       int
	CodeName string
}

// partyStripWorlds is the NORMALIZE_TYPE_A worlds without PARTYMONSTER_SPAWN
// ON: the Pharaoh temples and tombs (51-60), the siege dungeon (61), the
// Forgotten World bands (63-84), the Jupiter temples without the switch
// (86-89), the prison (91) and the GM event world (92).
var partyStripWorlds = []partyStripWorld{
	{51, "INS_TEMPLE_SELK"}, {52, "INS_TEMPLE_NEIT"}, {53, "INS_TEMPLE_ANUB"},
	{54, "INS_TEMPLE_ISIS"}, {55, "INS_TEMPLE_HARO"}, {56, "INS_TEMPLE_SETH"},
	{57, "INS_PHARAOH_NOVICE"}, {58, "INS_PHARAOH_EXPERT"}, {59, "INS_PHARAOH_MASTER"},
	{60, "INS_TEMPLE_DEFAULT"}, {61, "INS_SIEGE_DUNGEON"},
	{63, "INS_GOD_TOGUI_35_50_LEVEL_1"}, {64, "INS_GOD_TOGUI_35_50_LEVEL_2"},
	{65, "INS_GOD_TOGUI_51_60_LEVEL_1"}, {66, "INS_GOD_TOGUI_51_60_LEVEL_2"},
	{67, "INS_GOD_TOGUI_61_70_LEVEL_1"}, {68, "INS_GOD_TOGUI_61_70_LEVEL_2"},
	{69, "INS_GOD_FLAME_71_80_LEVEL_1"}, {70, "INS_GOD_FLAME_71_80_LEVEL_2"},
	{71, "INS_GOD_FLAME_71_80_LEVEL_3"}, {72, "INS_GOD_FLAME_71_80_LEVEL_4"},
	{73, "INS_GOD_FLAME_81_90_LEVEL_1"}, {74, "INS_GOD_FLAME_81_90_LEVEL_2"},
	{75, "INS_GOD_FLAME_81_90_LEVEL_3"}, {76, "INS_GOD_FLAME_81_90_LEVEL_4"},
	{77, "INS_GOD_WRECK_IN_91_100_LEVEL_1"}, {78, "INS_GOD_WRECK_IN_91_100_LEVEL_2"},
	{79, "INS_GOD_WRECK_OUT_91_100_LEVEL_3"}, {80, "INS_GOD_WRECK_OUT_91_100_LEVEL_4"},
	{81, "INS_GOD_WRECK_IN_100_110_LEVEL_1"}, {82, "INS_GOD_WRECK_IN_100_110_LEVEL_2"},
	{83, "INS_GOD_WRECK_OUT_100_110_LEVEL_3"}, {84, "INS_GOD_WRECK_OUT_100_110_LEVEL_4"},
	{86, "GROUP_JUPITER_A"}, {87, "GROUP_JUPITER_B"},
	{88, "GROUP_JUPITER_A2"}, {89, "GROUP_JUPITER_B2"},
	{91, "INS_PRISON"}, {92, "INS_GM_EVENT"},
}

/*
================
SourceWorldStripsParty

Reports whether the source world id creates no party monsters.
================
*/
func SourceWorldStripsParty(worldID int) bool {
	for _, world := range partyStripWorlds {
		if world.ID == worldID {
			return true
		}
	}
	return false
}

/*
================
WorldCodeStripsParty

Reports whether the world a nest joins by code creates no party monsters
(the v1.188 hive table names its worlds by code, not by id).
================
*/
func WorldCodeStripsParty(code string) bool {
	for _, world := range partyStripWorlds {
		if world.CodeName == code {
			return true
		}
	}
	return false
}

/*
================
StripPartyGrade

The data-driven world's spawn entry (0x609900): a kind byte whose high
nibble is the party value loses it; any other high nibble is kept, and the
low nibble (champion, giant) always is.
================
*/
func StripPartyGrade(grade uint8) uint8 {
	if grade&partyKindMask != partyKind {
		return grade
	}
	return grade & monsterKindMask
}
