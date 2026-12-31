/*
===========================================================================

buildQuestDataAsset.mjs - the questdata table as projected raw rows

Publish the questdata table as PROJECTED raw record rows plus the quest
text entries the rows reference: the native CGlobalDataManager boot loader
formats "%stextdata\questdata.txt" (fmt @0xc051c0) and hands the manifest
to the table dispatcher CGlobalDataManager_LoadTextDataFile(0xcec870, ..., kind=0x19, 0)
(@0x00723ac2); each line is parsed by CQuestData's CGlobalDataManager_ParseQuestData into the
record (GetData() = QuestReference_GetCodename = record+0x04) and inserted into the
data_cec870+0x3f0 by-id map (@0x007f458f) - gated on the payload+0x20
level byte <= 0x5a (@0x007f4552; a higher level deletes the record).

The CIFQuestSlotMain live-row draw (CIFQuest_ShowQuestContent) consumes exactly two
payload fields: the +0x24 title codename resolved through the 0xcec800
localized-text manager (CTextStringManager_GetTextByWString @0x005c40aa - seeded natively from
"%stextdata\textquest.txt" via CTextStringManager_LoadTextDataFile @0x00726de2) for the
"%s (%d/%d)" title, and the +0x20 level byte (CIFQuest_UpdateContentViewButton's content-button
level-delta art pick against g_pLocalCICPlayer+0x820). Values stay RAW
strings (tab-joined, in source order); the browser bridge
(bridge/ui/panes/questPlane.ts) decodes them in exactly one place, the
buildSkillDataAsset.mjs precedent.

VERSION 2 (the CIFQuestSlotSub detail expansion): the expanded sub-row
line (CIFQuest_ResolveContentsText @0x005c4941/0x005c48d2) resolves the WIRE-carried
SQuestContents+0x08 symbol (the 0x31ED flags&0x10 entries, SQuestContents_Deserialize)
through the SAME 0xcec800 manager - the server may reference ANY
textquest key, so the current v5 asset contains the FULL textquest table
(native loads the whole file at media boot, CTextStringManager_LoadTextDataFile @0x00726de2).

VERSION 3 (the CIFQuestReward content-view popup, pinned 2026-07-28):
the quest row's content button (id 13) routes its msgmap handler
CIFQuestReward_OnContentButton (registered @0x00bb4125) into the CIFQuestReward window
(interface registry id 0x26, created @0x0069b134 from the 0xce9c90
factory), and the populate CIFQuestReward_ArmButtons consumes TWO more questdata
payload symbols through the 0xcec800 manager: payload+0x40 (source col
6, the SN_PAY_* popup TITLE, @0x005c1ff3 onto child 0x11) and
payload+0x5c (source col 8, the SN_PAYCON_* popup BODY, @0x005c2026
onto the child 0x12 CIFPML). The current projection includes [6, 8].

The populate also caches payload+0xb1 (@0x005c20a2 -> window+0x378):
NOT a questdata column - the media-boot loader joins
textdata\questcontentsdata.txt onto the SAME records by codename
(CGlobalDataManager_LoadTextDataFile case 0x1a @0x007f4599: codename map find @0x007f463f,
record body parse CGlobalDataManager_ParseQuestContentsData @0x007f4660; the +0xb1 byte parse
@0x008113d9 reads contents column 4). The give-up button (CIFQuestReward_ConfirmReward
@0x005c247e) picks the confirm body by it: 0 -> "type" 0x64
(UIIT_MSG_QUEST_GIVEUP_WINDOW_1), nonzero -> 0x65 (..._WINDOW_2).
Ships as `giveupWarnBytes`, PARALLEL to `rows` (unjoined rows keep the
SQuestReference_Construct ctor zero).

VERSION 4 (the CIFQuestInfo level-up notify window, pinned 2026-07-28):
the guide-icon chain (CIFQuestInfo_Str_QuestInfoGuide @0x0069ccdb -> QuestReference_CountryAllowed walk ->
CGInterface_SetQuestInfoVisible window -> CIFQuestInfoGuide_Rebuild rebuild -> CIFQuestInfoGuide_InsertRow row ->
CIFQuestInfoGuideSlot_Populate slot populate) consumes TWO more questdata payload symbols
through the 0xcec800 manager: payload+0x78 (source col 9, the SN_NN_*
notify-NPC symbol, slot child id 4) and payload+0x94 (source col 10,
the SN_NC_* notify-condition symbol, slot child id 8). The current
projection includes [9, 10].

The walk (QuestReference_CountryAllowed) also gates on payload+0xb0 - NOT a questdata
column: the questcontentsdata.txt join (CGlobalDataManager_LoadTextDataFile case 0x1a) parses
contents column 2 into record+0xb4 = payload+0xb0 (@0x00810fdb, the
int parse right after the col-1 string skip; col 4 -> payload+0xb1
@0x008113d9 is the v3 giveupWarnBytes sibling). The byte is the
COUNTRY gate: 3 = both, else it must equal the local player's
refobj +0x9c country byte (@0x007e604e/@0x007e6061) - the check is
skipped entirely when playerLevel > 0x28 (@0x007e603e). Ships as
`countryBytes`, PARALLEL to `rows` (unjoined rows keep the ctor zero).

VERSION 5 (the enter-quest emission wave, 2026-07-29): the SQuestInfo_Deserialize
progress-sentinel fixup reads payload+0xc0 (record+0xc4) - the
CGlobalDataManager_ParseQuestContentsData @0x811439 CRT_Wtol byte parse of the token PAST the 8 name
columns (questcontentsdata "column 13"). The shipped v1.150 table
carries exactly 13 columns (0..12), so the trailing parse consumes no
authored token and EVERY row evaluates to 0 - shipped honestly as
`progressClearBytes` (parallel to `rows`) so the client's predicate
(questPlane QuestPlane_AccountClearsProgressSentinel) is a real data
lookup, not a hardcoded false. Computed from cols[13] when a future
table authors it.

VERSION 6 (quest reward choices, #3920): a selection quest's window
(the later client's CIFQuestReward) lists the reward row's values and
the pickable items; the player picks SelectionCnt before claiming.
Ships as `rewards`, keyed by quest id: {selectionCount, gold, exp,
skillPoints, skillExp, ap, choices:[{item, refId, count}]}. A quest whose
row sets IsCheckCountry adds the item's country (0 Chinese, 1 European) to
a choice only that country may pick. The data
is the checked-in SQL snapshot the server catalog generator reads
(scripts/data/quest/sql-rewards-source.json: refqusetreward SelectionCnt
and refquestrewarditems rows; forgotten-world-source.json: the same rows
of the Forgotten World quests) joined by codename; each choice's refId
resolves through the itemdata shards (column 1). Additive - format
version stays 5, as with the seasonal talk merge above.

VERSION 6 addendum (port-only, custom, #6167): the Daily Quest Managers'
daily quests ship a VALUES-ONLY block - selectionCount 0, no choices -
with an `honor` field (Activity Honor), and the row's `gold` and
`jobExp` when it pays some (a grade-scaled one, `jobExpPercent`, ships
0: its amount depends on the character, the reward text names it).
Their rows come from the
server's daily-quest table (apps/server/internal/game/quest/dailyquests/
daily-quests.json), the file the server and the content importer read
too; a daily the questdata table does not keep (no client root at build)
ships nothing. Selection blocks carry no `honor` (absent = 0). Format
version stays 5. The same dailies ship `hunts`, keyed by quest id: the
kill objective's monster codenames, so the quest list's world button
opens the map on their hunting ground (the world map guide's pick).

PINNED COLUMN MISS (the expansion audit, 2026-07-28): questdata.txt
has NO objective/description column the EXPANSION consumes -
CIFQuestSlotSub_ExpandDetail's text arrives on the wire (SQuestContents+0x08).

Pinned column contract (source column index -> native parse offset; the
table loader consumes column 0 "Service" before CGlobalDataManager_ParseQuestData runs):
  col  1 -> +0x04 quest id     (CTextParser_ReadInt @0x810680; the parse return and
                                the +0x3f0 map key)
  col  3 -> +0x24 level byte   (CTextParser_ReadInt @0x8106c9: payload+0x20, the
                                <= 0x5a keep gate and the CIFQuest_UpdateContentViewButton pick)
  col  5 -> +0x28 title symbol (RefData_AssignResourceStringW @0x8106f7: payload+0x24, the
                                SN_ codename CTextStringManager_GetTextByWString resolves; col 4 is
                                the loader-discarded Korean debug name)
  col  6 -> +0x44 pay title    (RefData_AssignResourceStringW @0x810725: payload+0x40, the
                                SN_PAY_* CIFQuestReward title symbol)
  col  8 -> +0x60 pay body     (RefData_AssignResourceStringW @0x810764: payload+0x5c, the
                                SN_PAYCON_* CIFQuestReward body symbol;
                                col 7 is loader-discarded)
  col  9 -> +0x7c notify npc   (RefData_AssignResourceStringW: payload+0x78, the SN_NN_*
                                CIFQuestInfo slot child-4 symbol)
  col 10 -> +0x98 notify cond  (RefData_AssignResourceStringW: payload+0x94, the SN_NC_*
                                CIFQuestInfo slot child-8 symbol)

Output: .generated/client-public/assets/data/questData.json
Fetched lazily by the quest plane when the mission scene mounts.

===========================================================================
*/

