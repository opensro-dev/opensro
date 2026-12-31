import type { QuestRecord, QuestProgressEvent } from "@/engine/contracts/gameplay";
import type { UiQuad } from "@/engine/contracts/ui";

// 5C4870/5C4980: objective state belongs to the contents node, never the
// parent quest's U10 (reward-window action). Keep both text children in sync.
// Do not extend the format grammar or interpret new fields without native
// evidence. No quest IDs or asset list here.
export function questObjectivePresentation(
	content: QuestRecord["contents"][number],
	entries: Readonly<Record<string, string>>
) {
	const format = entries[content.description] ?? "";
	let index = 0;
	const description = content.objectiveSentinel || content.objectiveValues.length === 0 ?
		format :
		format.replace(
			/%d/g,
			token => index < content.objectiveValues.length ? String( content.objectiveValues[index++]! | 0 ) : token
		);
	const complete = content.kind === 0 || content.kind === 2;
	const color: UiQuad["color"] = complete ? [ 1, 156 / 255, 104 / 255, 1 ] : [ 239 / 255, 218 / 255, 164 / 255, 1 ];
	return { description, statusKey: complete ? "UIIT_STT_QUEST_END" : "UIIT_STT_QUEST_ING", color };
}

// 5C4AD0 compares rendered strings, not raw counters or the parent U10.
export function questProgressText(
	event: QuestProgressEvent,
	entries: Readonly<Record<string, string>>
): string | null {
	const content = event.after;
	if ( content.kind === 0 ) return null;
	const count = content.objectiveSentinel ? 0 : content.objectiveValues.length;
	if ( count !== 1 && !content.description.startsWith( "CON_QTUTORIAL_EU" ) ) return null;
	const next = questObjectivePresentation( content, entries ).description;
	return next && next !== questObjectivePresentation( event.before, entries ).description ? next : null;
}

// One reward choice the window lists: the item codename, the RefObjID
// the pick names, its count, and the display name/icon the build resolved
// (buildQuestDataAsset VERSION 6).
export interface QuestRewardChoice {
	readonly item: string;
	readonly refId: number;
	readonly count: number;
	readonly name: string;
	readonly icon?: string;
	// The one country that may pick it (0 Chinese, 1 European); absent for all.
	readonly country?: number;
}

// A quest's reward block (buildQuestDataAsset VERSION 6): the values the
// window lists and the pickable choices. A selection quest picks
// selectionCount of its choices; a daily quest's values-only block
// (port-only, custom, #6167) has selectionCount 0, no choices, and may
// list Activity Honor. Absent for every other quest.
export interface QuestReward {
	readonly selectionCount: number;
	readonly gold: number;
	readonly exp: number;
	readonly skillPoints: number;
	readonly skillExp: number;
	readonly ap: number;
	readonly jobExp: number;
	readonly honor?: number;
	readonly choices: readonly QuestRewardChoice[];
}

// The honor row's label key (port-only, custom, #6167): the v1.150
// system-text catalogue has no reward-window honor row, so the HUD copy
// carries the text (ui.ts hudCopy).
export const QUEST_REWARD_HONOR_KEY = "UIIT_PORT_QUESTREWARD_HONOR";

/*
================
questRewardValueRows

The value rows the reward window lists, two per line: the six native
rows, then Activity Honor when the block pays some and the shard runs
Activity Honor (without it the server pays no honor, #6167). A
values-only block (a daily, port-only, custom) lists only the rows it
pays; a native pick keeps all six as the window authors them.
================
*/
export function questRewardValueRows(
	reward: QuestReward,
	activityHonor: boolean
): readonly (readonly [string, number])[] {
	const rows: (readonly [string, number])[] = [
		[ "UIIT_STT_QUESTREWARD_GOLD", reward.gold ],
		[ "UIIT_STT_QUESTREWARD_EXP", reward.exp ],
		[ "UIIT_STT_QUESTREWARD_SP", reward.skillPoints ],
		[ "UIIT_STT_QUESTREWARD_SPEXP", reward.skillExp ],
		[ "UIIT_STT_QUESTREWARD_AP", reward.ap ],
		[ "UIIT_STT_QUESTREWARD_JOBEXP", reward.jobExp ]
	];
	if ( activityHonor && (reward.honor ?? 0) > 0 ) rows.push( [ QUEST_REWARD_HONOR_KEY, reward.honor! ] );
	return rewardNeedsPick( reward ) ? rows : rows.filter( ( [, value] ) => value !== 0 );
}

