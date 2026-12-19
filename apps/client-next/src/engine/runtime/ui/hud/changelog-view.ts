/*
===========================================================================

changelog-view.ts - the Changelog window as draw operations

Port-only, not native (#4962). Turns the published catalogue state
(hud/changelog-hud.ts) into a flat list of draw operations; the
renderer (ui.ts) paints them with its ordinary primitives and owns
nothing else of the window. The plates are the native option window's
tile (GDR_OPTION_BGTILE, a CIFNormalTile), as the Event Calendar's are.

Groups notes by topic with guided settings first and scrolls the complete list.

===========================================================================
*/

import { normalTile } from "@/engine/foundation/ui/normal-tile";
import type { UiFrame } from "../frame/frame-contract";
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
// The list scrolls in complete text lines so partial glyphs never escape its plate.
const LINE = 17;
const VIEW = 16;
const BODY_TOP = 82;
const LEFT = 24;
const TRACK_X = CHANGELOG_WIDTH - 37;
const WIDTH = TRACK_X - LEFT - 8;
const GUTTER = 28;
const MIN_THUMB = 24;
const SHOW_BUTTON_WIDTH = 76;
const SHOW_BUTTON_HEIGHT = 22;
const SHOW_ROOM = SHOW_BUTTON_WIDTH + 12;
const WHEEL_LINES = 3;
const CATEGORY = "notes-section:";
const TOGGLE = "notes-toggle-all";
const THUMB = "notes-scroll-thumb";
const NEXT = "notes-next";
const PREVIOUS = "notes-previous";
const HASH = /^[a-f0-9]{40}$/i;
const SHORT_HASH = 8;
const WHITE: Color = [ .95, .95, .92, 1 ];
const GOLD: Color = [ 1, .84, .48, 1 ];
const DIM: Color = [ .72, .76, .78, 1 ];
const JADE: Color = [ .45, .95, .84, 1 ];
const PANEL: Color = [ .04, .065, .09, .93 ];
const STRIP: Color = [ .09, .16, .19, 1 ];
const OVER: Color = [ .13, .25, .28, 1 ];
const LINE_COLOR: Color = [ .24, .26, .26, 1 ];
const SCROLL_COLOR: Color = [ .71, .58, .34, 1 ];
const TRACK: Color = [ .04, .045, .05, 1 ];
const HEADER_LINES = 2;
const FALLBACK_LETTER = 7;

type Measure = ( value: string ) => number;
interface NoteRow {
	index: number;
	guide: boolean;
	lines: string[];
}
type Section = { area: string; rows: NoteRow[]; };

/*
================
wrapNote

Use the same glyph advance as the painter. Even long unbroken words wrap.
================
*/
export function wrapNote( value: string, width: number, measure: Measure ): string[] {
	const lines: string[] = [];
	let rest = value.trim();
	while ( rest && measure( rest ) > width ) {
		let low = 1, high = rest.length;
		while ( high - low > 1 ) {
			const mid = Math.floor( (low + high) / 2 );
			if ( measure( rest.slice( 0, mid ) ) > width ) high = mid;
			else low = mid;
		}
		const space = rest.lastIndexOf( " ", low );
		const end = space > 0 ? space : low;
		lines.push( rest.slice( 0, end ) );
		rest = rest.slice( end ).trimStart();
	}
	if ( rest ) lines.push( rest );
	return lines;
}

/*
================
sectionsFor

Keep the original newest-first index for guide actions after grouping.
================
*/
function sectionsFor( input: ChangelogViewInput ): Section[] {
	const groups = new Map<string, NoteRow[]>();
	const measure = input.measure ?? (( value: string ) => value.length * FALLBACK_LETTER);
	const entries = input.state.entries;
	for ( let index = 0; index < entries.length; index++ ) {
		const entry = entries[entries.length - index - 1]!;
		const candidate = input.tabs && guideForChangelogEntry( entry );
		const guide = !!(input.tabs && candidate && locateExperimentalRow( input.tabs, candidate.key ));
		const width = WIDTH - GUTTER - (guide ? SHOW_ROOM : 0);
		const area = entry.text.startsWith( "Quests: " ) ? "Quests" : entry.area;
		const rows = groups.get( area ) ?? [];
		const row = { index, guide, lines: wrapNote( entry.text.replace( /^Quests: /, "" ), width, measure ) };
		if ( guide ) rows.unshift( row );
		else rows.push( row );
		groups.set( area, rows );
	}
	return Array.from( groups, ( [area, rows] ) => ({ area, rows }) );
}

