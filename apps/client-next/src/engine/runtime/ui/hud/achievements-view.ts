/*
===========================================================================

achievements-view.ts - the Achievements window as draw operations

Port-only, not native (#4962). There is no achievement tracking on the
shard yet: no definitions, thresholds or grants are kept anywhere (the
title window's grants, #3502, are likewise unbuilt). So the window
lists the one progress fact the live snapshot genuinely carries — the
character's level — and says plainly that achievement grants are not
tracked yet, rather than inventing progress. When tracking lands, the
rows below "Progress the game tracks" grow from the same input.

The renderer (ui.ts) paints the ops with its ordinary primitives and
owns nothing else of the window; the plates are the native option
window's tile (GDR_OPTION_BGTILE, a CIFNormalTile), as the Event
Calendar's are.

===========================================================================
*/

import type { UiRect } from "@/engine/contracts/ui";

type Color = readonly [number, number, number, number];

export const ACHIEVEMENTS_WIDTH = 480;
export const ACHIEVEMENTS_HEIGHT = 300;

const WHITE: Color = [ 1, 1, 1, 1 ];
const GOLD: Color = [ 1, .85, .5, 1 ];
const DIM: Color = [ .72, .72, .72, 1 ];

/*
================
AchievementsOp

One draw operation, in screen pixels: a repeating picture tile or a
line of text (this window has no buttons of its own).
================
*/
export type AchievementsOp =
	| { readonly kind: "tile"; readonly path: string; readonly rect: UiRect; }
	| {
		readonly kind: "text";
		readonly value: string;
		readonly rect: UiRect;
		readonly color: Color;
		readonly hAlign: number;
		readonly vAlign: number;
	};

/*
================
AchievementsViewInput

Everything the window reads, in one struct: the screen origin, the
option tile's texture ("" draws no plates), and the live snapshot's
level (null when there is no world snapshot to read).
================
*/
export interface AchievementsViewInput {
	readonly origin: readonly [number, number];
	readonly tile: string;
	readonly level: number | null;
}

// The documented not-tracked lines, kept together so the promise the
// window makes is edited in one place.
const NOT_TRACKED_LINES = [
	"Achievement grants are not tracked yet, so no",
	"titles or rewards are listed here. When tracking",
	"lands, each achievement and its progress will",
	"appear under the heading above."
] as const;

/*
================
textOp

One line of the window's text pushed onto the op list.
================
*/
function textOp(
	ops: AchievementsOp[],
	value: string,
	rect: UiRect,
	color: Color,
	hAlign = 0
) {
	ops.push( { kind: "text", value, rect, color, hAlign, vAlign: 0 } );
}

/*
================
achievementsView

The whole window's content, back to front: the plate, the progress
the game tracks, and the not-tracked-yet note.
================
*/
export function achievementsView( input: AchievementsViewInput ): AchievementsOp[] {
	const ops: AchievementsOp[] = [];
	const [ox, oy] = input.origin;
	if ( input.tile ) {
		ops.push( {
			kind: "tile",
			path: input.tile,
			rect: [ ox + 16, oy + 44, ACHIEVEMENTS_WIDTH - 32, ACHIEVEMENTS_HEIGHT - 88 ]
		} );
	}
	textOp( ops, "Progress the game tracks", [ ox + 28, oy + 56, ACHIEVEMENTS_WIDTH - 56, 16 ], GOLD );
	if ( input.level === null ) {
		textOp( ops, "Level: not in the world yet.", [ ox + 28, oy + 84, ACHIEVEMENTS_WIDTH - 56, 16 ], DIM );
	} else {
		textOp( ops, "Level " + input.level, [ ox + 28, oy + 84, ACHIEVEMENTS_WIDTH - 56, 16 ], WHITE );
	}
	NOT_TRACKED_LINES.forEach( ( line, index ) => {
		textOp( ops, line, [ ox + 28, oy + 128 + index * 16, ACHIEVEMENTS_WIDTH - 56, 14 ], DIM );
	} );
	return ops;
}

/*
================
achievementsPictures

Every picture the window may draw this frame, for the window's
resource admission: the plates.
================
*/
export function achievementsPictures( ops: readonly AchievementsOp[] ): string[] {
	const out = new Set<string>();
	for ( const op of ops ) {
		if ( op.kind === "tile" ) out.add( op.path );
	}
	return [ ...out ];
}