import fs from "node:fs";
import path from "node:path";
import { exportDataAsset } from "../shared/dataAssetExport.mjs";
import { TEXTDATA_FOLDER } from "../../lib/gameTree.mjs";
import {
	gameTextDataExists,
	listGameTextDataShards,
	readGameLocalizedTextDataRows,
	readGameTextDataRows
} from "../shared/textDataIo.mjs";
import { questGuideRecords } from "../shared/questGuideRecords.mjs";
import { completeGuideTitles } from "../shared/textResources.mjs";
import { completedEnglish, isPlaceholderText } from "../shared/englishCompletions.mjs";
import { configuredLevelCap } from "../shared/levelCap.mjs";

import { publicRoot } from "../world/paths.mjs";

const questDataPath = `${TEXTDATA_FOLDER}/questdata.txt`;
const questContentsDataPath = `${TEXTDATA_FOLDER}/questcontentsdata.txt`;
const textQuestPath = `${TEXTDATA_FOLDER}/textquest.txt`;
const textEventPath = `${TEXTDATA_FOLDER}/textevent.txt`;
const textDataNamePath = `${TEXTDATA_FOLDER}/textdataname.txt`;
const textHelpPath = `${TEXTDATA_FOLDER}/texthelp.txt`;
const guideDataPath = `${TEXTDATA_FOLDER}/gameguidedata.txt`;
// The checked-in SQL reward snapshot (scripts/data/quest): the same join
// source the server's compiled-quest generator reads (SelectionCnt and
// the choice items, VERSION 6 above).
const questSnapshotRoot = path.join( import.meta.dirname, "..", "..", "data", "quest" );
const sqlRewardsPath = path.join( questSnapshotRoot, "sql-rewards-source.json" );
// The Forgotten World quests' snapshot, whose quests carry their own row.
const forgottenWorldPath = path.join( questSnapshotRoot, "forgotten-world-source.json" );
// The server's daily-quest table (VERSION 6 addendum above).
// The marker categories' file (/assets/data/), beside questData.json.
export const QUEST_MARKER_CATEGORIES_FILE = "questMarkers.json";
const dailyQuestTablePath = path.join(
	import.meta.dirname,
	"..",
	"..",
	"..",
	"apps",
	"server",
	"internal",
	"game",
	"quest",
	"dailyquests",
	"daily-quests.json"
);
// itemdata columns: column 1 is the RefObjID the pick names, column 2
// the codename, column 5 the NameStrID (the buildMissionPresentationAsset
// .mjs shard read; column 4 is the loader-discarded placeholder).
const ITEMDATA_REF_OBJ_ID_COLUMN = 1;
// The daily table's reset periods (daily_quests.go dailyQuestPeriods,
// seasonal reserved); a row without one is a daily.
const DAILY_PERIODS = new Set( [ "daily", "weekly", "seasonal" ] );
const DEFAULT_DAILY_PERIOD = "daily";
const ITEMDATA_CODENAME_COLUMN = 2;
const ITEMDATA_NAME_STR_ID_COLUMN = 5;
// itemdata column 14: 0 Chinese, 1 European, 3 every character.
const ITEMDATA_COUNTRY_COLUMN = 14;
const COUNTRY_EVERY = 3;

