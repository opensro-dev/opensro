/*
===========================================================================

definitions.go - validated version-local quest contracts

Shipped media owns identity and advertised rewards. Compiled native scripts
supply mechanics and NPC relationships; all references resolve before the
runtime can accept a quest. Research files are never loaded by the server.

===========================================================================
*/
package quest

// Version-aware quest definitions. v1.150 questdata/questcontentsdata and
// SN_CON/SN_PAYCON strings own display identity, targets' visible counts and
// advertised rewards. The newer server's compiled Lua scripts supply NPC and
// target-codename leads. Delivery quantities retain explicitly identified
// newer-script provenance where primary media provides no numeric count;
// numeric IDs are always resolved against v1.150.
//
// Implemented mechanics: talk, inventory collection, fatal-hit kill counters,
// atomic inventory/EXP/SP/gold rewards. Unported script mechanics remain explicit.

import (
	"fmt"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/collectionbook"
	"opensro.online/server/internal/game/enterworld"
)

/*
================
ObjectiveKind

Each kind has one progression owner and an explicit completion predicate.
================
*/
type ObjectiveKind int

const (
	// ObjectiveTalk has no counter and completes at an authored NPC conversation.
	// Delivery uses ObjectiveCollect and a separate item-producing NPC.
	ObjectiveTalk ObjectiveKind = iota
	// ObjectiveCollect is an inventory-collection objective: progress =
	// min(required, total held of ItemCodename), recomputed on every
	// inventory gain/loss through the action hook (runtime.go).
	ObjectiveCollect
	ObjectiveKill
	// ObjectiveParallel requires every authored mission; each has independent
	// persisted progress. It is not a sequence of separately rewarded stages.
	ObjectiveParallel
	// Delivery items are granted on acceptance and surrendered at the NPC.
	// Possession alone does not complete the displayed conversation objective.
	ObjectiveDelivery
	// ObjectiveCollectionTheme is the v1.188 talisman mission
	// (LuaSetTalismanMissionData, mission type 13): it is done when the named
	// Collection Book theme's registered count reaches its CompleteNum.
	// Appended, never inserted: these values are persisted in quest records
	// and authored in JSON specs.
	ObjectiveCollectionTheme
	// ObjectiveJobWar is done when the character took part in a Job War
	// run on the daily's day (jobwar_objective.go). Port-only, custom: only
	// the daily-quest table authors it.
	ObjectiveJobWar
	// ObjectivePvpMatch counts the PvP Queue matches the character fought
	// to their verdict after the acceptance, up to KillCount
	// (pvp_objective.go). Port-only, custom: only the daily-quest table
	// authors it.
	ObjectivePvpMatch
	// ObjectivePlayerKill counts a player's kills of character players that
	// match PlayerKill's job, level and region rule, up to KillCount
	// (player_kill_objective.go). Port-only, later-native (#5994): only the
	// Anubis "Bloody Fatal Combat" temple quests author it, under
	// SRO_PHARAOH_TEMPLE.
	ObjectivePlayerKill
)

/*
================
RewardItemLead

The inventory owner must admit the entire reward before scalar rewards commit.
================
*/
type RewardItemLead struct {
	ItemCodename string
	Count        uint32
}

/*
================
RewardChoice

One alternative item reward of a selection quest (_RefQuestReward
SelectionCnt). The v1.150 client has no reward-selection window, so the
NPC offers one completion row per choice, titled by TitleSymbol. A
choice with one item and no authored title is titled by that item's name
(the SQL selection lists name items, never rows).
================
*/
type RewardChoice struct {
	TitleSymbol string
	Items       []RewardItemLead
	// country is the single item's itemdata Country, resolved at load:
	// 0 China, 1 Europe, 3 every character.
	country int64
	// refID is the single item's RefObjID, resolved at load: the pick
	// the client sends names items by it (the later client's
	// reward-selection packet carries item ids, not row indices).
	refID uint32
}

/*
================
OfferPage

One story page an NPC shows before a quest offer: its prompt and the single
reply row that turns the page (the server's Rahid 5 talk handler walks
dialogue states 0xA..0x28).
A page with a RefuseSymbol shows it as a second row: choosing it answers
RefuseResponseSymbol and ends the quest's RefuseEndsQuests (KT_SMITH_2's
_01 page, rows _02/_04, in the server's KT_SMITH_2 talk handler).
================
*/
type OfferPage struct {
	PromptSymbol         string
	ReplySymbol          string
	RefuseSymbol         string
	RefuseResponseSymbol string
}

/*
================
SideTalk

A line another NPC speaks while the quest is active, from a dialogue mission
that never completes (the server's dialogue mission without +0x6B): Rahid 4's
slaves who never met Rahid. The server's Rahid 4 side-talk handler speaks
the mission's prompt (+0x1E)
while its pending bit is set and clears the bit on the next step; once
heard, the NPC answers its repeat line (+0x22). Without a repeat line the
prompt is spoken every time (Bukhra's not-achieved line).
================
*/
type SideTalk struct {
	NpcCodename  string
	PromptSymbol string
	RepeatSymbol string
}

