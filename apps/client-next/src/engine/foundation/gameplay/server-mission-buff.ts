/*
===========================================================================

server-mission-buff.ts - the buff board's Server Mission reward buffs

Port-only, custom (server SRO_SERVER_MISSIONS). A running event may name
a timed reward buff (server EventProgress.Buff; Blacksmith's Blessing's
reinforcement bonus): this module turns the held state into the board
rows, one per buff key whatever the number of instances naming it. The
slot wears the strongest instance in force (highest level, then the
latest end), so its tooltip always reads the effective bonus and the
time that bonus lasts; when it ends a weaker instance takes the slot.
The countdown runs on server time, counted on from the sync's receipt
on the frame clock, and the slot leaves at its end even before the sync
that ends the instance arrives. Nothing here knows a kind, and nothing
reads the Experimental "Server Missions" row: the row hides the mission
UI, never an effect the player has. A slot cannot be cancelled.

===========================================================================
*/
import type { ServerMissionBuff, ServerMissionState } from "@/engine/contracts/server-mission";

// The published image tree a buff's icon path hangs under, and the
// extension an archive image is published as (native-image-path.ts).
const IMAGE_URL_ROOT = "/assets/images/";
const GAME_IMAGE_EXTENSION = ".ddj";
const IMAGE_EXTENSION = ".texture";
const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
// The tooltip's countdown line, as the owner wrote it (2026-12-14).
const REMAINING_TEXT = "Remaining time: ";

/*
================
ServerMissionBuffRow

One board slot.
================
*/
export interface ServerMissionBuffRow {
	readonly id: string;
	readonly path: string;
	readonly label: string;
	readonly helpText: string;
	readonly fraction: number;
}

/*
================
serverMissionBuffClock

The server instant at frame clock nowMs: the sync's serverNowMs counted
on from its receipt.
================
*/
export function serverMissionBuffClock( state: ServerMissionState, nowMs: number ): number {
	return state.serverNowMs + Math.max( 0, nowMs - (state.receivedAtMs ?? nowMs) );
}

/*
================
remainingText

HH:MM:SS, the remaining time rounded up to the second so the slot never
reads 00:00:00 while it stands.
================
*/
export function remainingText( remainingMs: number ): string {
	const total = Math.max( 0, Math.ceil( remainingMs / MS_PER_SECOND ) );
	const hours = Math.floor( total / SECONDS_PER_HOUR );
	const minutes = Math.floor( (total % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE );
	const seconds = total % SECONDS_PER_MINUTE;
	return [ hours, minutes, seconds ].map( part => String( part ).padStart( 2, "0" ) ).join( ":" );
}

/*
================
iconUrl

The published URL of a buff's icon path (the decoder checked its shape).
================
*/
function iconUrl( icon: string ): string {
	return IMAGE_URL_ROOT + icon.slice( 0, icon.length - GAME_IMAGE_EXTENSION.length ) + IMAGE_EXTENSION;
}

/*
================
stronger

Whether a outranks b: a higher level, then a later end.
================
*/
function stronger( a: ServerMissionBuff, b: ServerMissionBuff ): boolean {
	return a.level > b.level || a.level === b.level && a.untilMs > b.untilMs;
}

/*
================
serverMissionBuffRows

The board's reward-buff slots at frame clock nowMs, in the order their
keys first appear; none without a state.
================
*/
export function serverMissionBuffRows(
	state: ServerMissionState | undefined,
	nowMs: number
): ServerMissionBuffRow[] {
	if ( !state ) return [];
	const serverNow = serverMissionBuffClock( state, nowMs );
	const chosen = new Map<string, { buff: ServerMissionBuff; startedAtMs: number; }>();
	for ( const event of state.events ) {
		const buff = event.buff;
		if ( event.status !== "running" || !buff || buff.untilMs <= serverNow ) continue;
		const held = chosen.get( buff.key );
		if ( !held || stronger( buff, held.buff ) ) chosen.set( buff.key, { buff, startedAtMs: event.startedAtMs } );
	}
	return [ ...chosen.values() ].map( ( { buff, startedAtMs } ) => {
		const remaining = buff.untilMs - serverNow, span = Math.max( 1, buff.untilMs - startedAtMs );
		return {
			id: "server-mission-buff:" + buff.key,
			path: iconUrl( buff.icon ),
			label: buff.title,
			helpText: [ buff.title, buff.text, REMAINING_TEXT + remainingText( remaining ) ].join( "\n" ),
			fraction: Math.min( 1, remaining / span )
		};
	} );
}