// The projected source columns, in shipped order (see the contract above).
const PROJECTED_COLUMNS = [ 1, 3, 5, 6, 8, 9, 10 ];
// questdata.txt carries 11 columns; CGlobalDataManager_ParseQuestData reads through column 10.
const MIN_COLUMN_COUNT = 11;
// questdata.txt column 2: the codename the questcontentsdata join keys on
// (the CGlobalDataManager_LoadTextDataFile case-0x1a codename-map find @0x007f463f).
const QUEST_CODENAME_COLUMN = 2;
// questcontentsdata.txt column 0 is the codename (no Service prefix; the
// case-0x1a walker reads it @0x007f45d0); column 4 is the +0xb1 byte parse
// (@0x008113d9) - the give-up confirm variant flag.
const CONTENTS_CODENAME_COLUMN = 0;
const CONTENTS_GIVEUP_WARN_COLUMN = 4;
// questcontentsdata.txt column 2: the int parse right after the col-1
// string skip (CGlobalDataManager_ParseQuestContentsData @0x00810fdb) -> record+0xb4 = payload+0xb0, the
// QuestReference_CountryAllowed country gate byte (0/1/3 in the retail table).
const CONTENTS_COUNTRY_COLUMN = 2;
// questcontentsdata "column 13": the trailing byte parse (CGlobalDataManager_ParseQuestContentsData
// @0x811439 CRT_Wtol) -> record+0xc4 = payload+0xc0, the SQuestInfo_Deserialize
// progress-sentinel clear byte. The shipped table stops at column 12, so
// every retail row parses 0 (see the VERSION 5 banner note).
const CONTENTS_PROGRESS_CLEAR_COLUMN = 13;