/*
================
createNoteList

One instance per HUD. Preserve the reader's place when returning from a guide.
================
*/
export function createNoteList() {
	let release = "", offset = 0, range = 0, travel = 0;
	let groups: Section[] = [];
	let source: readonly ChangelogEntry[] | undefined;
	let guides: ChangelogViewInput["tabs"];
	const collapsed = new Set<string>();
	/*
	================
	move

	Retain fractional drag distance until layout snaps to a complete line.
	================
	*/
	function move( delta: number ) {
		offset = Math.min( range, Math.max( 0, offset + delta ) );
	}
	return {
		collapsed,
		/*
		================
		layout

		Cache measured rows and derive thumb travel from the expanded sections.
		================
		*/
		layout( input: ChangelogViewInput ) {
			if ( release !== input.state.release ) {
				release = input.state.release;
				offset = 0;
				collapsed.clear();
			}
			const key = input.tabs;
			if ( source !== input.state.entries || guides !== key ) {
				groups = sectionsFor( input );
				source = input.state.entries;
				guides = key;
			}
			let total = groups.length * HEADER_LINES;
			for ( const group of groups ) {
				if ( collapsed.has( group.area ) ) continue;
				for ( const row of group.rows ) total += row.lines.length + 1;
			}
			range = Math.max( 0, total - VIEW );
			move( 0 );
			const track = LINE * (VIEW - 2);
			const thumb = Math.max( MIN_THUMB, Math.round( track * VIEW / Math.max( VIEW, total ) ) );
			travel = track - thumb;
			return {
				groups,
				start: Math.round( offset ),
				range,
				thumb,
				top: range ? Math.round( offset * travel / range ) : 0
			};
		},
		/*
		================
		activate

		Handle only the controls owned by this list.
		================
		*/
		activate( id: string ) {
			if ( id === NEXT || id === PREVIOUS ) move( id === NEXT ? 1 : -1 );
			else if ( id === TOGGLE ) {
				if ( collapsed.size ) collapsed.clear();
				else groups.forEach( group => collapsed.add( group.area ) );
				offset = 0;
			} else if ( id.startsWith( CATEGORY ) ) {
				const area = id.slice( CATEGORY.length );
				if ( !collapsed.delete( area ) ) collapsed.add( area );
			} else return false;
			return true;
		},
		/*
		================
		wheel

		Advance by a few lines per wheel notch.
		================
		*/
		wheel( delta: number ) {
			move( Math.sign( delta ) * WHEEL_LINES );
		},
		/*
		================
		drag

		Map thumb movement to the full scroll range.
		================
		*/
		drag( id: string, dy: number ) {
			if ( id !== THUMB || !travel ) return false;
			move( dy * range / travel );
			return true;
		}
	};
}

/*
================
ChangelogOp

One draw operation, in screen pixels: a repeating picture tile or a
line of text, control or guide action.
================
*/
export type ChangelogOp =
	| { readonly kind: "fill"; readonly rect: UiRect; readonly color: Color; }
	| {
		readonly kind: "control";
		readonly rect: UiRect;
		readonly id: string;
		readonly label: string;
		readonly draggable?: boolean;
	}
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
	readonly list?: ReturnType<typeof createNoteList>;
	readonly hover?: string | null;
	readonly measure?: Measure;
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
	if ( state.status === "ready" ) drawNotes( ops, input );
	else if ( state.status === "failed" ) {
		textOp( ops, "The patch notes could not be loaded.", [ ox + 28, oy + 60, CHANGELOG_WIDTH - 56, 16 ], WHITE, 1 );
	} else {
		textOp( ops, "Loading the patch notes...", [ ox + 28, oy + 60, CHANGELOG_WIDTH - 56, 16 ], WHITE, 1 );
	}
	return ops;
}