/*
================
QuestSpec

Authored mechanics keyed by codename. Definition resolves media-owned fields.
================
*/
type QuestSpec struct {
	// MissionSymbol is the single mission's caption where the quest's script
	// names another line than its questcontentsdata row; empty takes the row's.
	MissionSymbol string
	// TimeLimitSeconds is the quest's time limit in the questdata's own
	// unit, seconds (#5740): the timed class's limit goes into the
	// record's counter unchanged, so QNO_WC_SMITH_1 and
	// QNO_KT_ACCESSORY_1 allow 120 seconds, not 120 minutes.
	TimeLimitSeconds uint16
	TimeoutSymbol    string
	DayOrNight       uint8
	PeriodStartLimit uint32
	DeliveryItems    []RewardItemLead
	TravelBlockMask  uint32
	Objectives       []MissionSpec
	// Blocks new acceptance when the native prerequisite branch is unresolved.
	// Existing active quests keep their objective and reward contract.
	AcceptanceUnavailable string
	// CompletedBy names the quest whose completion also completes this one:
	// the last quest of a superseded chain that covered the same route. A
	// character who finished that chain is neither offered this quest again
	// nor shown it as undone.
	CompletedBy    []string
	MaxCompletions uint32
	// DailyReset marks a real-time quest (the script's LuaSetRealTime):
	// MaxCompletions is per real calendar day, reset at the first offer
	// on a new day (daily.go). Without it the limit is for good.
	DailyReset bool
	// Road identifies a finite, fixed-price Hotan contract.
	Road bool
	// MinLevel is the lowest level that may take the quest (condition
	// table 0xC2 +0x4 under flag 1, the server's quest prerequisite check).
	// Zero means the questdata level, which otherwise only picks the marker.
	MinLevel uint8
	// MaxLevel, when set, is the highest level the quest is offered to and
	// may be taken at; BandMarker marks its start NPC on every level from
	// the admission level to MaxLevel, past the native trivial-quest rule
	// (markers.go offerMarkerState). Port-only, custom (#6167): the daily
	// quests' level bands.
	MaxLevel   uint8
	BandMarker bool
	// RequiredHeldItems must all be in the bag and RequiredAnyHeldItems needs
	// one, for the quest to be offered (condition table 0xC2 flag 4, its
	// vectors at +0x28 and +0x38; the server's quest prerequisite check).
	RequiredHeldItems    []string
	RequiredAnyHeldItems []string
	// JobCondition gates the offer on the dressed job (condition table
	// 0xC2 flag 0x1000; the prerequisite check compares +0x20 with the
	// server's job state).
	JobCondition         *JobCondition
	Stages               []QuestStage
	MonsterDrop          *MonsterDropRule
	Codename             string
	RequiredQuests       []string
	RequiredActiveQuests []string
	// RequiredAnyQuests is quest list 0x114 (+0x450): one of these completed
	// suffices (the server's quest prerequisite check).
	RequiredAnyQuests []string
	// RequiredQuestCompletions[i] is how many times RequiredQuests[i] must
	// be completed (the +0x418 bytes, read by the prerequisite check); a
	// missing entry is 1.
	RequiredQuestCompletions []uint32
	// RequiredEndedQuests is quest list 0x108 (+0x420): each must be ended
	// and never completed (the prerequisite check wants count 0 and state 5).
	RequiredEndedQuests []string
	// AcceptEndsQuests are ended when the offer's Accept is pressed, and
	// RefuseEndsQuests when an offer page's refusal row is chosen
	// (the server's KT_SMITH_2 talk handler). See ended.go.
	AcceptEndsQuests []string
	RefuseEndsQuests []string
	// GiveUpForgetsQuests lose their record and completion count when this
	// quest is given up, and CompleteForgetsQuests when it is paid, so the
	// NPC offers them again: the native QNO_RM_MEETROC_2 give-up zeroes
	// QNO_RM_MEETROC_1's record and sets its count to 0, and
	// QNO_RM_MEETROC_6 does the same to QNO_RM_MEETROC_2 at its give-up
	// and its pay. See chain_reset.go.
	GiveUpForgetsQuests   []string
	CompleteForgetsQuests []string
	// QuestItemCleanup are items whose every bag stack leaves at the
	// give-up and at the turn-in (the same MEETROC_6 handlers delete every
	// matching stack), on top of the missions' own cleanup.
	QuestItemCleanup []string
	// GiveUpKeepsCollected leaves the collect items in the bag at the
	// give-up: the MEETROC_ECT classes replace the native abort with one
	// that skips the gather missions' item deletion.
	GiveUpKeepsCollected bool
	// KillExchange swaps an item once every kill mission stands complete
	// (QNO_RM_MEETROC_6's native kill handler). See chain_reset.go.
	KillExchange *KillExchange
	// DivideType is the kill-share mode (LuaSetDivideType, the quest
	// class's own byte): in an auto-share party the kill counts for one
	// holder at a time in turn (0, also unset), every near holder
	// (1/4/5), or the killer only (2/3). Gather missions ride the same
	// share. Byte 1 is also the party-quest byte (StartParty): the
	// offer and every kill or gathering drop of a carrier require a
	// party sharing experience and items. Zero is the rotation, the
	// common case: across the original quest script's 542 quests the
	// setters are the later Arabian, Forgotten-World and temple quests
	// (106 at 5, 20 at 1), none of which this client's catalog ships,
	// and no compiled quest class writes the byte - so every spec here
	// leaves it zero until a share-bearing quest is authored, byte
	// included.
	DivideType uint8
	Repeatable bool
	// KindByte is the wire u10 the CIFQuestReward content button
	// switches on (CIFQuestReward_OnContentButton): 1/7/8 open the
	// give-up window, 2 opens the REWARD window (its action button
	// composes 0x729A - the
	// turn-in this server can actually receive). DECLARED CHOICE
	// (grade D): retail's kind assignment never shipped; policy here is
	// kind 2 for collect quests (completable through the reward window)
	// and kind 1 for talk quests (give-up only until an NPC-talk plane
	// exists).
	KindByte uint8
	// Objective is the authored objective (grade D mechanics anchored
	// on the grade-A shipped display strings; counts grade B/C where a
	// shard row carries them).
	Objective ObjectiveKind
	// CollectItemCodename/CollectCount apply to ObjectiveCollect only.
	CollectItemCodename string
	CollectCount        uint32
	// CollectionThemeCodename is the Collection Book theme an
	// ObjectiveCollectionTheme quest completes: the v1.188 talisman
	// mission's theme argument, a collectionbook_theme.txt ThemeCodeName
	// the loader resolves before any character can accept the quest.
	CollectionThemeCodename string
	// Kill targets are codenames: v1.188 numeric RefObj IDs are not portable.
	KillMonsterCodenames []string
	KillRanks            []uint8
	KillCount            uint32
	// RequiresMonster names a kind only some builds import. The quest joins
	// the definitions only where that kind's row is shipped. Empty: no such
	// condition.
	RequiresMonster string
	// InBaghdadDungeon marks a quest whose monsters stand only in the
	// Baghdad dungeon and its lair: it is offered while that is open.
	InBaghdadDungeon bool
	// PlayerKill is the ObjectivePlayerKill target rule: the victim's worn
	// job suit, minimum level and region set. Nil on every other objective.
	PlayerKill *PlayerKillRule
	// RewardExp/RewardGold follow the v1.150 advertised reward strings.
	// Unlabeled SQL word order is not evidence of EXP vs gold semantics.
	RewardExp      int64
	RewardGold     int64
	RewardSkillExp int64
	// RewardSkillPoints pays whole skill points straight into the SP
	// balance (the Forgotten World RS quests' reward row). It is not
	// RewardSkillExp: skill EXP feeds progression's conversion quotient,
	// this names the points themselves.
	RewardSkillPoints int64
	// RewardJobExp is the ceiling of the job experience paid into the
	// character's current job: RewardJobExpPercent of the current grade's
	// requirement (ApplyJobExperience, progression.QuestJobExp). A
	// character holding no hunter or thief job is answered with
	// JobRequiredSymbol and keeps the quest. Port-only, custom: only the
	// daily-quest table sets them.
	RewardJobExp        int64
	RewardJobExpPercent int64
	// RewardHonor is the Activity Honor the turn-in pays through the honor
	// engine (honor_reward.go), keyed by quest and real day so a repeated
	// delivery pays once. RewardHonorUnranked keeps it out of the weekly
	// score and RewardHonorUncapped out of the overall daily cap. Port-only,
	// custom (#6167): only the daily-quest table sets them.
	RewardHonor         int64
	RewardHonorUnranked bool
	RewardHonorUncapped bool
	// RewardAP is the Egypt temple area points one completion pays
	// (_RefQuestReward.AP, a signed dword; zero pays none). RewardAPType
	// names the association, TEMPLE_ANUBIS or TEMPLE_HAROERIS, as the
	// reward row's APType; the native reward loader admits no other name.
	// The points go to the completing character's union (job 1/3
	// Trader/Hunter, 2 Robber; any other job pays no union), as the v1.188
	// reward step sends 0x74DB (reputation.go). Port-only, not native: the
	// v1.150 reward table has no AP rows; it ships under SRO_PHARAOH_TEMPLE.
	RewardAP     int32
	RewardAPType string
	// RewardHwanLevel is the Blue Berserk level the completion raises the
	// character to (_RefQuestReward.Hwan; the Lua LuaSetHwanLevel call). Zero
	// grants none. The character's level is the highest of its completed
	// quests' (Runtime.HwanLevel), so it needs no persisted field of its own.
	// Port-only, not native: only the cap-110 Blue Berserk quests set it.
	RewardHwanLevel uint8
	// RewardItems are committed atomically through the inventory owner.
	RewardItems []RewardItemLead
	// RewardChoices are granted on top of RewardItems: RewardSelectionCount
	// of them, picked in the reward window (RewardChoice).
	RewardChoices []RewardChoice
	// RewardSelectionCount is _RefQuestReward SelectionCnt: how many of
	// RewardChoices the player picks. The v1.188 server refuses a pick
	// count other than this (its reward-selection handler checks the
	// count against the row before granting).
	RewardSelectionCount int
	// RewardChoiceCheckCountry is _RefQuestReward IsCheckCountry: a choice
	// whose item belongs to the other country is not offered.
	RewardChoiceCheckCountry bool
	// RewardInventorySlots is the reward row's inventory slots, paid after
	// the items and gold by the server's reward-row payment. They grow the
	// bag at the turn-in (domain.GrantInventoryExpansion).
	RewardInventorySlots uint8
	// TurnInGold is a fee the completing NPC takes once the reward is paid
	// (the server's QSP_KT_EXINVENTORY_3 talk handler). A character who cannot
	// pay it is
	// answered with TurnInGoldShortSymbol and keeps the quest.
	TurnInGold            int64
	TurnInGoldShortSymbol string
	// JobRequiredSymbol answers a RewardJobExp turn-in by a character
	// holding no hunter or thief job.
	JobRequiredSymbol string
	// NPC/session fields are codename/symbol keyed because their numeric IDs
	// are version-local. They are curated only where shipped dialogue text
	// and the v1.188 mechanism establish a complete interaction segment.
	StartNpcCodename string
	EndNpcCodename   string
	// OfferPages precede OfferPromptSymbol when the quest is offered;
	// TalkPages precede CompletePromptSymbol at the talk objective's NPC
	// (the dialogue mission's +0x1E/+0x46 rows).
	OfferPages []OfferPage
	TalkPages  []OfferPage
	SideTalks  []SideTalk
	// OfferBranches replace the offer's yes/no with these replies (and a
	// refusal); the reply picks the record's branch.
	OfferBranches []OfferBranch
	// AcceptNoticeSymbol is BASIC_MENUSTRING 13 (word 0x13D), the notice
	// sent when the quest is accepted ("Ask Ahmok about Rahid.").
	AcceptNoticeSymbol      string
	OfferPromptSymbol       string
	RepeatOfferPromptSymbol string
	AcceptResponseSymbol    string
	DenyResponseSymbol      string
	NotAchievedSymbol       string
	CompletePromptSymbol    string
	InventoryFullSymbol     string
	// CountLimitSymbol is BASIC_MENUSTRING_COUNT_LIMIT: the line the
	// start NPC answers with once a daily quest's completions for the
	// day are spent (daily.go owns the reset it belongs to).
	CountLimitSymbol string
	// RewardFullSymbol, when set, answers a full bag at the reward instead
	// of InventoryFullSymbol, which then speaks only for acceptance (the
	// TRADE_*_SPECIAL talks hard-code _08 at the pay, word 0x136 elsewhere).
	RewardFullSymbol string
	// AchievedNowSymbol is BASIC_MENUSTRING_ACHIEVED_NOW: the banner sent
	// when the objective first stands complete ("... report to <NPC>").
	// Script-backed quests take it from achieved_now_generated.json.
	AchievedNowSymbol    string
	DeliveryNpcCodename  string
	DeliveryPromptSymbol string
	// DeliveryKeepsItems is the deliver mission's byte +0x111 cleared: the
	// hand-over leaves the delivered items in the bag. The server's hand-over
	// removes them only while it is set, the mission constructor's default.
	// QNO_WC_POTION_3's medicine and letter stay for QNO_WC_POTION_4.
	DeliveryKeepsItems bool
	// AcceptanceConsumes leave the bag when the quest is accepted, each up
	// to Count and only as many as are held: QNO_WC_POTION_4's start talk takes
	// QNO_WC_POTION_3's medicine and letter before it grants the wrapped gift.
	AcceptanceConsumes []RewardItemLead
	// CompleteNoticeSymbol is the notice sent once the quest completes
	// (QNO_WC_POTION_3's end talk sends _16, "Ask Jinjin about the birthday
	// gift").
	CompleteNoticeSymbol string
	// OfferAcceptRowSymbol replaces the offer's yes/no with this one row,
	// which accepts: QNO_WC_POTION_4's start talk accepts on _01's
	// SN_TALK_COMMON_NEXT.
	OfferAcceptRowSymbol string
	// RepeatOfferAcceptRowSymbol and RepeatAcceptResponseSymbol replace the
	// row and the answer when RepeatOfferPromptSymbol is offered: the server's
	// QNO_WC_WAREHOUSE_W_2 talk handler offers a second run with _07 and
	// one OK row (word 0x140) that
	// accepts, answered _08 (QNO_WC_WAREHOUSE_W_2).
	RepeatOfferAcceptRowSymbol string
	RepeatAcceptResponseSymbol string
	// ToolMissingSymbol is the not-achieved line while ToolCodename is not
	// held: the Sunset Witch's talk handler sends players for holy water (_04)
	// before it reminds them of the hunt (_05).
	ToolMissingSymbol string
	ToolCodename      string
	// HandOverNpcCodename makes a delivery two legs (mission +0x110 clear,
	// the mission constructor's default). The server's hand-over takes the
	// items at this NPC after
	// HandOverSymbol (+0xC0), gives ExchangeItems back (+0x6A count, +0x93
	// codenames, +0x6B quantities) and latches the mission. The reward then
	// waits at EndNpcCodename, the start NPC the achieved-now line names, or
	// back here: the server's quest reward step pays at either NPC of the
	// quest's table.
	// ExchangeFullSymbol (+0xC8) answers a bag without room for the exchange.
	HandOverNpcCodename string
	HandOverSymbol      string
	// HandOverPages precede HandOverSymbol at the hand-over NPC (the
	// mission's +0xBF pages, walked by the server's hand-over).
	HandOverPages      []OfferPage
	ExchangeItems      []RewardItemLead
	ExchangeFullSymbol string
	// AcceptanceGrants are items the acceptance hands out on top of any
	// delivery items, in the same inventory transaction (the Blue Berserk
	// chains: the purified bell, the traps, the Shaman's Talisman).
	AcceptanceGrants []RewardItemLead
	// ClearOnEnd are items taken from the bag, every stack held, when the quest
	// completes or is abandoned (the quest scripts' reset handlers).
	ClearOnEnd []string
	// HeldItemGold pays gold for the items still held when the quest
	// completes, before ClearOnEnd takes them (the Flutter Spirit pay step).
	HeldItemGold []HeldItemGold
}

