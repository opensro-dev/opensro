/*
===========================================================================

dock-deletion.ts - the deletion timer over a character pending deletion

The remaining-time panel (GDR_STA_REMAINTIME) fills its gauge as the
deletion window runs and spells out the days, hours and minutes left in
the catalogue's UIO_MSG_CHAR_DEL_TIME line.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { CharacterRecord } from "@/engine/contracts/session";
import { titleColoredText } from "@/engine/foundation/rendering/ui-glyphs";
import type { TitleNode } from "../internal/title-contract";
import { deletionWindowMs } from "../deletion-window";
import { authoredText, childRect, gauge, picture, type TitleFrame } from "./frame";

// The panel: its size and its rise above the bottom bar.
const PANEL_WIDTH = 328;
const PANEL_HEIGHT = 92;
const PANEL_RISE = 102;
// The gauge node that fills as the window runs.
const REMAIN_GAUGE = "GDR_REMAING";
// The countdown line inside the panel.
const COUNTDOWN_LEFT = 18;
const COUNTDOWN_TOP = 36;
const COUNTDOWN_WIDTH = 292;
const COUNTDOWN_HEIGHT = 14;
const COUNTDOWN_KEY = "UIO_MSG_CHAR_DEL_TIME";
const COUNTDOWN_FIELD = /%d/g;
const MS_PER_MINUTE = 60000;
const MINUTES_PER_DAY = 1440;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

/*
================
Remaining

The deletion window's length and what is left of it, null when the
reservation time is unknown.
================
*/
interface Remaining {
	readonly total: number;
	readonly left: number | null;
}

/*
================
drawDeletionTimer
================
*/
export function drawDeletionTimer( frame: TitleFrame, chosen: CharacterRecord ) {
	const parent: UiRect = [
		Math.trunc( (frame.w - PANEL_WIDTH) / 2 ),
		frame.bottom - PANEL_RISE,
		PANEL_WIDTH,
		PANEL_HEIGHT
	];
	picture( frame, "GDR_STA_REMAINTIME", parent );
	const remaining = remainingOf( chosen );
	const section = frame.data!.dockSections.find( s => s.name === "Remain" );
	for ( const node of section?.nodes ?? [] ) drawRemainNode( frame, node, parent, remaining );
	if ( remaining.left !== null ) drawCountdown( frame, parent, remaining.left );
}

/*
================
remainingOf
================
*/
function remainingOf( chosen: CharacterRecord ): Remaining {
	const start = Date.parse( chosen.deleteReservedAt ?? "" ),
		total = deletionWindowMs( start, Date.parse( chosen.deleteMaturesAt ?? "" ) );
	const left = Number.isFinite( start ) ? Math.max( 0, Math.min( total, start + total - Date.now() ) ) : null;
	return { total, left };
}

/*
================
drawRemainNode
================
*/
function drawRemainNode( frame: TitleFrame, node: TitleNode, parent: UiRect, remaining: Remaining ) {
	const area = childRect( node, parent );
	if ( node.ddj ) {
		const amount = node.name !== REMAIN_GAUGE ?
			1 :
			remaining.left === null ?
			0 :
			1 - remaining.left / remaining.total;
		gauge( frame, node.ddj.publicPath, area, amount );
	}
	if ( node.text ) authoredText( frame, node, frame.data!.text[node.text] ?? "", area, 1 );
}

/*
================
drawCountdown

The days, hours and minutes left, a started minute counting whole.
================
*/
function drawCountdown( frame: TitleFrame, parent: UiRect, left: number ) {
	const data = frame.data!, minutes = Math.max( 1, Math.ceil( left / MS_PER_MINUTE ) );
	const values = [
		Math.floor( minutes / MINUTES_PER_DAY ),
		Math.floor( minutes / MINUTES_PER_HOUR ) % HOURS_PER_DAY,
		minutes % MINUTES_PER_HOUR
	];
	const area: UiRect = [ parent[0] + COUNTDOWN_LEFT, parent[1] + COUNTDOWN_TOP, COUNTDOWN_WIDTH, COUNTDOWN_HEIGHT ];
	let index = 0;
	const line = data.text[COUNTDOWN_KEY]!.replace( COUNTDOWN_FIELD, () => String( values[index++] ) );
	frame.quads.push( ...titleColoredText( data.font, line, area, area, [ 1, 1, 1, 1 ] ) );
}
