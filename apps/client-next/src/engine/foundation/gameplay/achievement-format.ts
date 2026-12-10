/*
===========================================================================

achievement-format.ts - the Achievement page's text

The later client's achievements (#6176): each condition prints one
line from the v1.696 client's own strings (textuisystem
UIIT_STT_ACHIEVE_TYPE_xx, read by its title window at E2EF20), with
the name the server resolved for it; an achievement's rate is
"%d %%" (E2A960) and its period "%s - %s" or "Expired". The progress
count after a condition's line ("(3/20)") is the port's: the
snapshot carries the count, and the line alone would not say how far
along a player is.

Every string goes through the caller's copy lookup by key, with the
v1.696 English text as the fallback when the table lacks the key.

===========================================================================
*/
import {
	ACHIEVEMENT_COMPLETED,
	ACHIEVEMENT_IMPOSSIBLE,
	type AchievementCondition,
	type AchievementRow
} from "@/engine/contracts/achievement-window";

const PERCENT = 100;
const MS_PER_SECOND = 1000;
// "YYYY-MM-DD" out of an ISO timestamp.
const DATE_CHARS = 10;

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
groupedNumber

A count with thousands separators ("100,000,000").
================
*/
export function groupedNumber( value: number ): string {
	return Math.trunc( value ).toString().replace( /\B(?=(\d{3})+(?!\d))/g, "," );
}

/*
================
fillFormat

Fills the native format's %s and %d in order.
================
*/
function fillFormat( format: string, values: readonly (string | number)[] ): string {
	let next = 0;
	return format.replace( /%[sd]/g, () => String( values[next++] ?? "" ) );
}

/*
================
conditionLine

One condition's line with its progress count; a kind the table does
not name prints its count alone.
================
*/
export function conditionLine( condition: AchievementCondition, copy: ( key: string ) => string ): string {
	const text: ConditionText | undefined =
		(CONDITION_TEXTS as Readonly<Record<number, ConditionText>>)[condition.kind];
	const progress = `(${groupedNumber( condition.progress )}/${groupedNumber( condition.required )})`;
	if ( !text ) return progress;
	const format = achievementCopy( copy, text.key, text.fallback );
	if ( text.fill === "gold" ) return `${fillFormat( format, [ groupedNumber( condition.required ) ] )} ${progress}`;
	if ( text.fill === "label-count" ) {
		return `${fillFormat( format, [ condition.label, condition.required ] )} ${progress}`;
	}
	if ( text.fill === "level" ) return fillFormat( format, [ condition.detail ] );
	return `${fillFormat( format, [ condition.required ] )} ${progress}`;
}

/*
================
achievementRate

How far along the achievement is, 0-100: a completed one is 100,
else the mean of its conditions' shares, each held at whole.
================
*/
export function achievementRate( row: AchievementRow ): number {
	if ( row.state === ACHIEVEMENT_COMPLETED ) return PERCENT;
	if ( row.conditions.length === 0 ) return 0;
	let sum = 0;
	for ( const condition of row.conditions ) {
		sum += Math.min( 1, condition.required ? condition.progress / condition.required : 0 );
	}
	return Math.floor( sum / row.conditions.length * PERCENT );
}

/*
================
completionRate

The share of the listed achievements completed, 0-100 (the page's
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
periodText

"%s - %s" over the window's UTC dates, or "Expired" once it ended.
================
*/
export function periodText( row: AchievementRow, nowMs: number, copy: ( key: string ) => string ): string {
	if ( nowMs > row.endUnix * MS_PER_SECOND ) {
		return achievementCopy( copy, "UIIT_STT_ACHIEVE_UI_PERIOD_OVER", "Expired" );
	}
	const day = ( unix: number ) => new Date( unix * MS_PER_SECOND ).toISOString().slice( 0, DATE_CHARS );
	return fillFormat( achievementCopy( copy, "UIIT_STT_ACHIEVE_UI_PERIOD_SET", "%s - %s" ), [
		day( row.startUnix ),
		day( row.endUnix )
	] );
}