/*
================
HeldItemGold

Gold paid per held item at completion, at most GoldCap in total.
================
*/
type HeldItemGold struct {
	ItemCodename string
	GoldEach     int64
	GoldCap      int64
}

// curatedQuestSpecs is the curated table. SMALL BY DESIGN: the starter
// loop the prerequisites serve, every row evidence-graded above. Growing
// it is appending a spec whose codename resolves in the shipped
// questdata - LoadDefinitions fails loud on anything else.
var curatedQuestSpecs = append(append(append(starterQuestSpecs, banditChainSpecs...), tigerChainSpecs...), collectionQuestSpecs...)

var starterQuestSpecs = []QuestSpec{
	{
		// Shipped EU starter quest 143. The display row, chain edge and
		// dialogue symbols are v1.150 media; ordinary NPC choices ride the
		// v1.188 Lua/session mechanism reconstructed through 0x3773.
		Codename:              "QNO_EU_TUTORIAL_1",
		AcceptanceUnavailable: qnoTutorialSuperseded,
		RewardExp:             60,
		KindByte:              1,
		Objective:             ObjectiveTalk,
		StartNpcCodename:      "NPC_EU_ADVICE",
		EndNpcCodename:        "NPC_EU_ADVICE",
		OfferPromptSymbol:     "SN_TALK_QNO_EU_TUTORIAL_1_01",
		CompletePromptSymbol:  "SN_TALK_QNO_EU_TUTORIAL_1_04",
	},
	{
		// The Chinese tutorial (shipped id 2). Creation-seeded (the
		// _RefCharDefault_Quest race-0 row, grade B - seed.go). The
		// shipped objective string is "Talk to Sonhyeon"
		// (SN_CON_QTUTORIAL_CH_01, grade A): a talk objective with no
		// counter. No _RefQuestReward row joins (grade B negative):
		// reward none. Kind 1: give-up-able, not reward-window
		// completable (grade D policy above).
		Codename:             "QTUTORIAL_CH",
		StartNpcCodename:     "NPC_CH_GENARAL",
		EndNpcCodename:       "NPC_CH_GENARAL",
		OfferPromptSymbol:    "SN_TALK_QTUTORIAL_CH_01",
		CompletePromptSymbol: "SN_TALK_QTUTORIAL_CH_35",
		Stages:               chineseTutorialStages(),
		KindByte:             1,
		Objective:            ObjectiveTalk,
	},
	{
		// The tutorial chain's next quest (shipped id 3; the
		// questcontentsdata col-3 chain names it from QTUTORIAL_CH,
		// grade A). "Send Weapon List" (SN_CON_QNO_CH_SMITH_1): a
		// delivery/talk objective. No shard reward row joins.
		Codename: "QNO_CH_SMITH_1", RequiredQuests: []string{"QTUTORIAL_CH"}, KindByte: 1, Objective: ObjectiveCollect,
		CollectItemCodename: "ITEM_QNO_CH_SMITH_1", CollectCount: 1,
		RewardExp: 225, RewardGold: 205,
		StartNpcCodename: "NPC_CH_SMITH", EndNpcCodename: "NPC_CH_SMITH",
		DeliveryNpcCodename: "NPC_CH_SOLDIER_SO1", DeliveryPromptSymbol: "SN_TALK_QNO_CH_SMITH_1_06",
		OfferPromptSymbol: "SN_TALK_QNO_CH_SMITH_1_01", CompletePromptSymbol: "SN_TALK_QNO_CH_SMITH_1_08",
		InventoryFullSymbol: "SN_TALK_QNO_CH_SMITH_1_05",
	},
	{
		// Missing child: v1.150 requires one child's shoe and advertises
		// 375 EXP / 475 gold. Newer Quest.sct supplies the two monster
		// codenames and 20-percent ground-drop chance, not numeric IDs.
		Codename: "QNO_CH_CHEF_1", KindByte: 1, Objective: ObjectiveCollect,
		CollectItemCodename: "ITEM_QNO_CH_CHEF_1", CollectCount: 1,
		MonsterDrop:      &MonsterDropRule{MonsterCodenames: []string{"MOB_CH_BIGEYEGHOST", "MOB_CH_BIGEYEGHOST_CLON"}, ChancePercent: 20},
		StartNpcCodename: "NPC_CH_CHEF", EndNpcCodename: "NPC_CH_CHEF", OfferPromptSymbol: "SN_TALK_QNO_CH_CHEF_1_01", CompletePromptSymbol: "SN_TALK_QNO_CH_CHEF_1_05",
		RewardExp:  375,
		RewardGold: 475,
	},
	{
		// v1.150 item rows: _01=Resuscitation Potion, _02=Cursed Heart.
		// SN_PAYCON and SN_TALK explicitly specify a repeatable 10:1 exchange.
		Codename: "QSP_ALL_POTION_1", KindByte: 2, Objective: ObjectiveCollect, Repeatable: true,
		CollectItemCodename: "ITEM_QSP_ALL_POTION_1_02", CollectCount: 10,
		MonsterDrop:      &MonsterDropRule{AnyMonster: true, ChancePercent: 5, MinPlayerLevel: 20, MaxHeld: 300},
		RewardItems:      []RewardItemLead{{ItemCodename: "ITEM_QSP_ALL_POTION_1_01", Count: 1}},
		StartNpcCodename: "NPC_CH_POTION", EndNpcCodename: "NPC_CH_POTION",
		OfferPromptSymbol: "SN_TALK_QSP_ALL_POTION_1_01", CompletePromptSymbol: "SN_TALK_QSP_ALL_POTION_1_04",
		InventoryFullSymbol: "SN_TALK_QSP_ALL_POTION_1_03",
	},
	{
		// v1.150 SN_CON/SN_PAYCON own 40 kills, 1900 EXP, 1000 gold.
		// Newer Quest.sct @0x17b09 supplies target/NPC mechanism only;
		// its 14 kills and 2752 EXP are explicitly NOT imported.
		Codename: "QNO_CH_SOLDIER_EA1_1", KindByte: 1, Objective: ObjectiveKill,
		KillMonsterCodenames: []string{"MOB_CH_GYO", "MOB_CH_GYO_CLON"}, KillCount: 40,
		RewardExp: 1900, RewardGold: 1000,
		StartNpcCodename: "NPC_CH_SOLDIER_EA1", EndNpcCodename: "NPC_CH_SOLDIER_EA1",
		OfferPromptSymbol: "SN_TALK_QNO_CH_SOLDIER_EA1_1_01", CompletePromptSymbol: "SN_TALK_QNO_CH_SOLDIER_EA1_1_05",
	},
	{
		// v1.150 advertises 50 Water Ghosts, 3800 EXP and 28 HP herbs.
		// Newer Quest.sct's 15 targets / 6160 EXP are not imported.
		Codename: "QNO_CH_POTION_1", KindByte: 1, Objective: ObjectiveKill,
		KillMonsterCodenames: []string{"MOB_CH_WATERGHOST", "MOB_CH_WATERGHOST_CLON"}, KillCount: 50,
		RewardExp: 3800, RewardItems: []RewardItemLead{{ItemCodename: "ITEM_ETC_HP_POTION_01", Count: 28}},
		StartNpcCodename: "NPC_CH_POTION", EndNpcCodename: "NPC_CH_POTION",
		OfferPromptSymbol: "SN_TALK_QNO_CH_POTION_1_01", CompletePromptSymbol: "SN_TALK_QNO_CH_POTION_1_06",
		InventoryFullSymbol: "SN_TALK_QNO_CH_POTION_1_05",
	},
	{
		// Same cross-version discipline: v1.150 requires 40, not 20 kills.
		Codename: "QNO_CH_SOLDIER_EA2_1", KindByte: 1, Objective: ObjectiveKill,
		KillMonsterCodenames: []string{"MOB_CH_STONEGHOST", "MOB_CH_STONEGHOST_CLON"}, KillCount: 40,
		RewardExp: 4500, RewardGold: 1900,
		StartNpcCodename: "NPC_CH_SOLDIER_EA2", EndNpcCodename: "NPC_CH_SOLDIER_EA2",
		OfferPromptSymbol: "SN_TALK_QNO_CH_SOLDIER_EA2_1_01", CompletePromptSymbol: "SN_TALK_QNO_CH_SOLDIER_EA2_1_05",
	},
}

