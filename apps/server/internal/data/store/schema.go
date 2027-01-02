/*
===========================================================================

schema.go - strict authority record versions and character decoding

A version identifies the retained value graph, not just SQL tables. Older
binaries must refuse new record fields instead of losing them on a write:
the version check refuses a newer store at boot, and a record's unknown
top-level fields survive the next write regardless (json.go, #3090).

===========================================================================
*/
package store

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"opensro.online/server/internal/domain"
)

var errIncompatibleSchema = errors.New("authority database schema is incompatible with this binary")

/*
================
isVersionMismatch
================
*/
func isVersionMismatch(err error) bool {
	return errors.Is(err, errIncompatibleSchema)
}

// CurrentVersion identifies the only authority-record schema this pre-release
// server accepts. Supported older databases are upgraded explicitly offline;
// production startup never rewrites them in place.
//
// Version 13 replaces world.dungeonMinimap's presentation prefix/label object
// with the semantic-only world.dungeonFloorIndex. The browser resolves all
// minimap presentation from its packed catalogue.
//
// Version 14 adds optional character fields (paramJobs, itemGroupCooldowns,
// timedSkillJobs, skillActionRecoveryUntilMs) and comes with table layout 5.
// Records decode strictly, so a schema 13 server cannot read a character that
// carries them; sro-authority-upgrade converts a schema 13 authority offline.
// Version 15 retains item-owned companions in player/warehouse/ground rows,
// including independent leases and summon generations. Table layout stays 5.
// The offline upgrader preserves schema 13 and 14 records and their backups.
// Version 16 adds the optional world of the recorded recall and death points
// (world.lastRecallPoint.world, world.lastDeathPoint.world): native keeps the
// GameWorldID beside each point, and the optional fortress-return cooldown
// (fortressReturnUntilMs). Table layout 6 adds the fortress and union tables; schema 15
// records convert unchanged.
// Version 17 retains trade-cargo owner aliases and personal weekly reward
// contributions, with the shard-wide reward pools in metadata. Layout stays 6;
// the preserving offline upgrade leaves existing records unchanged.
// Version 18 adds the optional ended-quest list (endedQuestIds, native quest
// state 5: the KT blacksmith fork and QNO_CA_THIEF_5's reply). It shipped
// first in a schema 17 server, so a schema 17 authority may already carry it;
// the offline upgrade accepts those records as they are and rewrites none.
// Version 19 adds the optional job reward (job.reward, _CharTrijob.Reward:
// the thief's or hunter's weekly outcome) and the job ranking snapshot in
// metadata. The offline upgrade rewrites no record.
// Version 20 adds the optional permanent stall decoration (stallDecoration,
// the ITEM_MALL_BOOTH_* item a character applied). The offline upgrade
// rewrites no record.
// Version 21 adds the fortress production rows (fortress_item_forges,
// layout 8: _SiegeFortressItemForge). The offline upgrade adds the empty
// table and makes each guild master the sole commander fortress role holder
// (guild_leader_role.go), the one record it rewrites.
// Version 22 adds the community site's optional character fields (port-only):
// publicHidden, the player's privacy choice, levelReachedAt, the time each
// milestone level was first reached, and lastLoginAtMs, the latest world entry. Layout 9 adds the unique_kills
// table. The offline upgrade adds the empty table and rewrites no record.
// Version 23 adds publicGearHidden, the player's "hide my gear" choice for
// the community site (port-only); the upgrade rewrites no record.
// Version 24 adds mostWanted, a suited player's job-kill streak (port-only,
// SRO_MOST_WANTED); the upgrade rewrites no record.
// Version 25 changes no record: layout 10 adds the economy_ledger table
// (port-only, economy_ledger.go), and the schema stamp is what makes a release
// run the offline upgrade that adds it (release_state.store_upgrade_required
// compares schemas only). The upgrade rewrites no record.
// Version 26 adds the optional guild founding time (foundedAtMs, native
// _Guild.FoundationDate), stamped at creation. Guilds founded earlier keep
// none and show as unknown; the upgrade rewrites no record.
// Version 27 adds the optional training-camp honor, evaluation, graduation
// and join fields plus character campDisbandedAtMs (native _TrainingCamp /
// _TrainingCampMember / _TrainingCampSubMentorHonorPoint). The upgrade
// rewrites no record.
// Version 28 adds opt-in companion training/treeVersion to both schema-27
// histories. The preserving upgrade never rewrites a character record.
// Version 29 adds the optional instance return anchor (world.instanceReturn):
// the packed world and pose a character returns to when an instanced world
// ends. The preserving upgrade never rewrites a character record.
// Version 30 adds the optional made time of a fortress structure
// (madeAtMs), stamped when an upgrade raises it, so its build minutes hold
// across a restart. Structures raised earlier have none; the upgrade
// rewrites no record.
// Version 31 adds optional sequential pet cast capacity, charges and recharge period.
// Existing cooldown deadlines and every saved record survive unchanged.
// Version 32 adds the optional item-break notice opt-in (domain.Character
// BreakNotice, #1738); every saved record survives unchanged.
// Version 33 adds the optional name-change scroll state (pendingRenameName,
// pendingRenameQueuedMs, lastRenameMs; port-only, #1689,
// SRO_NAME_CHANGE_SCROLL) and layout 11's name_reservations table. The
// offline upgrade adds the empty table and rewrites no record.
// Version 34 adds the optional Halloween daily box count (halloweenBoxDay,
// halloweenBoxCount; port-only, SRO_HALLOWEEN_EVENT). The offline upgrade
// rewrites no record.
// Version 35 adds the optional wanted-level lapse (mostWanted.expiresAtMs,
// port-only, #1849): the time a suited player's wanted level lapses.
// Streaks saved earlier carry none and lapse at their next level. The
// offline upgrade rewrites no record.
// Version 36 moves the Halloween daily box count to the account (the
// halloweenBoxes metadata plane, port-only, #2547): the cap counts per
// account, not per character. The character halloweenBoxDay/Count fields
// stay as the seed the account record is derived from at first load; the
// offline upgrade rewrites no record.
// Version 37 adds the optional time-online record (character online,
// port-only, #2675): the credited total and rolling UTC week the public
// boards rank by. Characters saved earlier carry none and start
// counting at their next login; the offline upgrade rewrites no record.
// Version 38 adds the Academy cumulated-buff state to camp members
// (buffValue, buffWindowStartMs, buffLive, reservedBuffs; #2270): the
// saved buff a student accumulates and the received rows it passes to
// the Guardian. Members saved earlier carry none of it and hold no
// buff; the offline upgrade rewrites no record.
// Version 39 changes no record: layout 12 adds the silk_history table
// (port-only, silkhistory.go), the movement record the Item Mall's silk
// history window lists (#2269). The upgrade rewrites no record.
// Version 40 replaces the wanted level's seven-day lapse with a per-day
// decay (mostWanted.nextDecayAtMs, port-only, #2721): every counted kill
// restamps it, and each day without one drops the level by one. The
// schema 35 expiresAtMs stays in the record as an unread seed, like the
// schema 36 Halloween counts. Streaks saved earlier carry no decay stamp
// and are stamped fresh at their first judging door, so no saved streak
// decays early. It also adds the optional forge-bound mark on item rows
// (forgeBound, port-only, #1980): an item a GM forged with /FORGE can
// never be traded, sold or handed to another character; rows saved
// earlier carry no mark and are unbound. The offline upgrade rewrites
// no record.
// Version 41 adds the Halloween Gourd box count to the account record
// (halloweenBoxes gourdCount, port-only, #2950): Gourd-kill boxes mint
// against their own daily cap, so ordinary grinding no longer starves
// a wave. Rows saved earlier carry no Gourd count and start at zero;
// the offline upgrade rewrites no record.
// Version 42 adds optional arena entry markers and its durable reward chest.
// Version 43 moves the survival arena's daily entry count to the account
// (the sookArenaAccounts metadata plane, port-only, #3322): the three
// entries a UTC day count per account, not per character. The character
// sookArenaDay/sookArenaEntries fields stay as the seed the account
// record is derived from at first load; the offline upgrade rewrites no
// record.
// Version 44 adds the optional per-recipient Raven's Refuge recovery deadline.
// The offline upgrade preserves all records; absent deadlines remain zero.
// Version 45 changes no record: layout 13 adds the trade_history table
// (port-only, trade_history.go), the record of each committed exchange and
// stall sale. The schema stamp is what makes a release run the offline
// upgrade that adds it; the upgrade rewrites no record.
// Version 46 adds the optional per-character Devil's Spirit token balance
// and its daily count (port-only, SRO_NASRUN, game/nasrun/tokens.go). The
// offline upgrade preserves all records; absent fields stay zero.
// Version 47 changes no record: layout 14 adds the AI caravan memory and
// route-heat tables (port-only, SRO_AI_CARAVANS, caravan_agents.go). The
// schema stamp is what makes a release run the offline upgrade that adds
// them; the upgrade rewrites no record.
// Version 48 adds the optional per-character SRO Macro settings (port-only,
// SRO_AUTO_MACRO, game/macro). The offline upgrade preserves all records;
// an absent macro record stays zero.
// Version 49 adds the optional per-character title id (titleId,
// later-native title system, #3502): the RefTitle id the name line
// prints through (game/title). Characters saved earlier carry none and
// wear no title; the offline upgrade rewrites no record.
// Version 50 changes no record: layout 15 adds the earned-silk wallet
// table and the silk-history split table (port-only, #4133). Every
// balance a wallet already holds stays granted silk; earned starts at
// zero. The offline upgrade rewrites no record.
// Version 51 adds the optional per-character failed-reinforcement
// announcement opt-out (plusFailOptOut, port-only, #3682): the #2852
// failure notice, which rode the schema 32 break-notice opt-in, is
// announced unless the character opted out on the account page or with
// "/plusfail off" in game. The offline upgrade rewrites no record; an
// absent field announces.
// Version 54 adds the optional rental expiry on item rows (the step
// skips 52-53: the field sits inside item rows an older binary strictly
// decodes, so it cannot ride the read window, #3093).
// (rentExpiresUnix, native _RentItemInfo, #4240): the unix second an
// Item Mall rental is deleted at world entry. Rows saved earlier carry
// none and are no rentals; the offline upgrade rewrites no record.
// Version 55 adds the optional per-character reverse return scroll
// saved location (reverseUserPoint, later-native v1.696, #3903): the
// point the scroll's user window enrolls and later moves to, the
// reverse-return twin of the world's recall and death points. It
// lives at the top level precisely so this step stays additive: a
// field nested in world is one the previous binary refuses on a
// rewrite (#3090). Characters saved earlier carry none and have no
// saved location; the offline upgrade rewrites no record.
// Version 58 adds the optional per-character inventory addition mark
// (inventoryAdditionUsed, later-native v1.696, #4240 part 3) and the
// account warehouse record's optional expansionUses count (two
// additions per account). The step skips 56-57 and is not additive:
// the warehouse count nests inside the guild record, whose storage an
// older binary strictly decodes, so it cannot ride the read window
// (#3090, as version 54 could not). Records saved earlier carry
// neither field and have used no addition; the offline upgrade
// rewrites no record.
// Version 59 changes no record: layout 16 adds beta_silk_progress, the
// hourly silk clock's uncredited time per account (port-only, #4429),
// so a GameWorld restart no longer drops an unfinished hour. An
// account without a row has earned nothing toward its next credit; the
// offline upgrade rewrites no record.
// Version 60 changes no record: layout 17 adds caravan_escort_days,
// the per-Hunter daily count of paid AI-trader escort rewards
// (port-only, #3704 slice 5), so the daily cap survives a restart. A
// Hunter without a row has been paid nothing that day; the offline
// upgrade rewrites no record.
// Version 61 adds optional top-level Magic Cube linked-storage carriers
// (cubeStorages on character and account_storage, storageCubeStorages on
// guild, and linkedStorage on ground_items; port-only, #3906). InventoryRow
// keeps LinkedStorage in memory only (json:"-") so no existing nested item
// array gains a key, keeping the step additive inside schema 60's read
// window (#3090). Records saved earlier carry none and are not cubes with
// contents; the offline upgrade rewrites no record.
// Version 62 adds optional top-level instanceGroupCooldowns (v1.188 Forgotten
// World entry): the offline upgrade preserves every existing record.
// Version 63 adds optional top-level collectionBook (the v1.188 Collection
// Book, #4898: theme ID -> registered-slot bitmask, a v1.188 port behind
// SRO_CAP110_TEMPLE; research/findings/forgotten-world-collection-book-v1188.md);
// the offline upgrade preserves every existing record.
// Version 64 adds the optional per-character Job War paid keys
// (jobWarPaid, port-only, SRO_JOB_WAR, game/action/jobwar.go): the keys
// of the event payouts already credited, written in the credit's own
// door. Characters saved earlier carry none and have been paid nothing;
// the offline upgrade rewrites no record. The same version carries the
// optional jobKept (the jobs withdrawn from under the Job War, kept for
// the return to their league, game/action/job.go).
// Version 65 changes no record: layout 18 adds the empty honor_balances,
// honor_ledger, honor_evaluations, honor_evaluation_runs,
// honor_week_archive and honor_state
// tables of Activity Honor (port-only, SRO_ACTIVITY_HONOR). A character
// without a balance row has earned no Activity Honor; the Academy's native honor
// points stay on the camp member rows. The offline upgrade rewrites no
// record.
// Version 66 adds optional top-level dailyCompletionDays (the real
// calendar day of a daily quest's last completion, #4933 slice 3): a
// character saved earlier carries none, which reads as a past day, so
// its daily quests reset at the next offer. The offline upgrade
// preserves every existing record.
// Version 67 adds optional top-level itemRefCooldowns (the COOLTIME clocks
// of group-0 items, kept per item reference, #5326): a character saved
// earlier carries none, so no group-0 item is cooling down. The offline
// upgrade preserves every existing record.
// Version 68 adds optional guild introduce (the v1.696 About Guild
// text, #3917): a guild saved earlier carries none, which reads as
// no About text. The offline upgrade preserves every existing record.
// Version 69 adds optional top-level ownedTitles (the later client's
// owned title list beside the worn titleId, #3502): a character saved
// earlier carries none and owns no title. The offline upgrade
// preserves every existing record.
// Version 70 adds optional top-level achievements (the later client's
// achievement progress and completions beside ownedTitles, #3502 slice
// C): a character saved earlier carries none and has earned nothing.
// The offline upgrade preserves every existing record.
// Version 73 adds optional activeQuests remainingSeconds (a timed
// quest's seconds left, #5740): a character saved earlier carries
// none, which the quest runtime resumes as the record's saved whole
// minutes (remainingMinutes) instead of reading the quest expired.
// The field nests inside the active-quest record, which a schema-70
// binary refuses inside its read window, so versions 71 and 72 are
// skipped: no older binary ever opens a version-73 store, and the
// offline upgrade (a maintenance release) preserves every record.
// Version 74 adds optional top-level bubbleGuideStateMask (the
// beginner bubble's seen-article record, #5735 slice 2): a character
// saved earlier carries none and has seen no bubble yet. The field sits
// at the top of the character record, so the step is additive and
// rides the schema-73 read window.
// Version 75 adds the fortress row's optional Cave of Discipline
// counter (createdDungeonCount and createdDungeonStampMs, #5726
// slice 2): a fortress saved earlier created no cave that day. The
// fields sit at the top of their own record, so the step is additive
// and rides the schema-74 read window.
// Version 78 removes the per-character Devil's Spirit token balance
// and daily count (nasrunTokens, nasrunTokenDay, nasrunTokenDayCount,
// #5860): the currency folded into Activity Honor and existing token
// balances were dropped, not converted (owner 2026-12-07). Records
// carrying the old keys still load (residues, json.go); the step is
// not additive because an older binary would silently resurrect the
// dropped balance, so versions 76 and 77 are skipped past the
// schema-75 read window, as version 73 skipped 71 and 72.
// Version 79 adds the fortress row's optional introduction (the
// holder guild's fortress introduction text, port-only,
// SRO_FORT_INTRODUCTION, #5341): a fortress saved earlier has no
// introduction written. The field sits at the top of its own record,
// so the step is additive and rides the schema-78 read window.
// Version 80 adds the optional seal pity luck-debt counters (domain
// .Character SealPity, port-only, SRO_SEAL_PITY, #1690); every saved
// record survives unchanged. The field sits at the top of its own
// record, so the step is additive.
// Version 81 adds the optional top-level independent macro gear bindings.
// Version 84 adds the optional characterBound item mark (domain
// .InventoryRow CharacterBound, port-only, custom; the wave 1 Earn,
// Don't Buy rework). Every saved row reads as unbound, but the key nests
// in every item row, which the schema-81 binary refuses (json.go keeps
// only top-level unknown fields), so it skips that read window: 82 and
// 83 are never written, as 71-72 before step 73.
// Version 85 adds the optional skin change record (domain.Character
// SexChangedUnix, SexChanges and StarterSkinScrolls, port-only, custom;
// wave 1 slice 5, SRO_SKIN_CHANGE_RULES); every saved record survives
// unchanged. The fields sit at the top of their record, so the step is
// additive and rides the schema-84 read window.
// Version 88 adds the optional Fellow loadout (domain.CharacterCOS
// Fellow: worn gear, readied skills, reuse and stored skill EXP;
// later-native v1.696 behind SRO_FELLOW_LOADOUT, #4797/#4798). Every saved
// companion reads with no loadout, but the key nests in every item row's
// summon record, which the schema-85 binary refuses (json.go keeps only
// top-level unknown fields), so it skips that read window: 86 and 87 are
// never written, as 82-83 before step 84.
// Version 89 stores optional mall renewal timestamps and the warehouse
// discount receipt at the top level of the personal storage record.
// Old accounts start with no receipts. Guild storage stays unchanged.
// Version 90 adds the optional winter event start timestamp and delivered
// gift count at character top level. Older records start at zero progress.
// Versions 91 and 92 skip the read window of schema 90. Version 93
// records ownership on nested inventory rows. Old saves have neither mark.
// Schema 96 adds rewardSale inside inventory rows. Skip the schema 93
// read window so an older server cannot discard sale rights on save.
// Version 97 adds optional account delivery progress to each trade pool.
// Version 98 adds the optional top-level tradeDelivery run (domain
// .Character TradeDelivery, port-only, custom, SRO_SERVER_MISSIONS: the
// Trade Festival's trade run). Every saved record reads with no run; the
// field sits at the top of its record, so the step is additive.
// Version 101 adds the optional sockets of an item (domain.InventoryRow
// and GroundItemRecord Sockets; later-native, SRO_SOCKET_ALCHEMY, #3911).
// Every saved item reads with none, but the key nests in every item row,
// so it skips the schema-98 read window: 99 and 100 are never written.
// Version 104 adds the optional skill a filled socket lends (domain
// .ItemSocket Skill, #3911). It nests in the same rows, so 102 and 103 are
// never written either. 101 was never released.
// Version 105 adds the optional top-level heldRewards (domain.Character
// HeldRewards, port-only, custom): match rewards that wait for bag room.
// Every saved record reads with none; the field sits at the top of its
// record, so the step is additive.
// Version 106 adds the optional top-level dailyEarned (domain.Character
// DailyEarned, port-only, custom): the day's match reward counts. Additive
// for the same reasons.
// Version 107 adds the optional top-level learnedRecipes (domain.Character
// LearnedRecipes, later-native, SRO_CRAFTING, #4575). Additive for the same
// reasons.
// Version 108 adds the optional top-level jobGear (domain.Character JobGear,
// later-native, SRO_JOB_EQUIPMENT, #4575). Additive for the same reasons.
// Version 109 adds the optional top-level craftWaits (domain.Character
// CraftWaits, later-native, SRO_FORTRESS_SIEGE_ENGINES, #4982). Additive for
// the same reasons.
// Version 112 skips the two-version read window for nested fields and adds optional ownership, voyage, dock and mooring fields.
// An absent voyage leaves existing characters ashore.
const CurrentVersion = 112