/*
================
questMarkerCategories

Port-only, custom: the Experimental "Quest marker colours" option's
category per quest id, from the daily table's rows (the period the
server resets them by). A quest the table does not name is a normal
quest and is absent. The marker art reads it; the reset logic never
does, so the two are tested apart.
================
*/
export function questMarkerCategories( dailyRows ) {
	const categories = {};
	for ( const row of dailyRows ) {
		if ( row.road ) continue;
		const period = row.period ?? DEFAULT_DAILY_PERIOD;
		if ( !DAILY_PERIODS.has( period ) ) throw Error( `[questdata] ${row.id}: unknown period "${period}"` );
		categories[String( row.id )] = period;
	}
	return { format: "sro-quest-marker-categories", version: 1, categories };
}

/*
================
dailyRewardBlocks

The daily quests' values-only reward blocks, keyed by quest id, for
the kept quests (id, codename) a daily row names. A disabled row still
ships its block: the server decides whether it is offered.
================
*/
export function dailyRewardBlocks( keptQuests, dailyRows ) {
	const byCodename = new Map( dailyRows.map( ( row ) => [ row.codename, row ] ) );
	const blocks = {};
	for ( const kept of keptQuests ) {
		const row = byCodename.get( kept.codename );
		if ( !row ) {
			continue;
		}
		blocks[String( kept.id )] = {
			selectionCount: 0,
			gold: row.rewards.gold ?? 0,
			exp: row.rewards.exp ?? 0,
			skillPoints: row.rewards.skillPoints ?? 0,
			skillExp: row.rewards.skillExp ?? 0,
			ap: 0,
			// A grade-scaled job EXP (jobExpPercent) has no one amount to show.
			jobExp: row.rewards.jobExpPercent ? 0 : row.rewards.jobExp ?? 0,
			honor: row.rewards.honor ?? 0,
			choices: []
		};
	}
	return blocks;
}

/*
================
rewardChoice

One pickable item. With checksCountry the item of one country names it, and
the window offers it to that country only, as the server does
(quest/rewardchoice.go rewardChoiceOffered).
================
*/
function rewardChoice( codename, item, found, name, checksCountry ) {
	if ( !found ) {
		throw new Error( `[questdata] selection quest ${codename} choice ${item.item} has no itemdata row` );
	}
	if ( !name ) {
		throw new Error(
			`[questdata] selection quest ${codename} choice ${item.item} name ${found.nameStrId} has no textdataname row`
		);
	}
	return {
		item: item.item,
		refId: found.refId,
		count: item.count,
		name,
		...(checksCountry && found.country !== COUNTRY_EVERY ? { country: found.country } : {}),
		...(found.icon ? { icon: found.icon } : {})
	};
}

/*
================
selectionRewardRows

The reward rows of every quest whose reward the player picks, by codename.
The server refuses a claim without a pick, so a quest missing here could
never be claimed.
================
*/
export function selectionRewardRows() {
	const read = ( file ) => Object.entries( JSON.parse( fs.readFileSync( file, "utf8" ) ).quests ?? {} );
	const rows = [
		...read( sqlRewardsPath ),
		...read( forgottenWorldPath ).map( ( [codename, quest] ) => [ codename, quest.reward ] )
	];
	return new Map( rows.filter( ( [, row] ) => row?.selectionCount ) );
}