/*
================
Definition

Version-local references resolved from one authored spec and shipped media.
================
*/
type Definition struct {
	deliveryRefs         []uint32
	requiredEquippedItem string
	stageIndex           uint16
	// endNpcRef/deliveryNpcRef are the RefObjIDs the journal target list
	// names (ResolveJournalNpcs); zero until the world roster resolves them.
	endNpcRef      uint32
	deliveryNpcRef uint32
	missionIndex   uint8
	// repeatSymbol is a visit mission's post-talk line, carried from
	// MissionSpec.RepeatSymbol by missionDefinition.
	repeatSymbol string
	QuestSpec
	// RefID/Level resolve from the shipped questdata row (grade A).
	RefID uint32
	Level uint8
	// ContentsSymbol is the first shipped SN_CON_* symbol (grade A), or the
	// script's own line (QuestSpec.MissionSymbol) -
	// the wire SQuestContents description the client resolves through
	// its textquest slice and %d-formats with the objective values.
	ContentsSymbol string
	// GiveupWarnByte/CountryByte/NextQuests are the questcontentsdata
	// join (grade A; display/chain context, carried for future planes).
	GiveupWarnByte uint8
	CountryByte    uint8
	NextQuests     []string
	// CollectItemRefID resolves CollectItemCodename against the shipped
	// itemdata (grade A id for the grade-D objective's item).
	CollectItemRefID       uint32
	TitleSymbol            string
	RequiredQuestIDs       []uint32
	CompletedByIDs         []uint32
	RequiredActiveQuestIDs []uint32
	RequiredAnyQuestIDs    []uint32
	handOverNpcRef         uint32
	RequiredEndedQuestIDs  []uint32
	AcceptEndsQuestIDs     []uint32
	RefuseEndsQuestIDs     []uint32
	giveUpForgetsIDs       []uint32
	completeForgetsIDs     []uint32
}