/*
================
storeStep

One schema step's class in the version log above (#3092, part 3 of
#3082). A step is additive when it only adds record fields, list
entries, tables or meta rows; changes no existing field's meaning,
width or units; old records decode to the same values (absent = zero);
and its offline upgrade rewrites no existing row. Only an additive
step may land inside a live release's read window; a non-additive one
skips the versions past it, so no older binary ever opens it
(store_steps_test.go holds both rules against the frozen field lists).
When in doubt a step is not additive: that costs a maintenance
release, never saved data.
================
*/
type storeStep struct {
	additive bool
	// why is the version log's reason for the class, in one line.
	why string
	// minLayout and maxLayout are the table layouts a store stamped
	// with this version may hold, both ends inclusive: the window the
	// offline upgrade (authority_upgrade.go) validates it at. The low
	// end is the layout its binary ran at (git history of
	// CurrentVersion and CurrentLayoutVersion); the wider low ends of
	// 16 through 29 are the legacy lab stores that ran those schemas
	// at older layouts. From 25 on the high end is the current layout:
	// a store a newer binary created and stamped down holds the newer
	// tables empty, which the upgrade's residue guard accepts.
	minLayout int
	maxLayout int
}

// storeSteps holds every schema version from UpgradeFromVersion to
// CurrentVersion: the class of the step that made it and the layouts a
// store at it may hold. A new version adds its entry here with its log
// line. Columns: additive, why, minLayout, maxLayout.
var storeSteps = map[int]storeStep{
	13: {false, "replaces world.dungeonMinimap with world.dungeonFloorIndex", 4, 4},
	14: {true, "optional character fields; layout 5 adds the mall and warehouse tables", 5, 5},
	15: {true, "item-owned companions in item rows; records preserved", 5, 5},
	16: {true, "optional recall/death point worlds and fortress-return cooldown; layout 6 adds tables", 5, 7},
	17: {true, "trade-cargo aliases, weekly contributions and the reward pool meta row", 5, 7},
	18: {true, "optional endedQuestIds", 5, 7},
	19: {true, "optional job.reward and the job ranking meta row", 5, 7},
	20: {true, "optional stallDecoration", 5, 7},
	21: {false, "the upgrade rewrites guild members: the master becomes the sole commander", 5, 8},
	22: {true, "optional community site fields; layout 9 adds unique_kills", 5, 9},
	23: {true, "optional publicGearHidden", 5, 9},
	24: {true, "optional mostWanted", 5, 9},
	25: {true, "no record change; layout 10 adds economy_ledger", 5, 20},
	26: {true, "optional guild foundedAtMs", 5, 20},
	27: {true, "optional training-camp honor fields and campDisbandedAtMs", 5, 20},
	28: {true, "optional companion training and treeVersion", 5, 20},
	29: {true, "optional world.instanceReturn", 5, 20},
	30: {true, "optional fortress structure madeAtMs", 10, 20},
	31: {true, "optional pet cast capacity, charges and recharge period", 10, 20},
	32: {true, "optional breakNotice", 10, 20},
	33: {true, "optional name-change scroll state; layout 11 adds name_reservations", 11, 20},
	34: {true, "optional per-character Halloween box count", 11, 20},
	35: {true, "optional mostWanted.expiresAtMs", 11, 20},
	36: {false, "the Halloween count moves to the account plane: the character count becomes a seed, so an older binary would count against it", 11, 20},
	37: {true, "optional time-online record", 11, 20},
	38: {true, "optional Academy cumulated-buff fields on camp members", 11, 20},
	39: {true, "no record change; layout 12 adds silk_history", 12, 20},
	40: {true, "optional mostWanted.nextDecayAtMs and item forgeBound; expiresAtMs stays as an unread seed", 12, 20},
	41: {true, "optional account gourdCount", 12, 20},
	42: {true, "optional arena entry markers and reward chest", 12, 20},
	43: {false, "the survival arena count moves to the account plane: the character count becomes a seed, so an older binary would count against it", 12, 20},
	// 44 to 67 are no longer the current schema: each low end is the
	// layout it ran at, and its high end follows the current layout
	// (layouts 25 and up always end at the current one). The current
	// schema takes the wide low end (5) so role repair can run on a
	// store at any older layout (upgrade_tables_test.go).
	44:  {true, "optional top-level ravenRefugeReadyAtMs recovery deadline", 12, 20},
	45:  {true, "no record change; layout 13 adds trade_history", 13, 20},
	46:  {true, "optional per-character Nasrun token balance and daily count", 13, 20},
	47:  {true, "no record change; layout 14 adds the AI caravan tables", 14, 20},
	48:  {true, "optional per-character SRO Macro settings", 14, 20},
	49:  {true, "optional per-character titleId (later-native titles, #3502)", 14, 20},
	50:  {true, "optional per-item earnedBought (#4133); layout 15 adds the earned-silk wallet and silk-history split tables", 15, 20},
	51:  {true, "optional per-character plusFailOptOut (failed-reinforcement announcement opt-out, #3682)", 15, 20},
	54:  {false, "optional per-item rentExpiresUnix (native _RentItemInfo, #4240)", 15, 20},
	55:  {true, "optional per-character reverseUserPoint (reverse return scroll saved location, #3903)", 15, 20},
	58:  {false, "optional per-character inventoryAdditionUsed and account expansionUses (later capacity addition items, #4240); the warehouse count nests in the guild record", 15, 20},
	59:  {true, "no record change; layout 16 adds beta_silk_progress (the hourly silk clock, #4429)", 16, 20},
	60:  {true, "no record change; layout 17 adds caravan_escort_days (the AI caravan daily escort cap, #3704 slice 5)", 17, 20},
	61:  {true, "optional top-level Magic Cube linked storage (cubeStorages / storageCubeStorages / linkedStorage, #3906)", 17, 20},
	62:  {true, "optional top-level instanceGroupCooldowns (Forgotten World re-entry)", 17, 20},
	63:  {true, "optional top-level collectionBook (Forgotten World Collection Book)", 17, 20},
	64:  {true, "optional per-character jobWarPaid (port-only, SRO_JOB_WAR)", 17, 20},
	65:  {true, "no record change; layout 18 adds Activity Honor balance, ledger, evaluation, week-archive and state tables (port-only, SRO_ACTIVITY_HONOR)", 18, 20},
	66:  {true, "optional top-level dailyCompletionDays (daily quest reset, #4933)", 19, 20},
	67:  {true, "optional top-level itemRefCooldowns (group-0 item cooldowns per item reference, #5326)", 20, 20},
	68:  {true, "optional guild introduce (About Guild text, #3917)", 20, 20},
	69:  {true, "optional top-level ownedTitles (owned title list beside titleId, #3502)", 20, 20},
	70:  {true, "optional top-level achievements (achievement progress and completions, #3502)", 20, 20},
	73:  {false, "optional activeQuests remainingSeconds (timed quest countdown, #5740); nested in the quest record, so it skips the schema-70 read window", 20, 20},
	74:  {true, "optional top-level bubbleGuideStateMask (beginner bubble seen articles, #5735 slice 2)", 20, 20},
	75:  {true, "optional fortress createdDungeonCount and createdDungeonStampMs (Cave of Discipline, #5726)", 20, 20},
	78:  {false, "removes the per-character Nasrun token balance and daily count (#5860 fold into Activity Honor); older binaries must not reopen a store whose balances were dropped, so 76 and 77 are skipped", 20, 20},
	79:  {true, "optional fortress introduction (port-only, SRO_FORT_INTRODUCTION, #5341)", 20, 20},
	80:  {true, "optional seal pity luck-debt counters (port-only, SRO_SEAL_PITY, #1690)", 20, 20},
	81:  {true, "optional macroGearRefs for independent Auto-Skills loadouts", 20, 20},
	84:  {false, "optional characterBound item mark (port-only, wave 1 rework); nested in every item row, so it skips the schema-81 read window", 20, 20},
	85:  {true, "optional top-level skin change record (port-only, SRO_SKIN_CHANGE_RULES, wave 1)", 20, 20},
	88:  {false, "optional Fellow loadout (later-native v1.696, SRO_FELLOW_LOADOUT, #4797); nested in every item row's summon, so it skips the schema-85 read window", 20, 20},
	89:  {true, "optional account mall receipts and first warehouse discount", 20, 20},
	90:  {true, "optional character winter window and So-ok gift counter", 20, 20},
	93:  {false, "warehouse owner and gold purchase marks nest in inventory rows throughout the store", 20, 20},
	96:  {false, "reward sale rights nest in inventory rows throughout the store", 20, 20},
	97:  {true, "optional top-level account cargo receipts and delivery progress", 20, 20},
	98:  {true, "optional top-level tradeDelivery run (port-only, SRO_SERVER_MISSIONS Trade Festival)", 20, 20},
	101: {false, "optional item sockets (later-native, SRO_SOCKET_ALCHEMY, #3911); nested in every item row, so it skips the schema-98 read window", 20, 20},
	104: {false, "optional skill of a filled item socket (later-native, SRO_SOCKET_ALCHEMY, #3911); nested in every item row, so it skips the schema-101 read window", 20, 20},
	105: {true, "optional top-level heldRewards (match rewards that wait for bag room, port-only)", 20, 20},
	106: {true, "optional top-level dailyEarned (the day's match reward counts, port-only)", 20, 20},
	107: {true, "optional top-level learnedRecipes (crafting recipes an NPC taught, later-native, SRO_CRAFTING, #4575)", 20, 20},
	108: {true, "optional top-level jobGear (the job gear a character wears, later-native, SRO_JOB_EQUIPMENT, #4575)", 20, 20},
	109: {true, "optional top-level craftWaits (recipes that wait before they can be crafted again, later-native, SRO_FORTRESS_SIEGE_ENGINES, #4982)", 20, 20},
	112: {false, "nested ferry fields in character.world cannot be read by schema 109", 5, 20},
}

