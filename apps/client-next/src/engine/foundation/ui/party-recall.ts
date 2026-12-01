/*
===========================================================================

party-recall.ts - the Forgotten World recall roster's window geometry

The later client's recall window is an authored CIF window; this client
holds no authored layout for it, so it is drawn programmatically in the
message-box frame family, sized from its roster, as the party summon
window beside it. One row per member: the name, the level and the native
status cell. The member's confirm box reuses the shared proposal
geometry (party-summon.ts).

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";

const WINDOW_WIDTH = 320;
const WINDOW_PAD = 12;
const TITLE_HEIGHT = 20;
const LINE_HEIGHT = 14;
const ROW_HEIGHT = 16;
const BUTTON_HEIGHT = 24;

/*
================
partyRecallWindowLayout

The window's rects for a roster of rowCount members: the frame, the title
drag band, the two column captions, one row per member (name, level,
status), and the Close button along the bottom.
================
*/
export function partyRecallWindowLayout(
	width: number,
	height: number,
	rowCount: number,
	position: readonly [number, number] | null
): {
	frame: UiRect;
	drag: UiRect;
	title: UiRect;
	columns: readonly [UiRect, UiRect, UiRect];
	rows: readonly { name: UiRect; level: UiRect; state: UiRect; }[];
	close: UiRect;
} {
	const frameHeight = TITLE_HEIGHT + LINE_HEIGHT + rowCount * ROW_HEIGHT + BUTTON_HEIGHT + 3 * WINDOW_PAD,
		x = position ? position[0] : Math.round( (width - WINDOW_WIDTH) / 2 ),
		y = position ? position[1] : Math.round( (height - frameHeight) / 2 ),
		frame: UiRect = [ x, y, WINDOW_WIDTH, frameHeight ],
		at = ( dx: number, dy: number, w: number, h: number ): UiRect => [ x + dx, y + dy, w, h ],
		inner = WINDOW_WIDTH - 2 * WINDOW_PAD,
		nameWidth = inner - 156,
		levelWidth = 40,
		stateWidth = inner - nameWidth - levelWidth,
		rows: { name: UiRect; level: UiRect; state: UiRect; }[] = [];
	let cursor = TITLE_HEIGHT + WINDOW_PAD;
	const columns: readonly [UiRect, UiRect, UiRect] = [
		at( WINDOW_PAD, cursor, nameWidth, LINE_HEIGHT ),
		at( WINDOW_PAD + nameWidth, cursor, levelWidth, LINE_HEIGHT ),
		at( WINDOW_PAD + nameWidth + levelWidth, cursor, stateWidth, LINE_HEIGHT )
	];
	cursor += LINE_HEIGHT;
	for ( let i = 0; i < rowCount; i++ ) {
		rows.push( {
			name: at( WINDOW_PAD, cursor, nameWidth, ROW_HEIGHT ),
			level: at( WINDOW_PAD + nameWidth, cursor, levelWidth, ROW_HEIGHT ),
			state: at( WINDOW_PAD + nameWidth + levelWidth, cursor, stateWidth, ROW_HEIGHT )
		} );
		cursor += ROW_HEIGHT;
	}
	cursor += WINDOW_PAD;
	return {
		frame,
		drag: at( 0, 0, WINDOW_WIDTH, TITLE_HEIGHT ),
		title: at( 0, 2, WINDOW_WIDTH, 16 ),
		columns,
		rows,
		close: at( WINDOW_WIDTH - WINDOW_PAD - 76, cursor, 76, BUTTON_HEIGHT )
	};
}