// divideTypeStartParty is the DivideType byte (LuaSetDivideType 1)
// whose quests are party quests: the native divide type's own party
// test gates their offer and their counting on a party sharing
// experience and items.
const divideTypeStartParty uint8 = 1

/*
================
StartParty

Whether the quest is a party quest: the giver offers it only to a
member of a party sharing experience and items, and each kill and
gathering drop counts only while its holder stands in such a party.
No other divide type carries a start or counting condition - in the
native script only DivideType 1's test asks for the party, so a
holder of any other share mode counts alone exactly as the share
itself already provides.
================
*/
func (def *Definition) StartParty() bool {
	return def.DivideType == divideTypeStartParty
}

/*
================
windowKindByte

The CIFQuestReward kind byte (wire u10) this quest's record carries:
2 for the quests whose claim is the reward window - kind-2 quests and
selection quests (RewardChoices), whose completing NPC never settles -
and the definition's own kind otherwise.
================
*/
func (def *Definition) windowKindByte() uint8 {
	if len(def.RewardChoices) > 0 {
		return 2
	}
	return def.KindByte
}

/*
================
Definitions

Stable source order also owns the one-byte NPC choice order.
================
*/
type Definitions struct {
	ordered    []*Definition
	byCodename map[string]*Definition
	byRefID    map[uint32]*Definition
	// Primary media IDs of predecessors whose execution is not ported yet.
	// They are still valid persisted completion IDs, never invented quests.
	externalPrerequisites map[uint32]bool
}