/*
================
SkillSeedFunc

SkillSeedFunc resolves the current racial base-skill set while preserving
any already learned skill identifiers.
================
*/
type SkillSeedFunc func(raceKey string, learned []uint32) ([]uint32, error)

/*
================
Meta

Meta carries persisted counters that are not owned by an individual
gameplay record.
================
*/
type Meta struct {
	GidCounter   uint32                            `json:"gidCounter"`
	NextCharID   map[string]int64                  `json:"nextCharId,omitempty"`
	NextGuildID  map[string]int64                  `json:"nextGuildId,omitempty"`
	TradeRewards map[string]domain.TradeRewardPool `json:"tradeRewards,omitempty"`
	JobRankings  map[string]domain.JobRankings     `json:"jobRankings,omitempty"`
	// HalloweenBoxes is the per-account daily box count (#2547), keyed
	// by account id. Records are pointers: a settlement mutates the one
	// record inside its door and the commit stages it, exactly like a
	// character record.
	HalloweenBoxes map[string]*domain.HalloweenBoxAccount `json:"halloweenBoxes,omitempty"`
	// SookArenaAccounts is the per-account survival arena daily entry
	// count (#3322), keyed by account id, with HalloweenBoxes' pointer
	// discipline: the entry mutates the one record inside its door.
	SookArenaAccounts map[string]*domain.SookArenaAccount `json:"sookArenaAccounts,omitempty"`
	// WinterMissions is each division's winter Server Mission rows
	// (wintermissions.go).
	WinterMissions map[string]domain.WinterMissions `json:"winterMissions,omitempty"`
	// ServerMissions is each division's Server Mission Engine record
	// (servermissions.go; port-only, SRO_SERVER_MISSIONS).
	ServerMissions map[string]domain.ServerMissionPlane `json:"serverMissions,omitempty"`
	// TempleReputation is each division's Egypt temple area-point
	// totals (temple_reputation.go; port-only, SRO_PHARAOH_TEMPLE).
	TempleReputation map[string]domain.TempleReputation `json:"templeReputation,omitempty"`
	// ItemRecords is the persistent item identity counter (port-only,
	// SRO_SERVER_MISSIONS; itemrecords.go).
	ItemRecords domain.ItemRecordCounter `json:"itemRecords,omitempty"`
}