/*
================
selectionRewardBlock

A selection quest's reward block. The window names a choice by its item's
NameStrID resolved through the textdataname slice.
================
*/
export function selectionRewardBlock( codename, row, itemByCodename, names ) {
	const items = row.items ?? [];
	if ( items.some( ( item ) => item.choice !== 0 ) || items.length < 2 || row.selectionCount > items.length ) {
		throw new Error( `[questdata] selection quest ${codename} picks ${row.selectionCount} of ${items.length}` );
	}
	return {
		selectionCount: row.selectionCount,
		gold: row.gold ?? 0,
		exp: row.exp ?? 0,
		skillPoints: row.skillPoints ?? 0,
		skillExp: row.skillExp ?? 0,
		ap: row.ap ?? 0,
		// The later client's window lists a Job EXP row; no v1.150
		// reward row grants it (the snapshot has no such column).
		jobExp: 0,
		choices: items.map( ( item ) => {
			const found = itemByCodename.get( item.item );
			return rewardChoice( codename, item, found, names[found?.nameStrId] ?? "", row.checkCountry );
		} )
	};
}

/*
================
dailyHunts

The daily quests' kill objective monsters, keyed by quest id, for the
kept quests (id, codename) a daily row names.
================
*/
export function dailyHunts( keptQuests, dailyRows ) {
	const byCodename = new Map( dailyRows.map( ( row ) => [ row.codename, row ] ) );
	const hunts = {};
	for ( const kept of keptQuests ) {
		const monsters = byCodename.get( kept.codename )?.objective?.monsters;
		if ( !monsters?.length ) {
			continue;
		}
		hunts[String( kept.id )] = [ ...monsters ];
	}
	return hunts;
}