/*
================
paintRow

Only expose a guide button while its full target fits the plate.
================
*/
function paintRow( ops: ChangelogOp[], row: NoteRow, x: number, y: number, line: number ) {
	const top = y + line * LINE;
	if ( line >= 0 && line < VIEW ) ops.push( { kind: "fill", rect: [ x + 8, top + 6, 4, 4 ], color: GOLD } );
	row.lines.forEach( ( value, i ) => {
		if ( line + i < 0 || line + i >= VIEW ) return;
		textOp( ops, value, [ x + 20, top + i * LINE, WIDTH - GUTTER - (row.guide ? SHOW_ROOM : 0), LINE ], WHITE );
	} );
	if ( row.guide && line >= 0 && line + 1 < VIEW ) {
		ops.push( {
			kind: "button",
			id: WHATS_NEW_SHOW_PREFIX + row.index,
			label: "Show me",
			rect: [ x + WIDTH - SHOW_ROOM + 4, top - 3, SHOW_BUTTON_WIDTH, SHOW_BUTTON_HEIGHT ]
		} );
	}
}

/*
================
paintSection

A section can be folded independently. Sections keep their own count.
================
*/
function paintSection(
	ops: ChangelogOp[],
	group: Section,
	x: number,
	y: number,
	line: number,
	folded: boolean,
	hover?: string | null
) {
	const id = CATEGORY + group.area;
	const top = y + line * LINE;
	if ( line >= 0 && line < VIEW - 1 ) {
		const rect: UiRect = [ x, top, WIDTH, LINE + 8 ];
		ops.push( { kind: "fill", rect, color: hover === id ? OVER : STRIP } );
		ops.push( { kind: "fill", rect: [ x, top, 3, rect[3] ], color: JADE } );
		textOp( ops, folded ? "+" : "-", [ x + 5, top + 5, 18, LINE ], JADE, 1 );
		textOp( ops, group.area, [ x + 28, top + 5, WIDTH - 90, LINE ], JADE );
		textOp( ops, String( group.rows.length ), [ x + WIDTH - 34, top + 5, 26, LINE ], WHITE, 1 );
		ops.push( { kind: "control", id, label: (folded ? "Expand " : "Collapse ") + group.area, rect } );
	}
	line += HEADER_LINES;
	if ( folded ) return line;
	for ( const row of group.rows ) {
		if ( line >= VIEW ) break;
		paintRow( ops, row, x, y, line );
		line += row.lines.length + 1;
	}
	return line;
}

