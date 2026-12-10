/*
===========================================================================

achievement-format.ts - the Achievement page's text

The later client's achievements (#6176), as the v1.696 client words
them. Each condition prints one line from its own strings (textuisystem
UIIT_STT_ACHIEVE_TYPE_xx), with the name the server resolved for it,
followed by its mark (v1.696 client 0xe27680): "(progress / required)"
while an achievement is in progress and the condition counts past one,
else "(Finished)" or "(Not Finished)", and "(Unavailable)" on an
achievement that cannot be done. The page's completion bar reads
"%d %%" (0xe2a960).

Every string goes through the caller's copy lookup by key, with the
v1.696 English text as the fallback when the table lacks the key.

===========================================================================
*/
import {
	ACHIEVEMENT_COMPLETED,
	ACHIEVEMENT_IMPOSSIBLE,
	ACHIEVEMENT_IN_PROGRESS,
	type AchievementCondition,
	type AchievementRow
} from "@/engine/contracts/achievement-window";
import { groupedNumber } from "@/engine/foundation/ui/guide-content";

const PERCENT = 100;

/*
================
ConditionText

One kind's text key, its v1.696 English fallback, and what fills it:
the gold amount (%s), the label and the count (%s, %d), the level
(%d) or the count (%d).
================
*/
interface ConditionText {
	readonly key: string;
	readonly fallback: string;
	readonly fill: "gold" | "label-count" | "level" | "count";
}

const CONDITION_TEXTS = {
	0: { key: "UIIT_STT_ACHIEVE_TYPE_00_GOLD_GAIN", fallback: "Acquire %s gold", fill: "gold" },
	1: { key: "UIIT_STT_ACHIEVE_TYPE_01_GOLD_USE", fallback: "Spend %s gold", fill: "gold" },
	3: { key: "UIIT_STT_ACHIEVE_TYPE_03_ITEM_GAIN_CODE", fallback: "Acquire %s (x%d)", fill: "label-count" },
	4: { key: "UIIT_STT_ACHIEVE_TYPE_04_ITEM_GAIN_TID", fallback: "Acquire %s (x%d)", fill: "label-count" },
	5: { key: "UIIT_STT_ACHIEVE_TYPE_05_ITEM_USE_CODE", fallback: "Use %s (x%d)", fill: "label-count" },
	6: { key: "UIIT_STT_ACHIEVE_TYPE_06_ITEM_USE_TID", fallback: "Use %s (x%d)", fill: "label-count" },
	8: { key: "UIIT_STT_ACHIEVE_TYPE_08_CHAR_LEVEL", fallback: "Achieve %d", fill: "level" },
	9: { key: "UIIT_STT_ACHIEVE_TYPE_09_JOB_LEVEL", fallback: "Achieve %d", fill: "level" },
	10: { key: "UIIT_STT_ACHIEVE_TYPE_10_HUNT_MOB_CODE", fallback: "Slay %s (x%d)", fill: "label-count" },
	11: { key: "UIIT_STT_ACHIEVE_TYPE_11_HUNT_MOB_RARITY", fallback: "Slay %s (x%d)", fill: "label-count" },
	17: { key: "UIIT_STT_ACHIEVE_TYPE_17_WIN_BATTLEARENA", fallback: "Win %d Battle Arena matches", fill: "count" },
	19: { key: "UIIT_STT_ACHIEVE_TYPE_19_WIN_STYRIA", fallback: "Win %d Styria Clash matches", fill: "count" },
	20: { key: "UIIT_STT_ACHIEVE_TYPE_20_WIN_FORT", fallback: "Win %d Fortress War matches", fill: "count" },
	21: {
		key: "UIIT_STT_ACHIEVE_TYPE_21_SUCCESS_INVESTMENT_TRADE",
		fallback: "Successfully complete %d consignment trading",
		fill: "count"
	},
	22: {
		key: "UIIT_STT_ACHIEVE_TYPE_22_SUCCESS_TARGET_TRADE",
		fallback: "Successfully complete %d target trade trading",
		fill: "count"
	}
} as const;

