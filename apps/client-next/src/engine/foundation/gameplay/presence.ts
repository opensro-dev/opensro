/*
===========================================================================

presence.ts - the minute presence report: is a person at the keyboard?

Port-only, custom (owner 2026-12-11; server action/betasilk_presence.go,
SRO_BETA_SILK_PRESENCE). Bots earned the full hourly silk because any
game command counted as play; the server now credits time without a
person present at a quarter. The page tallies the input the browser
marks trusted (a page script's synthetic events are not) and how the
pointer moved, and sends once a minute only counts: never a key, a
position or what was clicked.

A turn is a pointer direction change wider than PRESENCE_TURN_DEGREES
between two segments of at least PRESENCE_MIN_SEGMENT pixels: a hand
wobbles, a scripted pointer jumps or runs straight.

===========================================================================
*/

// The world control the report rides (server OpBetaSilkPresence); one
// frame towards the server, no answer.
export const PRESENCE_CONTROL = 25;
// The report layout: [u8 version][u16 inputs][u16 moves][u16 turns][u8 flags].
export const PRESENCE_VERSION = 1;
export const PRESENCE_REPORT_SIZE = 8;
export const PRESENCE_FLAG_SHOWN = 1;
export const PRESENCE_FLAG_AUTOMATED = 2;
// How often the page reports.
export const PRESENCE_REPORT_MS = 60_000;
// The direction change that counts as a turn, and the shortest segment
// measured (sub-pixel jitter is not a hand).
export const PRESENCE_TURN_DEGREES = 30;
export const PRESENCE_MIN_SEGMENT = 2;
// The counts saturate at the u16 field.
const COUNT_MAX = 0xffff;
// 180 / Math.PI, written out: module state is a literal.
const DEGREES_PER_RADIAN = 57.29577951308232;

export interface PresenceReport {
	readonly inputs: number;
	readonly moves: number;
	readonly turns: number;
	// The tab was visible and focused for the whole minute.
	readonly shown: boolean;
	// navigator.webdriver: the browser is under automation.
	readonly automated: boolean;
}

export interface PresenceTally {
	// A trusted click, key or wheel.
	input(): void;
	// A trusted pointer position.
	move( x: number, y: number ): void;
	// The minute's report; the tally starts over.
	take( shown: boolean, automated: boolean ): PresenceReport;
}

/*
================
createPresenceTally
================
*/
export function createPresenceTally(): PresenceTally {
	let inputs = 0;
	let moves = 0;
	let turns = 0;
	// The last measured point and the heading of the segment that ended there.
	let last: { x: number; y: number; } | null = null;
	let heading: number | null = null;

	return {
		input() {
			inputs = Math.min( COUNT_MAX, inputs + 1 );
		},
		move( x, y ) {
			moves = Math.min( COUNT_MAX, moves + 1 );
			if ( !last ) {
				last = { x, y };
				return;
			}
			const dx = x - last.x;
			const dy = y - last.y;
			if ( Math.hypot( dx, dy ) < PRESENCE_MIN_SEGMENT ) return;
			const next = Math.atan2( dy, dx );
			if ( heading !== null && turnDegrees( heading, next ) > PRESENCE_TURN_DEGREES ) {
				turns = Math.min( COUNT_MAX, turns + 1 );
			}
			heading = next;
			last = { x, y };
		},
		take( shown, automated ) {
			const report = { inputs, moves, turns, shown, automated };
			inputs = moves = turns = 0;
			heading = null;
			last = null;
			return report;
		}
	};
}

/*
================
turnDegrees

The angle between two headings, 0 to 180.
================
*/
function turnDegrees( from: number, to: number ): number {
	const degrees = Math.abs( to - from ) * DEGREES_PER_RADIAN % 360;
	return degrees > 180 ? 360 - degrees : degrees;
}

/*
================
encodePresence
================
*/
export function encodePresence( report: PresenceReport ): Uint8Array {
	const payload = new Uint8Array( PRESENCE_REPORT_SIZE );
	const view = new DataView( payload.buffer );
	view.setUint8( 0, PRESENCE_VERSION );
	view.setUint16( 1, Math.min( COUNT_MAX, report.inputs ), true );
	view.setUint16( 3, Math.min( COUNT_MAX, report.moves ), true );
	view.setUint16( 5, Math.min( COUNT_MAX, report.turns ), true );
	view.setUint8( 7, (report.shown ? PRESENCE_FLAG_SHOWN : 0) | (report.automated ? PRESENCE_FLAG_AUTOMATED : 0) );
	return payload;
}
