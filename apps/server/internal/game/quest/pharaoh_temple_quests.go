/*
===========================================================================

pharaoh_temple_quests.go - the Egypt temple repeatable quests (#5994)

Port-only, not native to v1.150. The later client and the pinned shard
backup carry 30 repeatable temple quests (QNO_SD_GU_*) offered by the
three guild agents inside the Temple region, plus the three one-time
field-to-temple intro talks. Each temple completion pays experience,
skill points, gold and the area points (_RefQuestReward.AP / APType)
that feed the Anubis and Haroeris temple standings
(pharaohtemple/reputation.go). The port authors all 33: the Anubis kill,
collect and player-kill lines, every Haroeris line and the field intro
talks.

The three Anubis "Bloody Fatal Combat" quests (008, 014, 020) kill 20
enemy-job players at level 105 or higher in the Temple (008 and 014 ask
for Thieves at the Trader/Hunter agent, 020 asks for Traders or Hunters
at the Thief agent); they ride ObjectivePlayerKill
(player_kill_objective.go). The field-to-temple intro talks (001-003)
carry no AP, start at the three field union presidents and end at the
Temple agent of their line.

The quest rows and strings come from the v1.188 client through
pharaoh_temple_quest_tables.py; the specs below are admitted only while
that layer staged their questdata rows. The three job lines are the
native condition: a trader takes the Trader line, a hunter the Hunter
line, a thief the Thief line. KindByte 1 completes at the giver NPC, as
the Arabia table and the later client's own talk lines do.

===========================================================================
*/
package quest

import (
	"strconv"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/world/pharaohtemple"
)

const (
	// The three guild agents standing in the Temple region.
	pharaohTempleTraderHunterAgent = "NPC_SD_GUILD_AGENT2"
	pharaohTempleThiefAgent        = "NPC_SD_GUILD_AGENT"
	pharaohTempleUnionAgent        = "NPC_SD_GUILD_AGENT3"
	// The v1.188 questdata level of every temple repeatable.
	pharaohTempleMinLevel uint8 = 105
	// The Anubis and Haroeris kill and collect counts, from the later
	// client's SN_CON lines and quest.txt targets.
	pharaohTempleSingleKillCount uint32 = 100
	// The three Anubis player-kill lines ask for twenty enemy-job
	// players at level 105 or higher.
	pharaohTemplePlayerKillCount uint32 = 20
	// The three field union presidents that start the intro talks.
	pharaohTempleTraderPresident = "NPC_SD_M_AREA_MERCHANT"
	pharaohTempleHunterPresident = "NPC_SD_M_AREA_HUNTER"
	pharaohTempleThiefPresident  = "NPC_SD_T_AREA_THIEF"
)

// pharaohTempleGatherMonsters are the Temple kinds the three collect
// lines draw their proof items from, in the later client's quest.txt
// order. The list names 21 kinds, but MOB_SD_PETBE and MOB_SD_SOPEDU
// have no staged character row and no nest in the temple worlds, so
// the drop rule names the 19 the population actually places.
var pharaohTempleGatherMonsters = []string{
	"MOB_SD_PRIEST_GUARD", "MOB_SD_PRIEST_POWER", "MOB_SD_PRIEST_HEALING",
	"MOB_SD_PRIEST_GALE", "MOB_SD_PRIEST_FLAME", "MOB_SD_PRIEST_FEAR",
	"MOB_SD_IMOUTHES", "MOB_SD_PRIEST_REVENGE", "MOB_SD_PRIEST_CHASTISEMENT",
	"MOB_SD_SPECTOR_GREED", "MOB_SD_SPECTOR_DEMOLITION", "MOB_SD_BLOODKHEPRI",
	"MOB_SD_DEVIL_SANDMAN", "MOB_SD_SEPTU", "MOB_SD_SELKION",
	"MOB_SD_KEISAS_BERSERK", "MOB_SD_HARSAPHETH", "MOB_SD_HARSMESS",
	"MOB_SD_SANDSCOUT",
}

// pharaohTempleReward is one reward row's scalars: experience, gold,
// whole skill points, and the temple area points and association.
type pharaohTempleReward struct {
	exp, gold, skillPoints int64
	ap                     int32
	apType                 string
}

/*
================
pharaohTempleBase

The shared contract of every temple repeatable: offered and completed
at one guild agent, repeatable without a limit, at level 105 and in the
line's job suit, with the six later-client talk lines.
================
*/
func pharaohTempleBase(code, npc string, job uint8, reward pharaohTempleReward) QuestSpec {
	talk := "SN_TALK_" + code + "_"
	return QuestSpec{
		Codename: code, KindByte: 1, Repeatable: true, MinLevel: pharaohTempleMinLevel,
		JobCondition:     &JobCondition{Job: job, Required: true},
		StartNpcCodename: npc, EndNpcCodename: npc,
		OfferPromptSymbol:    talk + "01",
		AcceptResponseSymbol: talk + "02",
		DenyResponseSymbol:   talk + "03",
		NotAchievedSymbol:    talk + "04",
		CompletePromptSymbol: talk + "05",
		AchievedNowSymbol:    talk + "06",
		RewardExp:            reward.exp, RewardGold: reward.gold, RewardSkillPoints: reward.skillPoints,
		RewardAP: reward.ap, RewardAPType: reward.apType,
	}
}