// retiredCharacterFields are v13 record keys no current field owns. Records
// written before the item-based loadout carry them, as does anything a
// rolled-back release writes; both still read as schema 13, so no version
// bump or rollback hazard is involved. Only an EMPTY value is dropped (all
// 18 live characters held [] on 2026-09-29): a populated one would be data
// this binary cannot represent, and fails the load instead.
var retiredCharacterFields = []string{"dressSetKeys", "weaponSetKeys"}

/*
================
stripRetiredCharacterFields

A record that names no retired key is returned as it is, without the
field-map parse: almost every record at boot. The byte test only rules a
key out (records are json.Marshal output, which never escapes a letter
of a key); a match (a key, or the same text inside a value) takes the
parse, which decides.
================
*/
func stripRetiredCharacterFields(raw json.RawMessage) (json.RawMessage, error) {
	if !namesRetiredCharacterField(raw) {
		return raw, nil
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return nil, err
	}
	stripped := false
	for _, name := range retiredCharacterFields {
		value, ok := fields[name]
		if !ok {
			continue
		}
		var values []string
		if err := json.Unmarshal(value, &values); err != nil || len(values) != 0 {
			return nil, fmt.Errorf("retired character field %q holds data: %s", name, value)
		}
		delete(fields, name)
		stripped = true
	}
	if !stripped {
		return raw, nil
	}
	return json.Marshal(fields)
}

/*
================
namesRetiredCharacterField
================
*/
func namesRetiredCharacterField(raw json.RawMessage) bool {
	for _, name := range retiredCharacterFields {
		if bytes.Contains(raw, []byte(`"`+name+`"`)) {
			return true
		}
	}
	return false
}

/*
================
decodeCharacterStrict

Refuses ownerless records and unknown fields below the top level. The
record's unknown top-level fields are returned for the store to write
back (json.go, #3090): a current-schema load must never silently
discard data on its next commit.
================
*/
func decodeCharacterStrict(raw json.RawMessage) (*domain.Character, unknownFields, error) {
	raw, err := stripRetiredCharacterFields(raw)
	if err != nil {
		return nil, "", err
	}
	character := &domain.Character{}
	unknown, err := decodeRecordFields(raw, character)
	if err != nil {
		return nil, "", err
	}
	if strings.TrimSpace(character.AccountID) == "" {
		return nil, "", fmt.Errorf("character %q has no accountId; account ownership is mandatory in schema v%d", character.Name, CurrentVersion)
	}
	unpackCharacterCubeStorages(character)
	return character, unknown, nil
}
