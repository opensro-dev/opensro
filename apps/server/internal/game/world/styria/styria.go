/*
===========================================================================

styria.go - the Styria Clash job arena: port-only identity table

Port-only, not native. The Styria Clash is the later client's job
arena (#3272): Hunters and Thieves fight for treasure in world 107
(INS_ARENA_JOB_WAR, GROUP_ARENA_JOB_WAR), on ground the v1.696 client
authors under RN_ARENA_JOB_WAR (regions 31985, 31986, 32241, 32242).
The ground arrived as a build import (scripts/content/styria_import.py); the
match rules are the Battle Arena engine, epic #3648, whose rules come
from the later server where it shows them.

This leaf owns only the identity table: the switch, the world, the
entry gates, the arena officers and the treasure boxes. The
registration book and the match owner live in internal/game/action
(styria.go, styria_match.go, styria_score.go). It imports nothing,
so every layer may read it.

===========================================================================
*/
package styria

import (
	"os"
	"strings"
)

// Env is the one switch the build import and the server both read
// (shardsettings.go): on builds the arena ground and runs the engine,
// off is native v1.150. The on values are the import's own set
// (scripts/core/build_env.py SWITCH_ON), so the two readers can never disagree.
const Env = "SRO_STYRIA_CLASH"

// The arena world (the v1.696 client's gameworlddata row 107:
// INS_ARENA_JOB_WAR, native type 1, one layer, no resident limit,
// group GROUP_ARENA_JOB_WAR). It joins the instance catalogue only
// while the switch is on (instance.StyriaDefinitions).
const (
	WorldID       = 107
	WorldCodeName = "INS_ARENA_JOB_WAR"
	GroupCodeName = "GROUP_ARENA_JOB_WAR"
)

// The arena regions (the client's regioncode rows under
// RN_ARENA_JOB_WAR; scripts/content/styria_import.py pins the same set):
// sectors x 241-242, y 124-125 of the shared world grid.
var ArenaRegions = [4]uint16{31985, 31986, 32241, 32242}

// The arena manager (the later client's characterdata row 26790, TID
// 1/2/2, model NPC\sd\sd_arena_manager.bsr). The shipped v1.150
// tables carry no row for it: the variant build stages one, or keeps
// the VSRO import's own, and the roster resolves it by codename
// (simulation.ArenaKinds) - no identity is assumed here. It takes
// applications (service 0x21); ManagerSpeech is its npcchat base line,
// the conversation's answer. The exchanger is battlearena's.
// ManagerRefObjID is only the later client's row ID the Muhan hub's
// teleport row names as its source; the portal catalogue re-binds it to
// the row the roster spawns (#4866).
const (
	ManagerCodename = "NPC_BATTLE_ARENA_MANAGER"
	ManagerSpeech   = "SN_NPC_SD_ARENA_MANAGER_BS"
	ManagerRefObjID = 26790
)

// The dialog services the manager's talk offers (the dialog lane's
// codenames, npcdialog.go). The later client's own arena UI sends
// these intents through its screens; the port's talk rows send them
// until the client slice of #3648 lands.
const (
	ServiceApply  = "STYRIA_CLASH:apply"
	ServiceCancel = "STYRIA_CLASH:cancel"
)

// The treasure box (the later client's characterdata 40460,
// NPC_BATTLE_ARENA_BOX, NPC class TID 1/2/2, model
// mob\arenajob\job_arena_box.bsr; staged by the variant build and
// resolved by codename like the manager). The client's own npcpos places
// none - the server spawns them - so the spots are the port's.
const BoxCodename = "NPC_BATTLE_ARENA_BOX"

// Four stands, two per side along the ship deck. Each side walks
// the same 530 / 1060 units from its gate. Y is the height hint
// from teleportdata, Z is local to the sector (0 <= Z < 1920).
const deckHeight = -1832

var BoxSpots = []OfficerPlacement{
	{RegionID: 31985, X: 1037, Y: deckHeight, Z: 1902},
	{RegionID: 31985, X: 1567, Y: deckHeight, Z: 1902},
	{RegionID: 32242, X: 183, Y: deckHeight, Z: 7},
	{RegionID: 32242, X: 713, Y: deckHeight, Z: 7},
}

// The talk-row symbols. UIIT_STT_ARENA_JOB_WAR is the later client's
// own "Styria Clash" title string; the two row symbols are port-only
// and the client slice binds their text.
const (
	TitleSymbol       = "UIIT_STT_ARENA_JOB_WAR"
	ApplyTitleSymbol  = "UIIT_PORT_STYRIA_APPLY"
	CancelTitleSymbol = "UIIT_PORT_STYRIA_CANCEL"
	PromptSymbol      = "UIIT_PORT_STYRIA_PROMPT"
)

/*
================
Gate

One side's entry gate: where a transferred participant lands. The
rows are the client's teleportdata gates for world 107 (its
gameworldconfigdata names them for the arena group:
REF_TELEPORT_BATTLE_ARENA_A_GATE = GATE_HUNTER_SPAWN,
REF_TELEPORT_BATTLE_ARENA_B_GATE = GATE_THIEF_SPAWN).
Read region, X, Y, Z in order. The negative Y belongs to the
ship deck. Using it as Z sends the Thief south to unpublished 31729.
================
*/
type Gate struct {
	CodeName string
	RegionID uint16
	X        float64
	Y        float64
	Z        float64
}