// LoadDefinitions resolves the curated table against the shipped
// catalogs. FAIL LOUD contract (the DefaultSkillRows posture): with a
// PRESENT questdata catalog, any curated codename that does not resolve
// - in questdata, questcontentsdata, or (for collect objectives) the
// shipped itemdata - errors with the codename named; the caller must
// refuse rather than run a short table. An ABSENT catalog (no media in
// this checkout) returns an EMPTY definition set instead: the
// TextdataSkills degradation - the server boots, the quest plane
// refuses every id, and the load already warned loud.
/*
================
LoadDefinitions

Present catalogs must resolve every contract. An absent catalog admits no
quests; a partially resolved catalog is an error, never a shortened rule set.
================
*/
func LoadDefinitions(catalog *Catalog, items enterworld.ItemRefSource) (*Definitions, error) {
	defs := &Definitions{
		byCodename:            map[string]*Definition{},
		byRefID:               map[uint32]*Definition{},
		externalPrerequisites: map[uint32]bool{},
	}
	if catalog.Len() == 0 {
		return defs, nil
	}
	specs, err := catalogSpecs(catalog)
	if err != nil {
		return nil, err
	}
	for _, spec := range openQuestSpecs(specs, items) {
		if spec.DayOrNight > 2 || spec.PeriodStartLimit > 0 && spec.DayOrNight == 0 || spec.DayOrNight > 0 && len(spec.Stages) > 0 {
			return nil, fmt.Errorf("quest %s has unsupported calendar conditions", spec.Codename)
		}
		if spec.TimeLimitSeconds > 0 && (spec.TimeoutSymbol == "" || len(spec.Stages) > 0) {
			return nil, fmt.Errorf("quest %s timed lifecycle lacks an authored abort contract", spec.Codename)
		}
		if spec.MaxCompletions > 15 {
			return nil, fmt.Errorf("quest %s repeat limit exceeds native title capacity", spec.Codename)
		}
		// A new enum value needs an objective owner and lifecycle acceptance;
		// it must never inherit the no-counter talk fallback by accident.
		if spec.Objective != ObjectiveTalk && spec.Objective != ObjectiveCollect && spec.Objective != ObjectiveKill && spec.Objective != ObjectiveParallel && spec.Objective != ObjectiveDelivery && spec.Objective != ObjectiveCollectionTheme && spec.Objective != ObjectiveJobWar && spec.Objective != ObjectivePvpMatch && spec.Objective != ObjectivePlayerKill {
			return nil, fmt.Errorf("quest %s unsupported objective kind %d", spec.Codename, spec.Objective)
		}
		row, ok := catalog.QuestByCodename(spec.Codename)
		if !ok {
			return nil, fmt.Errorf("quest definitions: codename %s does not resolve in the shipped questdata (missing or renamed row - refusing to load a short table)", spec.Codename)
		}
		contents, ok := catalog.ContentsByCodename(spec.Codename)
		if !ok {
			return nil, fmt.Errorf("quest definitions: codename %s has no shipped questcontentsdata row - the wire contents symbol would be invented", spec.Codename)
		}
		if len(contents.ContentsSymbols) == 0 {
			return nil, fmt.Errorf("quest definitions: codename %s ships no SN_CON_* contents symbol - the wire contents node would be invented", spec.Codename)
		}
		caption := contents.ContentsSymbols[0]
		if spec.MissionSymbol != "" {
			if !catalog.ContentsTextShipped(spec.MissionSymbol) {
				return nil, fmt.Errorf("quest %s mission caption %s has no shipped text", spec.Codename, spec.MissionSymbol)
			}
			caption = spec.MissionSymbol
		}
		def := &Definition{
			QuestSpec:      spec,
			RefID:          row.ID,
			Level:          row.Level,
			ContentsSymbol: caption,
			GiveupWarnByte: contents.GiveupWarnByte,
			CountryByte:    contents.CountryByte,
			NextQuests:     contents.NextQuests,
			TitleSymbol:    row.TitleSymbol,
		}
		if spec.RewardExp < 0 || spec.RewardGold < 0 || spec.RewardSkillExp < 0 || spec.RewardSkillPoints < 0 || spec.RewardHonor < 0 {
			return nil, fmt.Errorf("quest %s negative reward", spec.Codename)
		}
		if err := validateHonorReward(spec); err != nil {
			return nil, err
		}
		if err := validateTempleAPReward(spec); err != nil {
			return nil, err
		}
		if spec.RewardHwanLevel > domain.HwanLevelMax {
			return nil, fmt.Errorf("quest %s Blue Berserk level %d exceeds the level table", spec.Codename, spec.RewardHwanLevel)
		}
		if spec.DeliveryNpcCodename != "" && (spec.Objective != ObjectiveCollect || spec.DeliveryPromptSymbol == "" || spec.InventoryFullSymbol == "") {
			return nil, fmt.Errorf("quest %s incomplete delivery contract", spec.Codename)
		}
		rewards := append([]RewardItemLead(nil), spec.RewardItems...)
		if err := validateOfferBranches(spec); err != nil {
			return nil, err
		}
		choices, err := resolveRewardChoices(spec, items)
		if err != nil {
			return nil, err
		}
		def.RewardChoices = choices
		for _, choice := range choices {
			rewards = append(rewards, choice.Items...)
		}
		for _, reward := range rewards {
			if reward.Count == 0 || reward.Count > 65535 || items == nil {
				return nil, fmt.Errorf("quest %s invalid reward item contract", spec.Codename)
			}
			if ref, ok := items.ItemRefByCodename(reward.ItemCodename); !ok || ref == nil {
				return nil, fmt.Errorf("quest %s unresolved reward %s", spec.Codename, reward.ItemCodename)
			}
		}
		if spec.Objective == ObjectiveCollect {
			if spec.CollectItemCodename == "" || spec.CollectCount == 0 {
				return nil, fmt.Errorf("quest definitions: codename %s declares a collect objective without an item codename and count", spec.Codename)
			}
			if items == nil {
				return nil, fmt.Errorf("quest definitions: codename %s needs the shipped itemdata to resolve %s, but no ItemRefSource is wired", spec.Codename, spec.CollectItemCodename)
			}
			ref, ok := items.ItemRefByCodename(spec.CollectItemCodename)
			if !ok || ref == nil {
				return nil, fmt.Errorf("quest definitions: codename %s collect item %s does not resolve in the shipped itemdata", spec.Codename, spec.CollectItemCodename)
			}
			def.CollectItemRefID = ref.RefObjID
		}
		if spec.Objective == ObjectiveCollectionTheme {
			// The native quest loader resolves the theme codename against its
			// reference table before it admits the quest (claim 1.4).
			if spec.CollectionThemeCodename == "" {
				return nil, fmt.Errorf("quest definitions: codename %s declares a Collection Book objective without its theme", spec.Codename)
			}
			if _, ok := collectionbook.ThemeByCodeName(spec.CollectionThemeCodename); !ok {
				return nil, fmt.Errorf("quest definitions: codename %s names the unknown Collection Book theme %q", spec.Codename, spec.CollectionThemeCodename)
			}
		}
		if spec.StartNpcCodename != "" {
			if def.TitleSymbol == "" || spec.OfferPromptSymbol == "" || spec.EndNpcCodename == "" || spec.CompletePromptSymbol == "" {
				return nil, fmt.Errorf("quest definitions: codename %s has an incomplete NPC-dialog contract", spec.Codename)
			}
		}
		if spec.TravelBlockMask & ^uint32(0x60000) != 0 {
			return nil, fmt.Errorf("quest %s unknown travel block bits", spec.Codename)
		}
		if err := validateKillRanks(spec); err != nil {
			return nil, err
		}
		if spec.Objective == ObjectiveKill && (spec.KillCount == 0 || len(spec.KillMonsterCodenames) == 0) {
			return nil, fmt.Errorf("quest definitions: %s has no kill target/count", spec.Codename)
		}
		if err := validatePlayerKillRule(spec); err != nil {
			return nil, err
		}
		if err := validateMonsterDrop(spec); err != nil {
			return nil, err
		}
		if spec.MonsterDrop != nil && spec.MonsterDrop.ItemCodename != "" {
			if items == nil {
				return nil, fmt.Errorf("quest %s requires a drop item catalog", spec.Codename)
			}
			if ref, exists := items.ItemRefByCodename(spec.MonsterDrop.ItemCodename); !exists || ref == nil {
				return nil, fmt.Errorf("quest %s has an unresolved tool drop", spec.Codename)
			}
		}
		if err := loadMissions(def, contents.ContentsSymbols, catalog.ContentsTextShipped, items); err != nil {
			return nil, err
		}
		if err := loadDelivery(def, items); err != nil {
			return nil, err
		}
		if err := validateDeliveryExtras(spec, items); err != nil {
			return nil, err
		}
		if err := validateChainItems(spec, items); err != nil {
			return nil, err
		}
		if err := validateHeldItemSpec(spec, items); err != nil {
			return nil, err
		}
		if err := loadStages(def, items); err != nil {
			return nil, err
		}

		if _, dup := defs.byCodename[spec.Codename]; dup {
			return nil, fmt.Errorf("quest definitions: codename %s is curated twice", spec.Codename)
		}
		defs.byCodename[spec.Codename] = def
		defs.byRefID[def.RefID] = def
		defs.ordered = append(defs.ordered, def)
	}
	for _, def := range defs.byCodename {
		if def.TurnInGold < 0 || def.TurnInGold > 0 && def.TurnInGoldShortSymbol == "" {
			return nil, fmt.Errorf("quest %s: a turn-in fee needs a positive amount and its shortage line", def.Codename)
		}
		if int(def.RewardInventorySlots) > int(domain.MaxInventorySize-domain.DefaultInventorySize) {
			return nil, fmt.Errorf("quest %s: %d inventory slots exceed any bag", def.Codename, def.RewardInventorySlots)
		}
		for _, code := range def.RequiredActiveQuests {
			parent, ok := defs.byCodename[code]
			if !ok {
				return nil, fmt.Errorf("quest %s requires unavailable active quest %s", def.Codename, code)
			}
			def.RequiredActiveQuestIDs = append(def.RequiredActiveQuestIDs, parent.RefID)
		}
		for _, code := range def.CompletedBy {
			predecessor, ok := defs.byCodename[code]
			if !ok {
				return nil, fmt.Errorf("quest %s is completed by unavailable quest %s", def.Codename, code)
			}
			def.CompletedByIDs = append(def.CompletedByIDs, predecessor.RefID)
		}
		for _, code := range def.RequiredQuests {
			parent, ok := catalog.QuestByCodename(code)
			if !ok {
				return nil, fmt.Errorf("quest %s requires unavailable predecessor %s", def.Codename, code)
			}
			def.RequiredQuestIDs = append(def.RequiredQuestIDs, parent.ID)
			if _, loaded := defs.byCodename[code]; !loaded {
				defs.externalPrerequisites[parent.ID] = true
			}
		}
		for _, code := range def.RequiredAnyQuests {
			parent, ok := catalog.QuestByCodename(code)
			if !ok {
				return nil, fmt.Errorf("quest %s requires unavailable predecessor %s", def.Codename, code)
			}
			def.RequiredAnyQuestIDs = append(def.RequiredAnyQuestIDs, parent.ID)
			if _, loaded := defs.byCodename[code]; !loaded {
				defs.externalPrerequisites[parent.ID] = true
			}
		}
		if err := loadEndedQuests(def, defs); err != nil {
			return nil, err
		}
	}
	if err := validateQuestChains(defs); err != nil {
		return nil, err
	}
	return defs, nil
}

/*
================
ByCodename

Resolve the version-stable key used by authored scripts.
================
*/
func (d *Definitions) ByCodename(codename string) (*Definition, bool) {
	def, ok := d.byCodename[codename]
	return def, ok
}

/*
================
ByRefID

Resolve the version-local reference carried by native requests.
================
*/
func (d *Definitions) ByRefID(refID uint32) (*Definition, bool) {
	def, ok := d.byRefID[refID]
	return def, ok
}

/*
================
Len
================
*/
func (d *Definitions) Len() int {
	return len(d.byCodename)
}

/*
================
All

Return a detached list in the source order used by NPC choices.
================
*/
func (d *Definitions) All() []*Definition {
	return append([]*Definition(nil), d.ordered...)
}
