/*
===========================================================================

changelog-view.ts - the Changelog window as draw operations

Port-only, not native (#4962). Turns the published catalogue state
(hud/changelog-hud.ts) into a flat list of draw operations; the
renderer (ui.ts) paints them with its ordinary primitives and owns
nothing else of the window. The plates are the native option window's
tile (GDR_OPTION_BGTILE, a CIFNormalTile), as the Event Calendar's are.

The notes are published in merge order; the window shows the newest
first, capped at the rows that fit, and says so in the footer.

===========================================================================
*/

import type { UiRect } from "@/engine/contracts/ui";
import type { ChangelogEntry } from "@/engine/foundation/ui/changelog";
import type { ExperimentalTab } from "@/engine/foundation/ui/experimental-row";
import {
	guideForChangelogEntry,
	locateExperimentalRow,
	WHATS_NEW_SHOW_PREFIX
} from "@/engine/foundation/ui/whats-new-guide";

type Color = readonly [number, number, number, number];

export const CHANGELOG_WIDTH = 620;
export const CHANGELOG_HEIGHT = 420;
// The rows that fit the plate, and the height each one takes.
const MAX_LISTED = 8;
const ENTRY_HEIGHT = 34;
const SHOW_BUTTON_WIDTH = 76;
const SHOW_BUTTON_HEIGHT = 22;

const WHITE: Color = [ 1, 1, 1, 1 ];
const GOLD: Color = [ 1, .85, .5, 1 ];
const DIM: Color = [ .72, .72, .72, 1 ];

/*
================
ChangelogOp

One draw operation, in screen pixels: a repeating picture tile or a
line of text (this window has no buttons of its own).
================
*/
export type ChangelogOp =
	| { readonly kind: "tile"; readonly path: string; readonly rect: UiRect; }
	| {
		readonly kind: "text";
		readonly value: string;
		readonly rect: UiRect;
		readonly color: Color;
		readonly hAlign: number;
		readonly vAlign: number;
	}
	| { readonly kind: "button"; readonly id: string; readonly label: string; readonly rect: UiRect; };

/*
================
ChangelogViewState

The parts of the catalogue owner's state() this window draws.
Declared here, not imported from the hud: the two are siblings under
ui.ts, and the renderer hands the state across.
================
*/
export interface ChangelogViewState {
	readonly status: "idle" | "loading" | "ready" | "failed";
	readonly release: string;
	readonly entries: readonly ChangelogEntry[];
}

/*
================
ChangelogViewInput

Everything the window reads, in one struct: the screen origin, the
option tile's texture ("" draws no plates) and the catalogue state.
================
*/
export interface ChangelogViewInput {
	readonly origin: readonly [number, number];
	readonly tile: string;
	readonly state: ChangelogViewState;
	readonly tabs?: readonly ExperimentalTab[];
}

/*
================
textOp

One line of the window's text pushed onto the op list.
================
*/
function textOp(
	ops: ChangelogOp[],
	value: string,
	rect: UiRect,
	color: Color,
	hAlign = 0
) {
	ops.push( { kind: "text", value, rect, color, hAlign, vAlign: 0 } );
}

/*
================
entryOp

One note: its date and area over the sentence it published.
================
*/
function entryOp(
	ops: ChangelogOp[],
	entry: ChangelogEntry,
	rect: UiRect,
	index: number,
	tabs: readonly ExperimentalTab[] | undefined
) {
	const candidate = tabs && guideForChangelogEntry( entry );
	const guide = tabs && candidate && locateExperimentalRow( tabs, candidate.key );
	const textWidth = guide ? rect[2] - SHOW_BUTTON_WIDTH - 8 : rect[2];
	textOp( ops, entry.date + "   " + entry.area, [ rect[0], rect[1], textWidth, 12 ], GOLD );
	textOp( ops, entry.text, [ rect[0], rect[1] + 14, textWidth, 14 ], WHITE );
	if ( guide ) {
		ops.push( {
			kind: "button",
			id: WHATS_NEW_SHOW_PREFIX + index,
			label: "Show me",
			rect: [ rect[0] + rect[2] - SHOW_BUTTON_WIDTH, rect[1] + 4, SHOW_BUTTON_WIDTH, SHOW_BUTTON_HEIGHT ]
		} );
	}
}

/*
================
changelogView

The whole window's content, back to front: the plate, then the newest
notes (or the loading/failed/empty line), then the footer.
================
*/
export function changelogView( input: ChangelogViewInput ): ChangelogOp[] {
	const ops: ChangelogOp[] = [];
	const [ox, oy] = input.origin;
	const state = input.state;
	if ( input.tile ) {
		ops.push( {
			kind: "tile",
			path: input.tile,
			rect: [ ox + 16, oy + 44, CHANGELOG_WIDTH - 32, CHANGELOG_HEIGHT - 96 ]
		} );
	}
	if ( state.status === "ready" ) drawNotes( ops, ox, oy, state, input.tabs );
	else if ( state.status === "failed" ) {
		textOp( ops, "The patch notes could not be loaded.", [ ox + 28, oy + 60, CHANGELOG_WIDTH - 56, 16 ], WHITE, 1 );
	} else {
		textOp( ops, "Loading the patch notes...", [ ox + 28, oy + 60, CHANGELOG_WIDTH - 56, 16 ], WHITE, 1 );
	}
	textOp(
		ops,
		"Newest first, from the patch notes the catalogue publishes.",
		[ ox + 28, oy + CHANGELOG_HEIGHT - 40, CHANGELOG_WIDTH - 56, 14 ],
		DIM
	);
	return ops;
}

/*
================
drawNotes

The release line and its notes, newest first, capped to the plate;
past the cap, a line says how many more are not shown.
================
*/
function drawNotes(
	ops: ChangelogOp[],
	ox: number,
	oy: number,
	state: ChangelogViewState,
	tabs: readonly ExperimentalTab[] | undefined
) {
	textOp( ops, "Release " + state.release, [ ox + 28, oy + 56, CHANGELOG_WIDTH - 56, 16 ], GOLD );
	if ( !state.entries.length ) {
		textOp( ops, "This release carries no notes.", [ ox + 28, oy + 84, CHANGELOG_WIDTH - 56, 16 ], DIM );
		return;
	}
	const newest = [ ...state.entries ].reverse();
	newest.slice( 0, MAX_LISTED ).forEach( ( entry, index ) => {
		entryOp(
			ops,
			entry,
			[ ox + 28, oy + 84 + index * ENTRY_HEIGHT, CHANGELOG_WIDTH - 56, ENTRY_HEIGHT ],
			index,
			tabs
		);
	} );
	if ( newest.length > MAX_LISTED ) {
		textOp(
			ops,
			"+ " + (newest.length - MAX_LISTED) + " older notes are not shown.",
			[ ox + 28, oy + 84 + MAX_LISTED * ENTRY_HEIGHT, CHANGELOG_WIDTH - 56, 14 ],
			DIM,
			1
		);
	}
}

/*
================
changelogPictures

Every picture the window may draw this frame, for the window's
resource admission: the plates.
================
*/
export function changelogPictures( ops: readonly ChangelogOp[] ): string[] {
	const out = new Set<string>();
	for ( const op of ops ) {
		if ( op.kind === "tile" ) out.add( op.path );
	}
	return [ ...out ];
}
