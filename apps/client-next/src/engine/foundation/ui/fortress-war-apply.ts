/*
===========================================================================

fortress-war-apply.ts - what the fortress war application window shows

CIFFortressWarApplyWnd (resinfo iffortresswarapplywnd.txt) lists, for the
official in conversation, the fortresses whose applications he takes:
each slot (iffortresswarapplywndslot.txt) names the fortress and its
occupying guild and carries one button whose caption and question follow
the guild's standing (663EB0). Above the list sit the war's date and the
application period, both derived from the war's start (660C70). Pure
presentation: the window state is the fortress-war HUD's.

===========================================================================
*/
import type { FortressApplication, FortressState, FortressWarTime } from "@/engine/foundation/gameplay/fortress";

// 662D00 always shows eight rows; the unused ones are empty bars.
export const FORTRESS_WAR_APPLY_ROWS = 8;
// 662BF0: each slot is 397 x 33.
export const FORTRESS_WAR_APPLY_SLOT_WIDTH = 397;
export const FORTRESS_WAR_APPLY_SLOT_HEIGHT = 33;
// 660C70's FILETIME offsets: the war lasts two hours; applications run
// from three days before the war for two days.
// "18:00": an hour and a minute take two digits each.
const CLOCK_DIGITS = 2;
const WAR_HOURS = 2;
const APPLY_OPENS_DAYS = 3;
const APPLY_DAYS = 2;

/*
================
FortressWarQuestion

The confirmation a slot's button raises (6649C0's message box types).
================
*/
export type FortressWarQuestion = 0x64 | 0x65 | 0x66 | 0x67;

/*
================
FortressWarSlot
================
*/
export interface FortressWarSlot {
	readonly fortress: number;
	readonly nameSymbol: string;
	readonly owner: string;
	readonly caption: string;
	readonly enabled: boolean;
	readonly question: FortressWarQuestion;
}

/*
================
fortressWarSlots

662E80 / 663EB0: the official's fortresses and each one's button. A guild
that already holds a fortress cannot apply anywhere; a guild that applied
elsewhere sees every other button disabled. The owner's own guild and its
allies apply to defend (union), everyone else to besiege (occupy).
================
*/
export function fortressWarSlots(
	state: FortressState,
	officialRefObjId: number,
	application: FortressApplication | null,
	guildName: string,
	allyNames: readonly string[]
): FortressWarSlot[] {
	const owns = !!guildName && state.wars.some( r => r.name === guildName );
	return state.fortresses.filter( r => r.officialRefObjId === officialRefObjId ).map( row => {
		const owner = state.wars.find( r => r.id === row.id )?.name ?? "";
		const defending = !!owner && (owner === guildName || allyNames.includes( owner ));
		const applied = application?.applied ?? null;
		if ( applied && applied.fortress === row.id ) {
			return {
				fortress: row.id,
				nameSymbol: row.nameStrId ?? row.code,
				owner,
				caption: applied.kind === 0 ?
					"UIIT_PORT_FORTRESS_QUIT_SIEGE" :
					"UIIT_PORT_FORTRESS_QUIT_DEFENSE",
				enabled: !owns,
				question: applied.kind === 0 ? 0x66 : 0x67
			};
		}
		return {
			fortress: row.id,
			nameSymbol: row.nameStrId ?? row.code,
			owner,
			caption: defending ? "UIIT_PORT_FORTRESS_JOIN_DEFENSE" : "UIIT_PORT_FORTRESS_JOIN_SIEGE",
			enabled: !applied && !owns,
			question: defending ? 0x65 : 0x64
		};
	} );
}

/*
================
fortressWarQuestionKey
================
*/
function fortressWarQuestionKey( question: FortressWarQuestion ): string {
	return question === 0x64 ?
		"UIIT_MSG_FORT_OFFICIAL_WARAPPLY_WINDOW" :
		question === 0x65 ?
		"UIIT_MSG_FORT_OFFICIAL_UNIONAPPLY_WINDOW" :
		question === 0x66 ?
		"UIIT_MSG_FORT_OFFICIAL_WARAPPLY_CANCEL_WINDOW" :
		"UIIT_MSG_FORT_OFFICIAL_UNIONAPPLY_CANCEL_WINDOW";
}

/*
================
fortressWarQuestionText

664210 fills the question with the fortress and its application fee. Its
longest line is about 390 pixels, so the simple message box grows to it.
================
*/
export function fortressWarQuestionText(
	copy: ( key: string ) => string,
	question: FortressWarQuestion,
	{ name, fee }: { name: string; fee: number; }
): string {
	return fortressWarFormat( copy( fortressWarQuestionKey( question ) ), [ name, fee ] );
}

/*
================
fortressWarRequest

The 0x71E1 a confirmed question sends: an application (7) or withdrawal
(8), as an attacker (0) or the owner's ally (1).
================
*/
export function fortressWarRequest( question: FortressWarQuestion ): { withdraw: boolean; request: number; } {
	return { withdraw: question >= 0x66, request: question === 0x65 || question === 0x67 ? 1 : 0 };
}

type WarDates = [number, number, number, number];

/*
================
fortressWarDates

660C70's two lines' numbers: the war's month, day, start and end hour,
and the application period's start and end month and day.
================
*/
export function fortressWarDates( start: FortressWarTime ): { war: WarDates; apply: WarDates; } {
	const at = Date.UTC( start.year, start.month - 1, start.day, start.hour, start.minute );
	const end = new Date( at + WAR_HOURS * 3600e3 );
	const opens = new Date( at - APPLY_OPENS_DAYS * 86400e3 ),
		closes = new Date( opens.getTime() + APPLY_DAYS * 86400e3 );
	return {
		war: [ start.month, start.day, start.hour, end.getUTCHours() ],
		apply: [ opens.getUTCMonth() + 1, opens.getUTCDate(), closes.getUTCMonth() + 1, closes.getUTCDate() ]
	};
}

/*
================
fortressDay

"27 Dec": a war date's day and month.
================
*/
export function fortressDay( month: number, day: number, copy: ( key: string ) => string ): string {
	return day + " " + (copy( "UIIT_PORT_FORTRESS_MONTHS" ).split( " " )[month - 1] ?? "");
}

/*
================
fortressClock

"18:00".
================
*/
export function fortressClock( hour: number, minute = 0 ): string {
	return String( hour ).padStart( CLOCK_DIGITS, "0" ) + ":" + String( minute ).padStart( CLOCK_DIGITS, "0" );
}

/*
================
fortressWarFormat

The client's printf for these texts: each %d or %s takes the next value.
================
*/
export function fortressWarFormat( template: string, values: readonly (string | number)[] ): string {
	let index = 0;
	return template.replace( /%[ds]/g, token => index < values.length ? String( values[index++] ) : token );
}