/*
================
rewardNeedsPick

A values-only block claims at once; a selection block opens the pick.
================
*/
export function rewardNeedsPick( reward: QuestReward ): boolean {
	return reward.selectionCount > 0;
}

/*
================
offeredReward

The block with the choices a character of this country may pick, the server's
own rule (quest/rewardchoice.go rewardChoiceOffered).
================
*/
export function offeredReward( reward: QuestReward | undefined, country: number | undefined ): QuestReward | undefined {
	if ( !reward || country === undefined ) return reward;
	return {
		...reward,
		choices: reward.choices.filter( choice => choice.country === undefined || choice.country === country )
	};
}

// CQuestData projection consumed by 5C3F90 and 5C1FA0. The quest text
// manager owns these symbols; textdataname is a different catalog.
// notify/condition/country are the projection the level-up QuestInfo
// window consumes (buildQuestDataAsset v4: source cols 9/10 and the
// countryBytes join); the reward window never reads them.
export interface QuestPresentation {
	readonly records: Readonly<
		Record<
			number,
			{
				readonly level: number;
				// The title's text key, which an NPC's quest row carries.
				readonly titleKey: string;
				readonly title: string;
				readonly rewardTitle: string;
				readonly rewardBody: string;
				readonly warn: number;
				readonly progressClear: number;
				readonly notify: string;
				readonly condition: string;
				readonly country: number;
				readonly reward?: QuestReward;
				// Port-only, custom (#6167): a daily quest's kill objective
				// monsters, for the quest list's world button.
				readonly hunts?: readonly string[];
			}
		>
	>;
	readonly text: Readonly<Record<string, string>>;
}

/*
================
titledQuest

The held quest whose title has this text key.
================
*/
export function titledQuest(
	quests: readonly QuestRecord[] | undefined,
	presentation: QuestPresentation | null | undefined,
	titleKey: string
): number | undefined {
	return quests?.find( quest => presentation?.records[quest.refId]?.titleKey === titleKey )?.refId;
}

