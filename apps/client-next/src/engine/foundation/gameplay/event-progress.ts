/*
===========================================================================

event-progress.ts - live event links for the existing chat viewer (port-only, custom)

===========================================================================
*/

import type { ChatLine, EventCall, GameplayCommand } from "@/engine/contracts/gameplay";
import { eventCallFromId, EVENT_CALL_ID } from "./event-calls";

export const EVENT_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const CLOCK_DIGITS = 2;
// eventmetrics.go. Only the server observes registration and withdrawal.
export const EVENT_RECEIVED = 0;
const VISIBLE = 1;
const HIDDEN = 2;
const OTHER_TAB = 3;
const OFFSCREEN = 4;
const BACKGROUND = 5;
const JOIN = " Click here to join!";
// Private withdrawal acknowledgement on the original join channel (eventcancel.go).
const WITHDRAWN = ": registration cancelled.";

/*
================
eventClock
================
*/
function eventClock( expires: number, now: number ) {
	if ( !expires ) return "";
	const seconds = Math.ceil( (expires - now) / EVENT_SECOND );
	const minutes = Math.floor( seconds / SECONDS_PER_MINUTE );
	return " · " + String( minutes ).padStart( CLOCK_DIGITS, "0" ) + ":" +
		String( seconds % SECONDS_PER_MINUTE ).padStart( CLOCK_DIGITS, "0" ) + " remaining";
}

/*
================
liveEventLines

Computed only on a chat layout cache miss. Expired buttons stop being controls.
================
*/
export function liveEventLines( lines: readonly ChatLine[], now: number ) {
	return lines.map( line => {
		const call = line.eventCall;
		if ( call?.registration ) {
			const status = lines.find( other =>
				other.eventCall?.event === call.event && other.eventCall.option === call.option &&
				other.eventCall.progress
			);
			const end = status?.eventCall?.progress?.expires;
			return end && now >= end ?
				{ ...line, text: line.text.split( ": " )[0] + " - registration closed.", eventCall: undefined } :
				line;
		}
		const progress = call?.progress;
		if ( !progress ) return line;
		if ( progress.expires && now >= progress.expires ) {
			return { ...line, text: line.text.split( " · " )[0] + " - registration closed.", eventCall: undefined };
		}
		return { ...line, text: line.text + eventClock( progress.expires, now ) + JOIN };
	} );
}

/*
================
mergeEventLine

Keep one public invitation per event and a separate, application-specific private answer.
Count changes repaint in place. A reminder or the first last-seat alert moves it to the bottom.
================
*/
export function mergeEventLine( lines: readonly ChatLine[], line: ChatLine ) {
	const call = line.eventCall!;
	if ( !call.progress && !call.registration && line.text.endsWith( WITHDRAWN + JOIN ) ) {
		return withdrawEventLine( lines, line, call );
	}
	if ( call.progress && !line.text ) return lines.filter( other => other.eventCall?.event !== call.event );
	const index = lines.findIndex( other =>
		other.eventCall?.event === call.event && !!other.eventCall.registration === !!call.registration
	);
	if ( index < 0 ) return line.text ? [ ...lines, line ] : lines;
	const kept = lines.slice();
	const old = lines[index]!;
	if ( call.progress && !call.progress.alert && line.text ) {
		kept[index] = { ...line, sequence: old.sequence, sentAt: old.sentAt };
		return kept;
	}
	kept.splice( index, 1 );
	if ( line.text ) kept.push( line );
	return kept;
}

/*
================
withdrawEventLine

Keep the live clock. Retire only the private cancellation control after a successful withdrawal.
================
*/
function withdrawEventLine( lines: readonly ChatLine[], line: ChatLine, call: EventCall ) {
	const kept = lines.filter( other => other.eventCall?.event !== call.event || !!other.eventCall.progress );
	if ( !kept.some( other => other.eventCall?.event === call.event ) ) return [ ...kept, line ];
	return [ ...kept, { ...line, text: line.text.slice( 0, -JOIN.length ), eventCall: undefined } ];
}

/*
================
createEventViews

Only controls surviving tab, scroll and hide filtering count. A background tab never reports a view.
================
*/
export function createEventViews() {
	const none: readonly GameplayCommand[] = [];
	const reported = new Map<number, { id: number; visible: boolean; }>();
	return function visible(
		controls: readonly { id: string; }[],
		lines: readonly ChatLine[],
		now: number,
		hidden = false,
		tabShows = true,
		background = typeof document !== "undefined" && document.hidden
	) {
		let views: GameplayCommand[] | undefined;
		for ( const line of lines ) {
			const call = line.eventCall, progress = call?.progress;
			if ( !call || !progress?.invitation || progress.expires && now >= progress.expires ) continue;
			const old = reported.get( call.event );
			const known = old?.id === progress.invitation;
			if ( known && old.visible ) continue;
			const stage = linkStage( controls, call, hidden, tabShows, background );
			if ( known && stage !== VISIBLE ) continue;
			reported.set( call.event, { id: progress.invitation, visible: stage === VISIBLE } );
			(views ??= []).push( {
				kind: "event-join",
				event: call.event,
				option: call.option,
				observation: { invitation: progress.invitation, stage }
			} );
		}
		return views ?? none;
	};
}

/*
================
linkStage

Only the first placement and first visible control per invitation report.
A wrapped link has several controls but only one impression.
================
*/
function linkStage(
	controls: readonly { id: string; }[],
	call: EventCall,
	hidden: boolean,
	tabShows: boolean,
	background: boolean
) {
	if ( background ) return BACKGROUND;
	if ( hidden ) return HIDDEN;
	for ( const ctrl of controls ) {
		if ( !ctrl.id.startsWith( EVENT_CALL_ID ) ) continue;
		const link = eventCallFromId( ctrl.id );
		if ( link && !link.registration && link.event === call.event && link.option === call.option ) return VISIBLE;
	}
	return tabShows ? OFFSCREEN : OTHER_TAB;
}
