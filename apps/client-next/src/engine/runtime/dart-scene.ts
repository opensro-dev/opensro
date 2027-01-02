import { innPoint } from "@/engine/foundation/gameplay/tavern-walk";
import { type DartsScene, CLOSE_BULL, impact, recovery } from "@/engine/foundation/gameplay/dart-geometry";
export * from "@/engine/foundation/gameplay/dart-geometry";
const BASE_Y = 230, FACE_CLEARANCE = .08;
export let focused = false;
/*
================
focusBoard
================
*/
export function focusBoard( value: boolean ) {
	focused = value;
}
export let match: DartsScene | undefined;
/*
================
beginDarts
================
*/
export function beginDarts( gid: number, room: number, image: ImageBitmap, close: () => void ) {
	// Keep the oche fixed when opening or leaving the board mid-flight.
	const board = innPoint( room === 1 ? 30 : 32, (room === 1 ? -32 : -2) + FACE_CLEARANCE, BASE_Y + CLOSE_BULL );
	match = { gid, room, board, image, marks: [], player: 0, last: performance.now(), close };
	return match;
}
/*
================
endDarts
================
*/
export function endDarts() {
	match?.image.close();
	match = undefined;
}
/*
================
advanceDarts
================
*/
export function advanceDarts( now: number ) {
	if ( !match ) return;
	const shot = match.shot;
	const dt = Math.max( 0, Math.min( .065, (now - match.last) / 1000 ) );
	match.last = now;
	if ( !shot ) return;
	const before = shot.elapsed;
	shot.elapsed += dt;
	if ( before < impact && shot.elapsed >= impact ) shot.onLand();
	if ( shot.elapsed >= recovery ) match.shot = undefined;
}