/*
================
drawNotes

Headers, wrapped rows and the scrollbar use the same measured line range.
================
*/
function drawNotes( ops: ChangelogOp[], input: ChangelogViewInput ) {
	const [ox, oy] = input.origin;
	const x = ox + LEFT, y = oy + BODY_TOP;
	const list = input.list ?? createNoteList();
	const { groups, start, range, thumb, top } = list.layout( input );
	const { entries, release } = input.state;
	const tag = HASH.test( release ) ? release.slice( 0, SHORT_HASH ) : release;
	ops.push( { kind: "fill", rect: [ ox + 16, oy + 42, CHANGELOG_WIDTH - 32, CHANGELOG_HEIGHT - 88 ], color: PANEL } );
	textOp( ops, "Release " + tag, [ x + 4, oy + 54, 185, LINE ], GOLD );
	if ( !entries.length ) {
		textOp( ops, "This release carries no notes.", [ x, y, WIDTH, LINE ], DIM );
		return;
	}
	textOp(
		ops,
		entries[entries.length - 1]!.date + "    /    " + entries.length + " changes",
		[ x + 190, oy + 54, 238, LINE ],
		WHITE,
		1
	);
	const toggle = list.collapsed.size ? "Expand all" : "Collapse all";
	const toggleRect: UiRect = [ x + WIDTH - 85, oy + 50, 100, SHOW_BUTTON_HEIGHT ];
	ops.push( { kind: "fill", rect: toggleRect, color: input.hover === TOGGLE ? OVER : STRIP } );
	textOp( ops, toggle, [ toggleRect[0], oy + 54, toggleRect[2], LINE ], GOLD, 1 );
	ops.push( { kind: "control", id: TOGGLE, label: toggle, rect: toggleRect } );
	let line = -start;
	for ( const group of groups ) {
		if ( line >= VIEW ) break;
		line = paintSection( ops, group, x, y, line, list.collapsed.has( group.area ), input.hover );
	}
	ops.push( { kind: "fill", rect: [ x, y + VIEW * LINE + 6, WIDTH, 1 ], color: LINE_COLOR } );
	textOp( ops, "Select a section to fold it.", [ x, oy + CHANGELOG_HEIGHT - 38, 250, LINE ], DIM );
	if ( !range ) return;
	const track = ox + TRACK_X;
	ops.push( { kind: "fill", rect: [ track, y, LINE, VIEW * LINE ], color: TRACK } );
	for ( const id of [ PREVIOUS, NEXT ] ) {
		const rect: UiRect = [ track, id === PREVIOUS ? y : y + LINE * (VIEW - 1), LINE, LINE ];
		textOp( ops, id === PREVIOUS ? "^" : "v", rect, GOLD, 1 );
		ops.push( { kind: "control", id, label: id === PREVIOUS ? "Scroll up" : "Scroll down", rect } );
	}
	const rect: UiRect = [ track + 2, y + LINE + top, LINE - 4, thumb ];
	ops.push( { kind: "fill", rect, color: input.hover === THUMB ? GOLD : SCROLL_COLOR } );
	ops.push( { kind: "control", id: THUMB, label: "Scroll notes", rect, draggable: true } );
	textOp(
		ops,
		start === range ? "End of notes" : "Scroll for more",
		[ x + WIDTH - 120, oy + CHANGELOG_HEIGHT - 38, 120, LINE ],
		GOLD,
		1
	);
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

/*
================
drawChangelog

Use the window frame's own text advances for both layout and painting.
================
*/
export function drawChangelog(
	frame: UiFrame,
	paint: Pick<
		typeof import("../frame/frame"),
		"beginWindow" | "endWindow" | "windowOrigin" | "windowBox" | "closeButton" | "button"
	>,
	input: Omit<ChangelogViewInput, "origin">
) {
	const mark = paint.beginWindow( frame );
	const width = CHANGELOG_WIDTH, height = CHANGELOG_HEIGHT;
	const [x, y] = paint.windowOrigin( frame, {
		name: "Changelog",
		initial: [
			(frame.w - width) / 2,
			(frame.h - height) / 2,
			width,
			height
		]
	} );
	paint.windowBox( frame, { title: "Changelog", x, y, width, height } );
	paint.closeButton( frame, x + width - 26, y + 10, "close-window:Changelog" );
	const ops = changelogView( { ...input, origin: [ x, y ] } );
	frame.paths.push( ...changelogPictures( ops ) );
	const { quads, controls, resources, full, text } = frame;
	for ( const op of ops ) {
		if ( op.kind === "tile" ) {
			quads.push( ...normalTile( op.rect, op.path, resources.size( op.path ), full ) );
		} else if ( op.kind === "text" ) {
			quads.push( ...text.quads( op.value, op.rect, op.rect, op.color, {
				hAlign: op.hAlign,
				vAlign: op.vAlign
			} ) );
		} else if ( op.kind === "fill" ) {
			quads.push( { rect: op.rect, texture: "", uv: [ 0, 0, 1, 1 ], color: op.color, clip: full } );
		} else if ( op.kind === "control" ) {
			controls.push( { ...op, kind: "button" } );
		} else if ( op.kind === "button" ) {
			paint.button( frame, { id: op.id, value: op.label, x: op.rect[0], y: op.rect[1], width: op.rect[2] } );
		}
	}
	paint.endWindow( frame, mark );
}