/*
================
pharaohTempleKill

One kill line: one target kind is a scalar kill objective, two target
kinds are parallel missions in the contents rows' order.
================
*/
func pharaohTempleKill(code, npc string, job uint8, reward pharaohTempleReward, targets ...string) QuestSpec {
	spec := pharaohTempleBase(code, npc, job, reward)
	if len(targets) == 1 {
		spec.Objective = ObjectiveKill
		spec.KillMonsterCodenames = []string{targets[0]}
		spec.KillCount = pharaohTempleSingleKillCount
		return spec
	}
	spec.Objective = ObjectiveParallel
	for index, target := range targets {
		spec.Objectives = append(spec.Objectives, MissionSpec{
			ContentsSymbol: "SN_CON_" + code + "_" + strconv.Itoa(index+1), Objective: ObjectiveKill,
			KillMonsterCodenames: []string{target}, KillCount: pharaohTempleSingleKillCount,
		})
	}
	return spec
}

/*
================
pharaohTempleCollect

One collect line: the proof item drops from every listed temple kind.
The later client's target list is the quest.txt list shared by all
three collect lines; the drop chance has no native row, so it is 100
percent as Arabia's proof-goods inference records.
================
*/
func pharaohTempleCollect(code, npc string, job uint8, reward pharaohTempleReward, item string, count uint32) QuestSpec {
	spec := pharaohTempleBase(code, npc, job, reward)
	spec.Objective = ObjectiveCollect
	spec.CollectItemCodename = item
	spec.CollectCount = count
	spec.MonsterDrop = &MonsterDropRule{ItemCodename: item,
		MonsterCodenames: pharaohTempleGatherMonsters, ChancePercent: 100}
	return spec
}

/*
================
pharaohTempleIntro

One field-to-temple intro talk: offered once at the line's field union
president, completed at the Temple agent of the line, with five talk
lines (no achieved-now banner).
================
*/
func pharaohTempleIntro(code, start, end string, job uint8, reward pharaohTempleReward) QuestSpec {
	talk := "SN_TALK_" + code + "_"
	return QuestSpec{
		Codename: code, KindByte: 1, MaxCompletions: 1, MinLevel: pharaohTempleMinLevel,
		JobCondition:     &JobCondition{Job: job, Required: true},
		Objective:        ObjectiveTalk,
		StartNpcCodename: start, EndNpcCodename: end,
		OfferPromptSymbol:    talk + "01",
		AcceptResponseSymbol: talk + "02",
		DenyResponseSymbol:   talk + "03",
		NotAchievedSymbol:    talk + "04",
		CompletePromptSymbol: talk + "05",
		RewardExp:            reward.exp, RewardGold: reward.gold, RewardSkillPoints: reward.skillPoints,
	}
}

/*
================
pharaohTemplePlayerKill

One Anubis "Bloody Fatal Combat" line: twenty victim players in the
victimJobs suits at level 105 or higher inside the Pharaoh Temple.
================
*/
func pharaohTemplePlayerKill(code, npc string, job uint8, reward pharaohTempleReward, victimJobs ...uint8) QuestSpec {
	spec := pharaohTempleBase(code, npc, job, reward)
	spec.Objective = ObjectivePlayerKill
	spec.KillCount = pharaohTemplePlayerKillCount
	spec.PlayerKill = &PlayerKillRule{Jobs: victimJobs, MinLevel: pharaohTempleMinLevel, Regions: pharaohTempleRegions()}
	return spec
}

/*
================
pharaohTempleRegions

The seven Pharaoh Temple dungeon regions the player-kill lines count
(pharaohtemple.IsRegion is the owner of that set).
================
*/
func pharaohTempleRegions() []uint16 {
	dungeons := pharaohtemple.Dungeons()
	regions := make([]uint16, 0, len(dungeons))
	for _, dungeon := range dungeons {
		regions = append(regions, dungeon.Region)
	}
	return regions
}