// The two entry gates (teleportdata rows 236 and 237, world 107):
// the Hunter gate stands in region 32242 (sector 242, 125), the
// Thief gate in 31985 (sector 241, 124).
var (
	HunterGate = Gate{CodeName: "GATE_HUNTER_SPAWN", RegionID: 32242, X: 1243, Y: deckHeight, Z: 7}
	ThiefGate  = Gate{CodeName: "GATE_THIEF_SPAWN", RegionID: 31985, X: 507, Y: deckHeight, Z: 1902}
)

/*
================
OfficerPlacement

One authored stand for an arena officer: a town region and the pose
the later client's npcpos rows author (region, x, y, z). The six
manager stands are the client's own placements; the port's town
regions share the client's grid, so the rows land as authored.
================
*/
type OfficerPlacement struct {
	RegionID uint16
	X        float64
	Y        float64
	Z        float64
}

// The manager's stands (the client's npcpos rows for 26790).
var ManagerPlacements = []OfficerPlacement{
	{RegionID: 25000, X: 857.58, Y: -32.58, Z: 853.56},
	{RegionID: 23687, X: 1242.4, Y: 245.95, Z: 507.35},
	{RegionID: 26265, X: 932.44, Y: -106.76, Z: 1704.04},
	{RegionID: 26959, X: 431.74, Y: 83.74, Z: 892.16},
	{RegionID: 27500, X: 346.6, Y: 180, Z: 50.77},
	{RegionID: 23088, X: 780.55, Y: 862, Z: 945.59},
}

// The match rewards (the later client's gameworldconfigdata rows
// for GROUP_ARENA_JOB_WAR, Media.pk2
// DB4F4424F4F74E46CF6FF7A401B41235D974F6879480A7936A7B841AE323AE87,
// server_dep/silkroad/textdata/gameworldconfigdata.txt): job EXP by
// outcome (FLOAT32 20/3/6 - win/lose/draw), one level-banded amount,
// sealed rune seals for a win only, blue and black stones 5/1/2.
//
// PORT-ONLY, CUSTOM (owner 2026-12-25): a win pays resurrection scrolls
// in place of the two rune seals. The seals are exchanged for runes that
// work on job equipment, which the port does not have.
//
// PORT INFERENCE (no reference-server rule exists - it fields no
// JOB_WAR world): the banded amount is SKILL EXP, paid to every
// participant whatever the outcome. It is the only skill-exp-shaped
// quantity the group carries; every outcome-split quantity in the
// same table is split in the table itself (job EXP, the stones),
// and the band is not. The result window the later client draws
// (UIIT_MSG_ARENA_RESULT_WINDOW_HONORMEDAL "Arena Coin : %d" and
// UIIT_MSG_ARENA_RESULT_WINDOW_SKILLPOINT "Skill exp : %d") names
// coins the group never pays - the generic arenas pay theirs from
// a flat BATTLE_ARENA_REWARD_WIN 15-30 row this group lacks - so
// no arena coins change hands here. The 110 band (150800, against
// 11040 at 100-109) stands in the table as authored and is kept
// verbatim. The coordinator was asked on 2026-11-25; the reading
// lives in this one table, so overruling it moves one function.
const (
	RewardJobExpWin  int64 = 20
	RewardJobExpLose int64 = 3
	RewardJobExpDraw int64 = 6
)

// The level-banded skill exp: bands 1-9, 10-19, ..., 100-109, 110+.
var rewardSkillExpBands = [12]int64{
	160, 380, 670, 1200, 1680, 2500, 3530, 4600, 6100, 8320, 11040, 150800,
}

/*
================
RewardSkillExp

The banded skill exp for one character level (1-9 takes the first
band, every further ten levels the next, 110 and above the last).
================
*/
func RewardSkillExp(level int) int64 {
	if level < 1 {
		level = 1
	}
	band := level / 10
	if band > len(rewardSkillExpBands)-1 {
		band = len(rewardSkillExpBands) - 1
	}
	return rewardSkillExpBands[band]
}

// The reward item counts by outcome (win/lose/draw) and the stones'
// codenames in the later client's itemdata (blue stone 35025, black
// stone 35026). No coin row exists in the group, so the coin is named
// here only to say so. The scroll is the v1.150 item 3783: two cost at
// the herbalist what the two seals cost in Jangan (goldsinks.go), and
// they add no strength to the next match.
const (
	BlueStoneCodename            = "ITEM_TRADE_BLUESTONE"
	BlackStoneCodename           = "ITEM_TRADE_BLACKSTONE"
	ResurrectionScrollCodename   = "ITEM_MALL_RESURRECTION_100P_SCROLL"
	ArenaCoinCodename            = "ITEM_ETC_ARENA_COIN" // unpaid: no config row
	RewardStonesWin              = 5
	RewardStonesLose             = 1
	RewardStonesDraw             = 2
	RewardResurrectionScrollsWin = 2
)

/*
================
Enabled

Enabled reports the switch's state in this process: an on value
("1", "on", "true", any case) enables the engine, anything else is
native. It is the same reading the build import makes.
================
*/
func Enabled() bool {
	return EnabledValue(os.Getenv(Env))
}

/*
================
EnabledValue

EnabledValue is Enabled for a caller already holding the raw value
(the composition root passes the environment through once).
================
*/
func EnabledValue(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "1", "on", "true":
		return true
	}
	return false
}