/*
================
buildQuestDataAsset

The guide publishes quests up to the shard's configured max level
(levelCap.mjs, the server's own vocabulary): the native 90 keeps the
v1.150 build's output unchanged; a higher max admits the rows above
90 when a variant build supplies them (#1749, #5013). One step of
the resource build; alone: pnpm task assets:step -- buildQuestDataAsset
================
*/
export function buildQuestDataAsset() {
	for (
		const requiredPath of [
			questDataPath,
			questContentsDataPath,
			textQuestPath,
			textEventPath,
			textHelpPath,
			guideDataPath
		]
	) {
		if ( !gameTextDataExists( requiredPath ) ) {
			throw new Error( `[questdata] required source missing: ${requiredPath}` );
		}
	}

	// The questcontentsdata join table (codename -> the column-4 byte the
	// CGlobalDataManager_ParseQuestContentsData parse stores at payload+0xb1 @0x008113d9, plus the column-2
	// byte it stores at payload+0xb0 @0x00810fdb). Duplicate codenames keep
	// the FIRST row (std::map insert semantics).
	const giveupWarnByCodename = new Map();
	const countryByCodename = new Map();
	const progressClearByCodename = new Map();
	for ( const cols of readGameTextDataRows( questContentsDataPath ) ) {
		const codename = cols[CONTENTS_CODENAME_COLUMN]?.trim();
		if ( !codename || giveupWarnByCodename.has( codename ) ) {
			continue;
		}
		giveupWarnByCodename.set(
			codename,
			Number.parseInt( cols[CONTENTS_GIVEUP_WARN_COLUMN] ?? "0", 10 ) & 0xff || 0
		);
		countryByCodename.set(
			codename,
			Number.parseInt( cols[CONTENTS_COUNTRY_COLUMN] ?? "0", 10 ) & 0xff || 0
		);
		progressClearByCodename.set(
			codename,
			Number.parseInt( cols[CONTENTS_PROGRESS_CLEAR_COLUMN] ?? "0", 10 ) & 0xff || 0
		);
	}

	const rows = [];
	const giveupWarnBytes = [];
	const countryBytes = [];
	const progressClearBytes = [];
	// The kept rows' (id, codename) pairs, parallel to `rows`: the VERSION 6
	// reward join keys on the codename and ships by id.
	const keptQuests = [];
	for ( const cols of readGameTextDataRows( questDataPath ) ) {
		// The table loader keeps Service==1 rows (CTextParser_ReadInt @0x7f44fd); short
		// rows would underrun the native parse.
		if ( cols.length < MIN_COLUMN_COUNT || cols[0].trim() !== "1" ) {
			continue;
		}
		rows.push( PROJECTED_COLUMNS.map( ( index ) => cols[index] ).join( "\t" ) );
		keptQuests.push( {
			id: Number.parseInt( cols[1] ?? "", 10 ),
			codename: cols[QUEST_CODENAME_COLUMN]?.trim() ?? ""
		} );
		// Unjoined rows keep the SQuestReference_Construct ctor zeroes at payload+0xb1/+0xb0/+0xc0.
		const codename = cols[QUEST_CODENAME_COLUMN]?.trim();
		giveupWarnBytes.push( giveupWarnByCodename.get( codename ) ?? 0 );
		countryBytes.push( countryByCodename.get( codename ) ?? 0 );
		progressClearBytes.push( progressClearByCodename.get( codename ) ?? 0 );
	}

	// The VERSION 6 reward blocks, keyed by quest id. A selection quest
	// the questdata table does not keep cannot open its window and is
	// skipped; one it keeps must resolve whole - an unresolved choice
	// item fails the build, as a missing seasonal talk row does above.
	const rewards = {};
	const hunts = {};
	{
		const selectionRows = selectionRewardRows();
		// The textdataname slice the choice names resolve through (the same
		// table the helmet merge below reads): key column 1, English column 8.
		const textDataNameEntries = {};
		for ( const cols of readGameLocalizedTextDataRows( textDataNamePath ) ) {
			const key = cols[1]?.trim();
			if ( key && !(key in textDataNameEntries) ) {
				textDataNameEntries[key] = (cols[8]?.trim() ?? "").replaceAll( "\\n", "\n" );
			}
		}
		let itemByCodename = null;
		for ( const kept of keptQuests ) {
			const row = selectionRows.get( kept.codename );
			if ( !row ) {
				continue;
			}
			if ( !Number.isSafeInteger( kept.id ) || kept.id <= 0 ) {
				throw new Error( `[questdata] selection quest ${kept.codename} has no quest id` );
			}
			if ( !itemByCodename ) {
				itemByCodename = new Map();
				for ( const shardName of listGameTextDataShards( TEXTDATA_FOLDER, /^itemdata.*\.txt$/i ) ) {
					for ( const cols of readGameTextDataRows( `${TEXTDATA_FOLDER}/${shardName}` ) ) {
						const codename = cols[ITEMDATA_CODENAME_COLUMN]?.trim() ?? "";
						const refId = Number.parseInt( cols[ITEMDATA_REF_OBJ_ID_COLUMN] ?? "", 10 );
						if (
							!codename.startsWith( "ITEM_" ) || !Number.isSafeInteger( refId ) || refId <= 0 ||
							itemByCodename.has( codename )
						) {
							continue;
						}
						// The icon is the row's .ddj (the mission builder's
						// scan), shipped as its native path under Media/icon,
						// the form the client's iconPath resolves.
						let icon;
						for ( const rawValue of cols ) {
							const value = rawValue.trim();
							if ( /\.ddj$/i.test( value ) ) {
								icon = value.replaceAll( "\\", "/" ).toLowerCase();
								break;
							}
						}
						itemByCodename.set( codename, {
							refId,
							nameStrId: cols[ITEMDATA_NAME_STR_ID_COLUMN]?.trim() ?? "",
							country: Number.parseInt( cols[ITEMDATA_COUNTRY_COLUMN] ?? "", 10 ),
							...(icon ? { icon } : {})
						} );
					}
				}
			}
			rewards[String( kept.id )] = selectionRewardBlock(
				kept.codename,
				row,
				itemByCodename,
				textDataNameEntries
			);
		}
		const dailyRows = JSON.parse( fs.readFileSync( dailyQuestTablePath, "utf8" ) ).quests ?? [];
		Object.assign( rewards, dailyRewardBlocks( keptQuests, dailyRows ) );
		Object.assign( hunts, dailyHunts( keptQuests, dailyRows ) );
	}

	// The FULL textquest table (version 2): key column 1, English column 8
	// (the buildTextCatalog column semantics - Korean defaults fill
	// authored gaps). The title chain resolves the questdata payload+0x24
	// codenames; the CIFQuestSlotSub expansion resolves the WIRE-carried
	// SQuestContents+0x08 symbols (CIFQuest_ResolveContentsText) - both against this one
	// manager slice, exactly the native CTextStringManager_LoadTextDataFile wholesale boot load.
	const textEntries = {};
	for ( const cols of readGameLocalizedTextDataRows( textQuestPath ) ) {
		const key = cols[1]?.trim();
		// Duplicate keys keep the FIRST row (the manager's std::map
		// insert-if-absent).
		if ( !key || key in textEntries ) {
			continue;
		}
		// Retail English, else the authored product completion
		// (englishCompletions.mjs; coverage-gated for every active row). Korean and
		// translator-note columns are never shown as English.
		const english = completedEnglish( "textquest.txt", cols );
		textEntries[key] = (isPlaceholderText( english ) ? "" : english).replaceAll( "\\n", "\n" );
	}

	// So-ok's seasonal talk rows live only in textevent.txt, which no
	// catalog reads: the Halloween Day rows (SN_TALK_QEV_CH_EVENT_KISAENG_
	// 071030_A..E) and the Christmas rows (..._071225_A..E, port-only
	// event, server action/christmas.go). Her talk option is composed by
	// the server, and the client renders whatever symbol the wire carries
	// through this one text map. Merge exactly those rows (additive,
	// format unchanged, version stays 5). Retail ships all ten in English;
	// A and C carry theirs in multi-line cells (a row-per-line read misses
	// them). A row whose English ever goes missing is skipped here and
	// fails the completeness check below instead of shipping blank.
	// textevent.txt is deliberately NOT added to ENGLISH_COMPLETION_FILES:
	// its other rows belong to events this build does not run, and the
	// coverage gate would demand translations for all of them.
	const SEASONAL_TALK_PREFIXES = [
		"SN_TALK_QEV_CH_EVENT_KISAENG_071030_",
		"SN_TALK_QEV_CH_EVENT_KISAENG_071225_"
	];
	// The winter event's So-ok talk (SN_TALK_QEV_SERVER_EVENT_QUEST_A..E)
	// is imported from the v1.696 client whenever the build has it
	// (scripts/content/winter_event_import.py, #4925): merged when present, and
	// then all five or none.
	const IMPORTED_TALK_PREFIXES = [ "SN_TALK_QEV_SERVER_EVENT_QUEST_" ];
	const talkPrefixes = [ ...SEASONAL_TALK_PREFIXES, ...IMPORTED_TALK_PREFIXES ];
	const seasonalTalkFound = new Set();
	for ( const cols of readGameLocalizedTextDataRows( textEventPath ) ) {
		const key = cols[1]?.trim();
		if ( !key || !talkPrefixes.some( ( prefix ) => key.startsWith( prefix ) ) || key in textEntries ) {
			continue;
		}
		const english = cols[8]?.trim() ?? "";
		if ( isPlaceholderText( english ) ) {
			continue;
		}
		textEntries[key] = english.replaceAll( "\\n", "\n" );
		seasonalTalkFound.add( key );
	}
	for ( const prefix of SEASONAL_TALK_PREFIXES ) {
		for ( const suffix of [ "A", "B", "C", "D", "E" ] ) {
			if ( !seasonalTalkFound.has( prefix + suffix ) ) {
				throw new Error( `[questdata] seasonal talk row ${prefix + suffix} missing from textevent.txt` );
			}
		}
	}
	for ( const prefix of IMPORTED_TALK_PREFIXES ) {
		const found = [ "A", "B", "C", "D", "E" ].filter( ( suffix ) => seasonalTalkFound.has( prefix + suffix ) );
		if ( found.length !== 0 && found.length !== 5 ) {
			throw new Error( `[questdata] imported talk rows ${prefix}A..E are incomplete in textevent.txt` );
		}
	}

	// The helmet rows So-ok sells by name carry the itemdata NameStrID of
	// the eight event helmets (SN_ITEM_ETC_E050526_*_EGHEAD, textdataname
	// .txt): the talk list renders those symbols through this same map.
	// Merge exactly those eight (additive, as above). Retail ships all
	// eight in English; a missing one fails the completeness check.
	const HALLOWEEN_HELMET_SYMBOLS = [
		"SN_ITEM_ETC_E050526_M_EGHEAD",
		"SN_ITEM_ETC_E050526_M_BLUE_EGHEAD",
		"SN_ITEM_ETC_E050526_M_RED_EGHEAD",
		"SN_ITEM_ETC_E050526_M_BLACK_EGHEAD",
		"SN_ITEM_ETC_E050526_W_EGHEAD",
		"SN_ITEM_ETC_E050526_W_BLUE_EGHEAD",
		"SN_ITEM_ETC_E050526_W_RED_EGHEAD",
		"SN_ITEM_ETC_E050526_W_BLACK_EGHEAD"
	];
	const halloweenHelmetWanted = new Set( HALLOWEEN_HELMET_SYMBOLS );
	const halloweenHelmetFound = new Set();
	for ( const cols of readGameLocalizedTextDataRows( textDataNamePath ) ) {
		const key = cols[1]?.trim();
		if ( !key || !halloweenHelmetWanted.has( key ) || key in textEntries ) {
			continue;
		}
		const english = cols[8]?.trim() ?? "";
		if ( isPlaceholderText( english ) ) {
			continue;
		}
		textEntries[key] = english.replaceAll( "\\n", "\n" );
		halloweenHelmetFound.add( key );
	}
	for ( const symbol of HALLOWEEN_HELMET_SYMBOLS ) {
		if ( !halloweenHelmetFound.has( symbol ) ) {
			throw new Error( `[questdata] Halloween helmet name ${symbol} missing from textdataname.txt` );
		}
	}

	// Native English/English lookup (797240/791F50): keep authored empty and
	// literal "0" cells. Column 3 contains translator notes, never UI fallback.
	const guideKeys = new Set(
		readGameTextDataRows( guideDataPath ).filter( r => r[0] === "1" && Number( r[1] ) >= 100000 ).flatMap(
			r => [ r[5], r[6] ]
		)
	);
	const guideTextEntries = {};
	for ( const file of [ textQuestPath, textHelpPath ] ) {
		for ( const fields of readGameLocalizedTextDataRows( file ) ) {
			const key = fields[1];
			if ( fields[0] !== "1" || !guideKeys.has( key ) || key in guideTextEntries ) {
				continue;
			}
			guideTextEntries[key] = completedEnglish( path.basename( file ), fields ).replaceAll( "\\n", "\n" );
		}
	}
	// Untranslated region-group titles ship as literal "0"/empty English cells
	// (verified in raw texthelp.txt); completed from the shared attested map.
	completeGuideTitles( guideTextEntries );
	const guideLevelCap = configuredLevelCap();
	const catalog = {
		sourcePaths: [
			questDataPath,
			questContentsDataPath,
			textQuestPath,
			textEventPath,
			textDataNamePath,
			textHelpPath,
			guideDataPath
		]
			.map( ( sourcePath ) => sourcePath ),
		format: "sro-questdata",
		version: 5,
		// Source column index per shipped tab-separated field (the contract in
		// the banner above; decode semantics live in questPlane.ts).
		columns: PROJECTED_COLUMNS,
		rows,
		// PARALLEL to `rows`: the questcontentsdata column-4 byte joined by
		// codename (payload+0xb1, the CIFQuestReward_ConfirmReward give-up confirm variant).
		giveupWarnBytes,
		// PARALLEL to `rows`: the questcontentsdata column-2 byte joined by
		// codename (payload+0xb0, the QuestReference_CountryAllowed country gate - 3 = both).
		countryBytes,
		// PARALLEL to `rows`: the questcontentsdata trailing byte joined by
		// codename (payload+0xc0, the SQuestInfo_Deserialize progress-sentinel clear -
		// all zeros in the shipped table, see the VERSION 5 banner note).
		progressClearBytes,
		// VERSION 6 (additive): the selection quests' reward blocks by quest
		// id (see the banner). Quests without one claim as before.
		rewards,
		// Additive (#6167): the dailies' kill objective monsters by quest id.
		hunts,
		// Additive guide projection: preserves the existing quest-journal schema.
		guideRecords: questGuideRecords(
			readGameTextDataRows( questDataPath ),
			readGameTextDataRows( questContentsDataPath ),
			guideLevelCap
		),
		// The level cap the guide records were cut at: a quest above it is
		// out of the guide by design (the Arabia quests, 121-130, on a cap-90
		// shard), and a reader checks that against this, not against its own
		// reading of SRO_MAX_LEVEL.
		guideLevelCap,
		guideTextEntries,
		textEntries
	};

	const { outPath } = exportDataAsset( { publicRoot, outputFileName: "questData.json", value: catalog } );
	exportDataAsset( {
		publicRoot,
		outputFileName: QUEST_MARKER_CATEGORIES_FILE,
		value: questMarkerCategories( JSON.parse( fs.readFileSync( dailyQuestTablePath, "utf8" ) ).quests ?? [] )
	} );

	console.log(
		`[questdata] wrote ${rows.length} projected rows (${Object.keys( textEntries ).length} text entries) -> ${
			path.relative( publicRoot, outPath )
		}`
	);
	return {
		written: true,
		rows: rows.length,
		textEntries: Object.keys( textEntries ).length,
		outPath
	};
}

// The resource build runs it; alone: pnpm task assets:step -- buildQuestDataAsset