/*
================
pharaohTempleQuestSpecs

The 33 quests, in codename order: the three field intro talks (001-003),
Anubis's three job lines of five (004-020) and Haroeris's three job lines
of five (022-038).
================
*/
var pharaohTempleQuestSpecs = []QuestSpec{
	pharaohTempleIntro("QNO_SD_GU_001", pharaohTempleTraderPresident, pharaohTempleTraderHunterAgent, domain.JobTrader,
		pharaohTempleReward{5412921, 2340, 1100, 0, ""}),
	pharaohTempleIntro("QNO_SD_GU_002", pharaohTempleHunterPresident, pharaohTempleTraderHunterAgent, domain.JobHunter,
		pharaohTempleReward{5412921, 2340, 1100, 0, ""}),
	pharaohTempleIntro("QNO_SD_GU_003", pharaohTempleThiefPresident, pharaohTempleThiefAgent, domain.JobThief,
		pharaohTempleReward{5412921, 2340, 1100, 0, ""}),
	pharaohTempleKill("QNO_SD_GU_004", pharaohTempleTraderHunterAgent, domain.JobTrader,
		pharaohTempleReward{1082584, 4900, 700, 100, pharaohtemple.AssociationAnubis}, "MOB_SD_KEISAS_BERSERK"),
	pharaohTempleKill("QNO_SD_GU_005", pharaohTempleTraderHunterAgent, domain.JobTrader,
		pharaohTempleReward{1082584, 4900, 700, 100, pharaohtemple.AssociationAnubis}, "MOB_SD_PRIEST_FEAR"),
	pharaohTempleCollect("QNO_SD_GU_006", pharaohTempleTraderHunterAgent, domain.JobTrader,
		pharaohTempleReward{1082584, 4900, 700, 100, pharaohtemple.AssociationAnubis}, "ITEM_QNO_SD_GU_006_1", 50),
	pharaohTempleCollect("QNO_SD_GU_007", pharaohTempleTraderHunterAgent, domain.JobTrader,
		pharaohTempleReward{1082584, 4900, 700, 200, pharaohtemple.AssociationAnubis}, "ITEM_QNO_SD_GU_007_1", 100),
	pharaohTemplePlayerKill("QNO_SD_GU_008", pharaohTempleTraderHunterAgent, domain.JobTrader,
		pharaohTempleReward{1082584, 4900, 700, 500, pharaohtemple.AssociationAnubis}, domain.JobThief),
	pharaohTempleKill("QNO_SD_GU_010", pharaohTempleTraderHunterAgent, domain.JobHunter,
		pharaohTempleReward{1082584, 4900, 700, 100, pharaohtemple.AssociationAnubis}, "MOB_SD_KEISAS_BERSERK"),
	pharaohTempleKill("QNO_SD_GU_011", pharaohTempleTraderHunterAgent, domain.JobHunter,
		pharaohTempleReward{1082584, 4900, 700, 100, pharaohtemple.AssociationAnubis}, "MOB_SD_PRIEST_FEAR"),
	pharaohTempleCollect("QNO_SD_GU_012", pharaohTempleTraderHunterAgent, domain.JobHunter,
		pharaohTempleReward{1082584, 4900, 700, 100, pharaohtemple.AssociationAnubis}, "ITEM_QNO_SD_GU_012_1", 50),
	pharaohTempleCollect("QNO_SD_GU_013", pharaohTempleTraderHunterAgent, domain.JobHunter,
		pharaohTempleReward{1082584, 4900, 700, 200, pharaohtemple.AssociationAnubis}, "ITEM_QNO_SD_GU_013_1", 100),
	pharaohTemplePlayerKill("QNO_SD_GU_014", pharaohTempleTraderHunterAgent, domain.JobHunter,
		pharaohTempleReward{1082584, 4900, 700, 500, pharaohtemple.AssociationAnubis}, domain.JobThief),
	pharaohTempleKill("QNO_SD_GU_016", pharaohTempleThiefAgent, domain.JobThief,
		pharaohTempleReward{1082584, 4900, 700, 100, pharaohtemple.AssociationAnubis}, "MOB_SD_KEISAS_BERSERK"),
	pharaohTempleKill("QNO_SD_GU_017", pharaohTempleThiefAgent, domain.JobThief,
		pharaohTempleReward{1082584, 4900, 700, 100, pharaohtemple.AssociationAnubis}, "MOB_SD_PRIEST_FEAR"),
	pharaohTempleCollect("QNO_SD_GU_018", pharaohTempleThiefAgent, domain.JobThief,
		pharaohTempleReward{1082584, 4900, 700, 100, pharaohtemple.AssociationAnubis}, "ITEM_QNO_SD_GU_018_1", 50),
	pharaohTempleCollect("QNO_SD_GU_019", pharaohTempleThiefAgent, domain.JobThief,
		pharaohTempleReward{1082584, 4900, 700, 200, pharaohtemple.AssociationAnubis}, "ITEM_QNO_SD_GU_019_1", 100),
	pharaohTemplePlayerKill("QNO_SD_GU_020", pharaohTempleThiefAgent, domain.JobThief,
		pharaohTempleReward{1082584, 4900, 700, 500, pharaohtemple.AssociationAnubis}, domain.JobTrader, domain.JobHunter),
	pharaohTempleKill("QNO_SD_GU_022", pharaohTempleUnionAgent, domain.JobTrader,
		pharaohTempleReward{3247753, 9800, 750, 200, pharaohtemple.AssociationHaroeris},
		"MOB_SD_IMOUTHES", "MOB_SD_PRIEST_CHASTISEMENT"),
	pharaohTempleKill("QNO_SD_GU_023", pharaohTempleUnionAgent, domain.JobTrader,
		pharaohTempleReward{3247753, 9800, 750, 200, pharaohtemple.AssociationHaroeris},
		"MOB_SD_SEPTU", "MOB_SD_BLOODKHEPRI"),
	pharaohTempleKill("QNO_SD_GU_024", pharaohTempleUnionAgent, domain.JobTrader,
		pharaohTempleReward{3247753, 9800, 750, 1000, pharaohtemple.AssociationHaroeris},
		"MOB_SD_DEVIL_SANDMAN", "MOB_SD_SELKION"),
	pharaohTempleKill("QNO_SD_GU_025", pharaohTempleUnionAgent, domain.JobTrader,
		pharaohTempleReward{1082584, 4900, 700, 100, pharaohtemple.AssociationHaroeris}, "MOB_SD_HARSMESS"),
	pharaohTempleCollect("QNO_SD_GU_026", pharaohTempleUnionAgent, domain.JobTrader,
		pharaohTempleReward{5412921, 14700, 800, 300, pharaohtemple.AssociationHaroeris}, "ITEM_QNO_SD_GU_026_1", 250),
	pharaohTempleKill("QNO_SD_GU_028", pharaohTempleUnionAgent, domain.JobHunter,
		pharaohTempleReward{3247753, 9800, 750, 200, pharaohtemple.AssociationHaroeris},
		"MOB_SD_IMOUTHES", "MOB_SD_PRIEST_CHASTISEMENT"),
	pharaohTempleKill("QNO_SD_GU_029", pharaohTempleUnionAgent, domain.JobHunter,
		pharaohTempleReward{3247753, 9800, 750, 200, pharaohtemple.AssociationHaroeris},
		"MOB_SD_SEPTU", "MOB_SD_BLOODKHEPRI"),
	pharaohTempleKill("QNO_SD_GU_030", pharaohTempleUnionAgent, domain.JobHunter,
		pharaohTempleReward{3247753, 9800, 750, 1000, pharaohtemple.AssociationHaroeris},
		"MOB_SD_DEVIL_SANDMAN", "MOB_SD_SELKION"),
	pharaohTempleKill("QNO_SD_GU_031", pharaohTempleUnionAgent, domain.JobHunter,
		pharaohTempleReward{1082584, 4900, 700, 100, pharaohtemple.AssociationHaroeris}, "MOB_SD_HARSMESS"),
	pharaohTempleCollect("QNO_SD_GU_032", pharaohTempleUnionAgent, domain.JobHunter,
		pharaohTempleReward{5412921, 14700, 800, 300, pharaohtemple.AssociationHaroeris}, "ITEM_QNO_SD_GU_032_1", 250),
	pharaohTempleKill("QNO_SD_GU_034", pharaohTempleUnionAgent, domain.JobThief,
		pharaohTempleReward{3247753, 9800, 750, 200, pharaohtemple.AssociationHaroeris},
		"MOB_SD_IMOUTHES", "MOB_SD_PRIEST_CHASTISEMENT"),
	pharaohTempleKill("QNO_SD_GU_035", pharaohTempleUnionAgent, domain.JobThief,
		pharaohTempleReward{3247753, 9800, 750, 200, pharaohtemple.AssociationHaroeris},
		"MOB_SD_SEPTU", "MOB_SD_BLOODKHEPRI"),
	pharaohTempleKill("QNO_SD_GU_036", pharaohTempleUnionAgent, domain.JobThief,
		pharaohTempleReward{3247753, 9800, 750, 1000, pharaohtemple.AssociationHaroeris},
		"MOB_SD_DEVIL_SANDMAN", "MOB_SD_SELKION"),
	pharaohTempleKill("QNO_SD_GU_037", pharaohTempleUnionAgent, domain.JobThief,
		pharaohTempleReward{1082584, 4900, 700, 100, pharaohtemple.AssociationHaroeris}, "MOB_SD_HARSMESS"),
	pharaohTempleCollect("QNO_SD_GU_038", pharaohTempleUnionAgent, domain.JobThief,
		pharaohTempleReward{5412921, 14700, 800, 300, pharaohtemple.AssociationHaroeris}, "ITEM_QNO_SD_GU_038_1", 250),
}
