/*
===========================================================================

delay-bars.ts - the bars of a return scroll and of a quest gathering

One row per running delay, stacked upwards from above the bottom bar, each
with its own Cancel. foundation/ui/return-scroll.ts holds the geometry; the
worker owns the delays and ui.ts sends the cancellations.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import { returnScrollBar } from "@/engine/foundation/ui/return-scroll";
import type { UiFrame } from "../frame/frame-contract";

const CENTRED = { hAlign: 1, vAlign: 0 } as const;
export const RETURN_CANCEL = "return-cancel";
export const GATHERING_CANCEL = "gathering-cancel";

interface DelayRow {
	readonly id: string;
	readonly name: string;
	readonly cast: Parameters<typeof returnScrollBar>[0];
	readonly collection: boolean;
}

/*
================
delayRows

The delays running now. A gathering of no length stays until the server
ends it, any other until its time is over.
================
*/
export function delayRows(
	game: Pick<GameplayState, "returnScroll" | "questGathering"> | null | undefined,
	now: number,
	questTitle: ( refId: number ) => string
): DelayRow[] {
	const rows: DelayRow[] = [], cast = game?.returnScroll, gathering = game?.questGathering;
	if ( cast ) rows.push( { id: RETURN_CANCEL, name: cast.name, cast, collection: false } );
	if ( gathering && (gathering.durationMs === 0 || now < gathering.startedAtMs + gathering.durationMs) ) {
		rows.push( { id: GATHERING_CANCEL, name: questTitle( gathering.refId ), cast: gathering, collection: true } );
	}
	return rows;
}

/*
================
drawDelayBar
================
*/
function drawDelayBar( frame: UiFrame, { id, name, cast, collection }: DelayRow, row: number, now: number ) {
	const bar = returnScrollBar( cast, frame.w, frame.h, {
		now,
		row,
		collection,
		pressed: frame.pressed === id,
		focused: frame.hover === id
	} );
	frame.blocks.push( bar.frame );
	frame.controls.push( { id, label: frame.copy( "UIIT_CTL_CANCEL" ), kind: "button", rect: bar.cancel } );
	frame.paths.push( ...bar.quads.map( quad => quad.texture ) );
	frame.quads.push(
		...bar.quads.filter( quad => frame.resources.has( quad.texture ) ),
		...frame.text.quads( name, bar.name, frame.full, frame.white, CENTRED )
	);
}

/*
================
drawDelayBars
================
*/
export function drawDelayBars( frame: UiFrame, rows: readonly DelayRow[], now: number ) {
	for ( const [i, row] of rows.entries() ) drawDelayBar( frame, row, i, now );
}