/*
================
achievementCopy

A key's text from the copy lookup, else its fallback.
================
*/
export function achievementCopy( copy: ( key: string ) => string, key: string, fallback: string ): string {
	return copy( key ) || fallback;
}

/*
================
fillFormat

Fills the native format's %s and %d in order, and its %% as one %.
================
*/
function fillFormat( format: string, values: readonly (string | number)[] ): string {
	let next = 0;
	return format.replace( /%[sd]/g, () => String( values[next++] ?? "" ) ).replace( "%%", "%" );
}

/*
================
conditionText

One condition's own text, as the kind's string words it; a kind the
table does not name prints nothing.
================
*/
function conditionText( condition: AchievementCondition, copy: ( key: string ) => string ): string {
	const text: ConditionText | undefined =
		(CONDITION_TEXTS as Readonly<Record<number, ConditionText>>)[condition.kind];
	if ( !text ) return "";
	const format = achievementCopy( copy, text.key, text.fallback );
	if ( text.fill === "gold" ) return fillFormat( format, [ groupedNumber( condition.required ) ] );
	if ( text.fill === "label-count" ) return fillFormat( format, [ condition.label, condition.required ] );
	if ( text.fill === "level" ) return fillFormat( format, [ condition.detail ] );
	return fillFormat( format, [ condition.required ] );
}

/*
================
conditionMark

The bracket after a condition's text (0xe27680): the achievement's
own state decides it, except while it is in progress, when a count
past one reads "(progress / required)" and a single one reads
finished or not.
================
*/
function conditionMark( row: AchievementRow, condition: AchievementCondition, copy: ( key: string ) => string ) {
	const finished = achievementCopy( copy, "UIIT_STT_ACHIEVEMENT_COMPLETE", "Finished" );
	const unfinished = achievementCopy( copy, "UIIT_STT_ACHIEVEMENT_NOTCOMPLETE", "Not Finished" );
	if ( row.state === ACHIEVEMENT_COMPLETED ) return `(${finished})`;
	if ( row.state === ACHIEVEMENT_IMPOSSIBLE ) {
		return `(${achievementCopy( copy, "UIIT_STT_ACHIEVE_UI_COMPLETE_IMPOSSIBLE", "Unavailable" )})`;
	}
	if ( row.state !== ACHIEVEMENT_IN_PROGRESS ) return `(${unfinished})`;
	if ( condition.required > 1 ) return `(${condition.progress} / ${condition.required})`;
	return `(${condition.progress >= condition.required ? finished : unfinished})`;
}

/*
================
conditionLine

One condition's line: its text and its mark, joined as the later
client joins them, with no space between.
================
*/
export function conditionLine(
	row: AchievementRow,
	condition: AchievementCondition,
	copy: ( key: string ) => string
): string {
	return conditionText( condition, copy ) + conditionMark( row, condition, copy );
}

/*
================
completionRate

The share of the achievements completed, 0-100 (the page's
Achievement Complete bar). The later client counts every row of the
category, completed over all (v1.696 client 0xe2a960). Port-only: an
unavailable one is left out, since no player here can complete it and
counting it would hold the bar short of 100.
================
*/
export function completionRate( rows: readonly AchievementRow[] ): number {
	const possible = rows.filter( row => row.state !== ACHIEVEMENT_IMPOSSIBLE );
	if ( possible.length === 0 ) return 0;
	const done = possible.filter( row => row.state === ACHIEVEMENT_COMPLETED ).length;
	return Math.floor( done / possible.length * PERCENT );
}

/*
================
rateText

The bar's caption: the later client's "%d %%".
================
*/
export function rateText( rate: number, copy: ( key: string ) => string ): string {
	return fillFormat( achievementCopy( copy, "UIIT_STT_ACHIEVE_UI_COMPLETE_RATE", "%d %%" ), [ rate ] );
}