export function decodeQuestPresentation( value: unknown ): QuestPresentation {
	const v = value as {
		version: number;
		rows: string[];
		giveupWarnBytes: number[];
		progressClearBytes: number[];
		countryBytes?: number[];
		textEntries: Record<string, string>;
	};
	if (
		v?.version !== 5 || !Array.isArray( v.rows ) || !Array.isArray( v.giveupWarnBytes ) ||
		v.rows.length !== v.giveupWarnBytes.length || !Array.isArray( v.progressClearBytes ) ||
		v.rows.length !== v.progressClearBytes.length ||
		v.progressClearBytes.some( n => !Number.isInteger( n ) || n < 0 || n > 255 ) ||
		(v.countryBytes !== undefined &&
			(!Array.isArray( v.countryBytes ) || v.rows.length !== v.countryBytes.length ||
				v.countryBytes.some( n => !Number.isInteger( n ) || n < 0 || n > 255 ))) ||
		!v.textEntries || typeof v.textEntries !== "object" || Array.isArray( v.textEntries ) ||
		Object.values( v.textEntries ).some( s => typeof s !== "string" )
	) throw Error( "Invalid quest presentation catalog" );
	const rewards = (v as { rewards?: unknown; }).rewards;
	if (
		rewards !== undefined &&
		(typeof rewards !== "object" || rewards === null || Array.isArray( rewards ) ||
			Object.values( rewards ).some( row => !validQuestReward( row ) ))
	) throw Error( "Invalid quest reward catalog" );
	const rewardById = (rewards ?? {}) as Record<string, QuestReward>;
	const hunts = (v as { hunts?: unknown; }).hunts;
	if (
		hunts !== undefined &&
		(typeof hunts !== "object" || hunts === null || Array.isArray( hunts ) ||
			Object.values( hunts ).some( row =>
				!Array.isArray( row ) || row.length === 0 || row.some( code => typeof code !== "string" || code === "" )
			))
	) throw Error( "Invalid quest hunt catalog" );
	const huntsById = (hunts ?? {}) as Record<string, readonly string[]>;
	const records: Record<number, QuestPresentation["records"][number]> = {};
	for ( const [i, line] of v.rows.entries() ) {
		if ( typeof line !== "string" ) throw Error( "Invalid quest presentation row" );
		const c = line.split( "\t" ), id = Number( c[0] ), level = Number( c[1] ), warn = v.giveupWarnBytes[i]!;
		if (
			c.length !== 7 || !Number.isSafeInteger( id ) || id <= 0 || !Number.isInteger( level ) || level < 0 ||
			level > 255 || !Number.isInteger( warn ) || warn < 0 || warn > 255
		) throw Error( "Invalid quest presentation fields" );
		// The v1.150 quest table stops at level 90; the cap-110 quest rows (the Blue Berserk chains,
		// levels 95 to 110) are the only ones above it and need their titles and texts as well.
		if ( records[id] ) continue;
		const reward = rewardById[String( id )], hunt = huntsById[String( id )];
		records[id] = {
			level,
			titleKey: c[2]!.trim(),
			title: v.textEntries[c[2]!.trim()] ?? "",
			rewardTitle: v.textEntries[c[3]!.trim()] ?? "",
			rewardBody: v.textEntries[c[4]!.trim()] ?? "",
			warn,
			progressClear: v.progressClearBytes[i]!,
			notify: v.textEntries[c[5]!.trim()] ?? "",
			condition: v.textEntries[c[6]!.trim()] ?? "",
			country: v.countryBytes?.[i] ?? 0,
			...(reward ? { reward } : {}),
			...(hunt ? { hunts: [ ...hunt ] } : {})
		};
	}
	return { records, text: { ...v.textEntries } };
}

/*
================
validQuestReward

One VERSION 6 reward block: a pick of 1..choices.length from at least
two listed items, or a values-only block (pick 0, no choices); the six
listed values and the optional honor whole and non-negative; each
choice a named item with the RefObjID the pick carries.
================
*/
function validQuestReward( value: unknown ): boolean {
	const r = value as QuestReward;
	const whole = ( n: unknown ) => typeof n === "number" && Number.isSafeInteger( n ) && n >= 0;
	if (
		!r || typeof r !== "object" || !Number.isSafeInteger( r.selectionCount ) || r.selectionCount < 0 ||
		!Array.isArray( r.choices ) || r.selectionCount > r.choices.length ||
		![ r.gold, r.exp, r.skillPoints, r.skillExp, r.ap, r.jobExp ].every( whole ) ||
		(r.honor !== undefined && !whole( r.honor ))
	) return false;
	// A values-only block lists no choice; a selection block lists two or more.
	if ( r.selectionCount === 0 ) return r.choices.length === 0;
	if ( r.choices.length < 2 ) return false;
	return r.choices.every( choice =>
		typeof choice?.item === "string" && choice.item !== "" && whole( choice.refId ) && choice.refId > 0 &&
		Number.isSafeInteger( choice.count ) && choice.count > 0 && typeof choice.name === "string" &&
		choice.name !== "" && (choice.icon === undefined || typeof choice.icon === "string") &&
		(choice.country === undefined || choice.country === 0 || choice.country === 1)
	);
}
