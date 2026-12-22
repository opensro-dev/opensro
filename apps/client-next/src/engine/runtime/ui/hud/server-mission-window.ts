/*
===========================================================================

server-mission-window.ts - the Server Mission panel, drawn

Port-only, custom (server SRO_SERVER_MISSIONS; owner F45, F47, spec §7;
redesign approved 2026-12-21). The gauge's globe opens it as the HUD's
panel "Server Mission": one movable window in the client's standard
frame (windowBox), in the Changelog window's look. The model is
serverMissionPanelModel's (foundation/ui/server-mission-panel.ts):

	CURRENT MISSION                              42:11 left
	Legendary Blacksmith                         12 / 20 items
	[==============            ]
	  ■ Enhance different equipment items ...
	  ■ Success starts a server event for everyone.
	EVENTS                                    [Collapse all]
	| - Enraged Unique Hunt          (LIVE)     2 / 4 alive |
	    ■ Enraged uniques roam the fields ...
	    Wave                                            1/2
	    (STR) Enraged Captain Ivy   Karakoram  [Show on map]
	| + Treasure Rush                (ENDED)                |
	-------------------------------------------------------
	Times are server time (20:14).   Select an event to fold it.

A section's strip folds it; a folded running event shows its one-line
summary. The lines scroll by whole lines past the screen's room with the
wheel and the client's standard scrollbar (chatScrollbar).

Performance (owner, 2026-12-21: "il ne faut pas un truc trop lourd"):
the laid-out lines are kept and measured again only when the model (a
new sync or the shown second, server-mission-hud.ts), the folds or the
width change; a frame with nothing new only paints the kept lines.

server-mission-hud.ts owns the state and calls this file, which owns its
layout cache and nothing else. The frame's window primitives come from
the coordinator (ServerMissionPaint); this file never imports frame.ts.

===========================================================================
*/
import type { ServerMissionBadgeTone, ServerMissionDetailTone } from "@/engine/contracts/server-mission";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type {
	ServerMissionBadge,
	ServerMissionPanelBlock,
	ServerMissionPanelDetail,
	ServerMissionPanelModel
} from "@/engine/foundation/ui/server-mission-panel";
import { textLines } from "@/engine/foundation/ui/text-lines";
import type { CloseControlId, UiAuthoredFrame } from "../frame/frame-contract";

type Color = UiQuad["color"];

// The panel's name: the HUD's panel slot, its close control and its
// remembered place.
export const SERVER_MISSION_PANEL = "Server Mission";
// The panel's controls: a section's strip (its key after the prefix),
// the fold-all button and a row's map button ("<key>:<row>").
export const SERVER_MISSION_FOLD_PREFIX = "server-mission-fold:";
export const SERVER_MISSION_FOLD_ALL_ID = "server-mission-fold-all";
export const SERVER_MISSION_MAP_PREFIX = "server-mission-map:";
// The scrollbar's id, its width with the gap before the lines, and its
// arrows' height (chatScrollbar draws a 16-pixel arrow at each end).
export const SERVER_MISSION_SCROLL_ID = "server-mission-scroll";
const PLACEMENT_NAME = "ServerMission";
const WIDTH = 540;
// The lines start under the title bar; the foot (a rule and one line)
// sits under them, above the frame's own foot.
const TOP = 48;
const FOOT = 30;
const BOTTOM = 18;
const SIDE = 24;
const LINE = 17;
const GAP = 8;
const STRIP = 26;
const STRIP_GAP = 4;
const SECTION_GAP = 6;
const BAR = 8;
const BAR_GAP = 6;
const ROW = 22;
const BULLET = 4;
const BULLET_TEXT = 14;
const INDENT = 20;
const BADGE_PAD = 6;
const BADGE_GAP = 8;
const BADGE_HEIGHT = 16;
const BUTTON_HEIGHT = 20;
const MAP_BUTTON = 92;
const FOLD_ALL_BUTTON = 100;
const RULE = 1;
// The section strip's fold sign, its jade edge and the text after it.
const SIGN_LEFT = 6;
const SIGN_WIDTH = 14;
const EDGE = 3;
const NAME_LEFT = 26;
const STRIP_TEXT = 5;
// The close button's offset from the window's top-right corner (the
// Unique History window's).
const CLOSE_RIGHT = 26;
const CLOSE_TOP = 10;
// The window's first place: centred, a third down the free height.
const INITIAL_DROP = 3;
// The space kept above and below the window when it reaches the screen's
// height; the lines scroll past it.
const SCREEN_MARGIN = 40;
const SCROLL_WIDTH = 20;
const SCROLL_ARROW = 16;
const ALIGN_CENTRE = 1;
const ALIGN_RIGHT = 2;
// The Changelog window's colours (changelog-view.ts).
const WHITE: Color = [ .95, .95, .92, 1 ];
const GOLD: Color = [ 1, .84, .48, 1 ];
const DIM: Color = [ .72, .76, .78, 1 ];
const JADE: Color = [ .45, .95, .84, 1 ];
const PLATE: Color = [ .04, .065, .09, .93 ];
const STRIP_COLOR: Color = [ .09, .16, .19, 1 ];
const OVER: Color = [ .13, .25, .28, 1 ];
const RULE_COLOR: Color = [ .24, .26, .26, 1 ];
const TRACK: Color = [ .04, .045, .05, 1 ];
const GREEN: Color = [ .47, .92, .47, 1 ];
const RED: Color = [ .95, .42, .38, 1 ];
const BLUE: Color = [ .55, .78, 1, 1 ];
// A row's value colour by its tone.
const TONE_COLORS: Readonly<Record<ServerMissionDetailTone, Color>> = { "": WHITE, good: GREEN, bad: RED, muted: DIM };
// A badge's plate and text by tone (STR red, INT blue; the mockup).
const BADGE_COLORS: Readonly<Record<ServerMissionBadgeTone, readonly [Color, Color]>> = {
	"": [ [ .16, .17, .18, 1 ], DIM ],
	muted: [ [ .16, .17, .18, 1 ], DIM ],
	good: [ [ .1, .25, .12, 1 ], GREEN ],
	bad: [ [ .29, .11, .09, 1 ], RED ],
	info: [ [ .09, .19, .29, 1 ], BLUE ]
};
// A section's state badge: its tone and its copy key.
const SECTION_BADGES: Readonly<Record<ServerMissionBadge, readonly [ServerMissionBadgeTone, string]>> = {
	live: [ "bad", "UIIT_PORT_SERVER_MISSION_BADGE_LIVE" ],
	upcoming: [ "info", "UIIT_PORT_SERVER_MISSION_BADGE_UPCOMING" ],
	ended: [ "muted", "UIIT_PORT_SERVER_MISSION_BADGE_ENDED" ],
	cancelled: [ "muted", "UIIT_PORT_SERVER_MISSION_BADGE_CANCELLED" ],
	completed: [ "good", "UIIT_PORT_SERVER_MISSION_BADGE_COMPLETED" ],
	failed: [ "bad", "UIIT_PORT_SERVER_MISSION_BADGE_FAILED" ]
};

/*
================
ServerMissionPaint

The frame's window primitives, lent by ui.ts, their owner.
================
*/
export interface ServerMissionPaint {
	beginWindow( frame: UiAuthoredFrame ): readonly [number, number, number, number];
	endWindow( frame: UiAuthoredFrame, mark: readonly [number, number, number, number], owner?: string ): void;
	windowOrigin( frame: UiAuthoredFrame, spec: { name: string; initial: UiRect; } ): UiRect;
	windowBox(
		frame: UiAuthoredFrame,
		spec: { title: string; x: number; y: number; width: number; height: number; }
	): void;
	closeButton( frame: UiAuthoredFrame, x: number, y: number, id: CloseControlId ): void;
}

/*
================
ServerMissionList

What the window drew of its lines, for the hud's wheel and thumb: the
lines' rect, how many lines there are, the first one drawn and the
highest first line (0 when all fit), and the thumb's travel (0 without a
scrollbar).
================
*/
export interface ServerMissionList {
	readonly rect: UiRect;
	readonly total: number;
	readonly first: number;
	readonly lastFirst: number;
	readonly travel: number;
}

/*
================
ServerMissionWindowInput

One frame's panel: the model, the fold test and its version (bumped at
each fold), the first line asked for, and the HUD's copy.
================
*/
export interface ServerMissionWindowInput {
	readonly model: ServerMissionPanelModel;
	readonly folded: ( key: string ) => boolean;
	readonly foldsVersion: number;
	readonly firstLine: number;
	readonly copy: ( key: string ) => string;
}

/*
================
Item

One draw item of a laid-out line, at x and y from the line's top-left:
a text, a solid fill (hover: its colour while the pointer is on id), or
a control's rect.
================
*/
type Item =
	| {
		readonly kind: "text";
		readonly x: number;
		readonly y: number;
		readonly w: number;
		readonly h: number;
		readonly value: string;
		readonly color: Color;
		readonly align: number;
	}
	| {
		readonly kind: "fill";
		readonly x: number;
		readonly y: number;
		readonly w: number;
		readonly h: number;
		readonly color: Color;
		readonly hover?: string;
	}
	| {
		readonly kind: "control";
		readonly x: number;
		readonly y: number;
		readonly w: number;
		readonly h: number;
		readonly id: string;
		readonly label: string;
	};

interface Line {
	readonly height: number;
	readonly items: readonly Item[];
}

/*
================
Layout

What a layout pass needs: the lines' width, the text measure, the
model's copy and folds.
================
*/
interface Layout {
	readonly width: number;
	readonly measure: ( value: string ) => number;
	readonly input: ServerMissionWindowInput;
}

/*
================
text
================
*/
function text( x: number, y: number, w: number, value: string, color: Color, align = 0 ): Item {
	return { kind: "text", x, y, w, h: LINE, value, color, align };
}

/*
================
badgeItems

A badge's plate and text ending at right; returns them with the
plate's left edge.
================
*/
function badgeItems( layout: Layout, label: string, tone: ServerMissionBadgeTone, right: number, y: number ) {
	const [plate, ink] = BADGE_COLORS[tone];
	const w = layout.measure( label ) + 2 * BADGE_PAD;
	const x = right - w;
	const items: Item[] = [
		{ kind: "fill", x, y, w, h: BADGE_HEIGHT, color: plate },
		{ kind: "text", x, y, w, h: BADGE_HEIGHT, value: label, color: ink, align: ALIGN_CENTRE }
	];
	return { items, left: x };
}

/*
================
buttonItems

A text button (the Changelog's toggle): its plate, lit under the
pointer, its gold label and its control.
================
*/
function buttonItems( id: string, label: string, x: number, y: number, w: number ): Item[] {
	return [
		{ kind: "fill", x, y, w, h: BUTTON_HEIGHT, color: STRIP_COLOR, hover: id },
		{ kind: "text", x, y, w, h: BUTTON_HEIGHT, value: label, color: GOLD, align: ALIGN_CENTRE },
		{ kind: "control", x, y, w, h: BUTTON_HEIGHT, id, label }
	];
}

/*
================
bulletLine

One wrapped line of a bullet: its text, after the gold square on the
bullet's first line.
================
*/
function bulletLine( value: string, first: boolean, left: number, width: number, color: Color ): Line {
	const items: Item[] = [ text( left + BULLET_TEXT, 0, width, value, color ) ];
	if ( first ) items.push( { kind: "fill", x: left + 2, y: (LINE - BULLET) / 2, w: BULLET, h: BULLET, color: GOLD } );
	return { height: LINE, items };
}

/*
================
bulletLines

A block's bullets wrapped at the lines' width, from left; the accent
bullet in jade.
================
*/
function bulletLines( layout: Layout, block: ServerMissionPanelBlock, left: number ): Line[] {
	const width = layout.width - left - BULLET_TEXT;
	return block.bullets.flatMap( bullet =>
		textLines( bullet.text, width, layout.measure ).map( ( value, i ) =>
			bulletLine( value, i === 0, left, width, bullet.accent ? JADE : WHITE )
		)
	);
}

/*
================
barLine

A block's bar: its track, then its fill at ratio.
================
*/
function barLine( layout: Layout, ratio: number, left: number ): Line {
	const w = layout.width - left;
	return {
		height: BAR + BAR_GAP,
		items: [
			{ kind: "fill", x: left, y: 0, w, h: BAR, color: TRACK },
			{ kind: "fill", x: left, y: 0, w: Math.round( w * ratio ), h: BAR, color: JADE }
		]
	};
}

/*
================
counterText

A block's counter with its unit ("12 / 20 items").
================
*/
function counterText( block: ServerMissionPanelBlock ): string {
	return block.unit && block.counter ? block.counter + " " + block.unit : block.counter;
}

/*
================
missionLines

The mission block: its label and countdown, name with its counter (and
its badge once ended), bar and bullets. No mission: one note.
================
*/
function missionLines( layout: Layout ): Line[] {
	const { model, copy } = layout.input;
	const mission = model.mission;
	if ( !mission ) {
		return [ {
			height: LINE,
			items: [ text( 0, 0, layout.width, copy( "UIIT_PORT_SERVER_MISSION_NONE" ), DIM ) ]
		} ];
	}
	const head: Item[] = [ text( 0, 0, layout.width, model.missionLabel, GOLD ) ];
	if ( model.clock ) head.push( text( 0, 0, layout.width, model.clock, WHITE, ALIGN_RIGHT ) );
	let right = layout.width;
	const name: Item[] = [];
	if ( mission.badge ) {
		const [tone, key] = SECTION_BADGES[mission.badge];
		const badge = badgeItems( layout, copy( key ), tone, right, 1 );
		name.push( ...badge.items );
		right = badge.left - BADGE_GAP;
	}
	name.push(
		text( 0, 0, right, counterText( mission ), GOLD, ALIGN_RIGHT ),
		text( 0, 0, right, mission.name, WHITE )
	);
	const lines: Line[] = [ { height: LINE + 2, items: head }, { height: LINE + 4, items: name } ];
	if ( mission.ratio !== null ) lines.push( barLine( layout, mission.ratio, 0 ) );
	return [ ...lines, ...bulletLines( layout, mission, 0 ) ];
}

/*
================
stripLine

An event's strip: its fold sign, name, state badge and counter; the
whole strip folds the section.
================
*/
function stripLine( layout: Layout, block: ServerMissionPanelBlock, folded: boolean ): Line {
	const id = SERVER_MISSION_FOLD_PREFIX + block.key;
	const width = layout.width;
	const items: Item[] = [
		{ kind: "fill", x: 0, y: 0, w: width, h: STRIP, color: STRIP_COLOR, hover: id },
		{ kind: "fill", x: 0, y: 0, w: EDGE, h: STRIP, color: JADE },
		text( SIGN_LEFT, STRIP_TEXT, SIGN_WIDTH, folded ? "+" : "-", JADE, ALIGN_CENTRE )
	];
	const counter = counterText( block );
	let right = width - SIGN_LEFT;
	if ( counter ) {
		items.push( text( 0, STRIP_TEXT, right, counter, WHITE, ALIGN_RIGHT ) );
		right -= layout.measure( counter ) + BADGE_GAP;
	}
	if ( block.badge ) {
		const [tone, key] = SECTION_BADGES[block.badge];
		const badge = badgeItems( layout, layout.input.copy( key ), tone, right, (STRIP - BADGE_HEIGHT) / 2 );
		items.push( ...badge.items );
		right = badge.left - BADGE_GAP;
	}
	items.push( text( NAME_LEFT, STRIP_TEXT, right - NAME_LEFT, block.name, JADE ) );
	items.push( { kind: "control", x: 0, y: 0, w: width, h: STRIP, id, label: block.name } );
	return { height: STRIP + STRIP_GAP, items };
}

/*
================
factLine

A plain detail: its label dim on the left, its value in its tone on the
right.
================
*/
function factLine( layout: Layout, fact: ServerMissionPanelDetail ): Line {
	const w = layout.width - INDENT;
	return {
		height: LINE,
		items: [
			text( INDENT, 0, w, fact.label, DIM ),
			text( INDENT, 0, w, fact.value, TONE_COLORS[fact.tone], ALIGN_RIGHT )
		]
	};
}

/*
================
rowLine

A row with a badge or a zone: its badge, label and value, then its
"Show on map" button when its zone is known.
================
*/
function rowLine( layout: Layout, block: ServerMissionPanelBlock, row: ServerMissionPanelDetail, index: number ): Line {
	const items: Item[] = [];
	let left = INDENT, right = layout.width;
	if ( row.zone ) {
		const id = SERVER_MISSION_MAP_PREFIX + block.key + ":" + index;
		items.push(
			...buttonItems(
				id,
				layout.input.copy( "UIIT_PORT_SERVER_MISSION_SHOW_ON_MAP" ),
				right - MAP_BUTTON,
				1,
				MAP_BUTTON
			)
		);
		right -= MAP_BUTTON + BADGE_GAP;
	}
	if ( row.badge ) {
		const w = layout.measure( row.badge ) + 2 * BADGE_PAD;
		const badge = badgeItems( layout, row.badge, row.badgeTone, left + w, (ROW - BADGE_HEIGHT) / 2 );
		items.push( ...badge.items );
		left += w + BADGE_GAP;
	}
	const y = (ROW - LINE) / 2;
	items.push(
		text( left, y, right - left, row.label, WHITE ),
		text( left, y, right - left, row.value, TONE_COLORS[row.tone], ALIGN_RIGHT )
	);
	return { height: ROW, items };
}

/*
================
eventLines

One event section: its strip, then folded its summary, open its bar,
bullets, facts and rows.
================
*/
function eventLines( layout: Layout, block: ServerMissionPanelBlock ): Line[] {
	const folded = layout.input.folded( block.key );
	const lines = [ stripLine( layout, block, folded ) ];
	if ( folded ) {
		if ( block.summary ) {
			lines.push( {
				height: LINE,
				items: [ text( NAME_LEFT, 0, layout.width - NAME_LEFT, block.summary, DIM ) ]
			} );
		}
		return [ ...lines, { height: SECTION_GAP, items: [] } ];
	}
	if ( block.ratio !== null ) lines.push( barLine( layout, block.ratio, INDENT ) );
	lines.push( ...bulletLines( layout, block, INDENT / 2 ) );
	lines.push( ...block.facts.map( fact => factLine( layout, fact ) ) );
	lines.push( ...block.rows.map( ( row, i ) => rowLine( layout, block, row, i ) ) );
	return [ ...lines, { height: SECTION_GAP, items: [] } ];
}

/*
================
layoutLines

The whole panel's lines at a width: the mission, then the events under
their heading and fold-all button.
================
*/
function layoutLines( layout: Layout ): Line[] {
	const { model, copy, folded } = layout.input;
	const lines = missionLines( layout );
	if ( model.events.length === 0 ) return lines;
	const open = model.events.some( block => !folded( block.key ) );
	const label = copy( open ? "UIIT_PORT_SERVER_MISSION_COLLAPSE_ALL" : "UIIT_PORT_SERVER_MISSION_EXPAND_ALL" );
	const heading: Item[] = [
		text( 0, (BUTTON_HEIGHT - LINE) / 2, layout.width, copy( "UIIT_PORT_SERVER_MISSION_EVENTS_HEADING" ), GOLD ),
		...buttonItems( SERVER_MISSION_FOLD_ALL_ID, label, layout.width - FOLD_ALL_BUTTON, 0, FOLD_ALL_BUTTON )
	];
	lines.push( { height: GAP, items: [] }, { height: BUTTON_HEIGHT + GAP, items: heading } );
	for ( const block of model.events ) lines.push( ...eventLines( layout, block ) );
	return lines;
}

/*
================
linesHeight
================
*/
function linesHeight( lines: readonly Line[] ): number {
	return lines.reduce( ( sum, line ) => sum + line.height, 0 );
}

/*
================
lastFirstLine

The highest first line that still fills the lines' height to the end:
0 when every line fits.
================
*/
function lastFirstLine( lines: readonly Line[], height: number ): number {
	let used = 0;
	for ( let i = lines.length - 1; i >= 0; i-- ) {
		used += lines[i]!.height;
		if ( used > height ) return i + 1;
	}
	return 0;
}

/*
================
paintItem

One item at the line's origin x, y: fills and texts as quads, controls
as the frame's buttons.
================
*/
function paintItem( frame: UiAuthoredFrame, item: Item, x: number, y: number ) {
	const rect: UiRect = [ x + item.x, y + item.y, item.w, item.h ];
	if ( item.kind === "fill" ) {
		const color = item.hover && frame.hover === item.hover ? OVER : item.color;
		frame.quads.push( { rect, texture: "", uv: [ 0, 0, 1, 1 ], color, clip: frame.full } );
	} else if ( item.kind === "text" ) {
		if ( item.value ) {
			frame.quads.push(
				...frame.text.quads( item.value, rect, frame.full, item.color, { hAlign: item.align, vAlign: 1 } )
			);
		}
	} else {
		frame.controls.push( { kind: "button", id: item.id, label: item.label, rect } );
	}
}

/*
================
paintLines

The lines from first down the lines' rect, each whole or not at all.
================
*/
function paintLines( frame: UiAuthoredFrame, lines: readonly Line[], first: number, area: UiRect ) {
	let y = area[1];
	for ( let i = first; i < lines.length; i++ ) {
		const line = lines[i]!;
		if ( y + line.height > area[1] + area[3] ) break;
		for ( const item of line.items ) paintItem( frame, item, area[0], y );
		y += line.height;
	}
}

/*
================
paintFoot

The rule under the lines, the server-time line and the fold hint.
================
*/
function paintFoot( frame: UiAuthoredFrame, input: ServerMissionWindowInput, x: number, y: number, width: number ) {
	frame.quads.push( {
		rect: [ x, y, width, RULE ],
		texture: "",
		uv: [ 0, 0, 1, 1 ],
		color: RULE_COLOR,
		clip: frame.full
	} );
	const r: UiRect = [ x, y + GAP, width, LINE ];
	frame.quads.push( ...frame.text.quads( input.model.foot, r, frame.full, DIM, { vAlign: 1 } ) );
	if ( input.model.events.length === 0 ) return;
	const hint = input.copy( "UIIT_PORT_SERVER_MISSION_FOLD_HINT" );
	frame.quads.push( ...frame.text.quads( hint, r, frame.full, DIM, { hAlign: ALIGN_RIGHT, vAlign: 1 } ) );
}

/*
================
createServerMissionWindow

The panel's drawer with its layout cache: the lines laid out for the
last model, fold version and room, reused while all three hold.
================
*/
export function createServerMissionWindow() {
	let kept: { model: ServerMissionPanelModel; folds: number; room: number; lines: Line[]; scrolls: boolean; } | null =
		null;
	/*
	================
	layoutFor

	The lines for a room, and whether they scroll (then laid out again
	beside the scrollbar), measured again only when the model, the folds
	or the room changed: a scrolling panel keeps its narrower lines too.
	================
	*/
	function layoutFor( frame: UiAuthoredFrame, input: ServerMissionWindowInput, room: number ) {
		if ( kept && kept.model === input.model && kept.folds === input.foldsVersion && kept.room === room ) {
			return kept;
		}
		const measure = ( value: string ) => frame.text.run( value ).width;
		let lines = layoutLines( { width: WIDTH - 2 * SIDE, measure, input } );
		const scrolls = linesHeight( lines ) > room;
		if ( scrolls ) lines = layoutLines( { width: WIDTH - 2 * SIDE - SCROLL_WIDTH, measure, input } );
		kept = { model: input.model, folds: input.foldsVersion, room, lines, scrolls };
		return kept;
	}
	return {
		/*
		================
		draw

		The panel with its title, its lines from firstLine (clamped), its
		foot and its close button, at its remembered place; a scrollbar
		when the lines pass the screen's room. Returns what it drew of
		the lines.
		================
		*/
		draw( frame: UiAuthoredFrame, paint: ServerMissionPaint, input: ServerMissionWindowInput ): ServerMissionList {
			const room = Math.max( LINE, frame.h - 2 * SCREEN_MARGIN - TOP - FOOT - BOTTOM );
			const { lines, scrolls } = layoutFor( frame, input, room );
			const shown = scrolls ? room : linesHeight( lines );
			const height = TOP + shown + FOOT + BOTTOM;
			const mark = paint.beginWindow( frame );
			const at = paint.windowOrigin( frame, {
				name: PLACEMENT_NAME,
				initial: [ (frame.w - WIDTH) / 2, Math.max( 0, (frame.h - height) / INITIAL_DROP ), WIDTH, height ]
			} );
			paint.windowBox( frame, {
				title: input.copy( "UIIT_PORT_SERVER_MISSION_TITLE" ),
				x: at[0],
				y: at[1],
				width: at[2],
				height: at[3]
			} );
			paint.closeButton(
				frame,
				at[0] + at[2] - CLOSE_RIGHT,
				at[1] + CLOSE_TOP,
				panelCloseId( SERVER_MISSION_PANEL )
			);
			const plate: UiRect = [ at[0] + SIDE / 2, at[1] + TOP - GAP, at[2] - SIDE, shown + FOOT + GAP ];
			frame.quads.push( { rect: plate, texture: "", uv: [ 0, 0, 1, 1 ], color: PLATE, clip: frame.full } );
			const area: UiRect = [ at[0] + SIDE, at[1] + TOP, at[2] - 2 * SIDE - (scrolls ? SCROLL_WIDTH : 0), shown ];
			const lastFirst = scrolls ? lastFirstLine( lines, shown ) : 0;
			const first = Math.min( lastFirst, Math.max( 0, input.firstLine ) );
			paintLines( frame, lines, first, area );
			paintFoot( frame, input, area[0], area[1] + shown + GAP / 2, at[2] - 2 * SIDE );
			let travel = 0;
			if ( scrolls ) {
				const track: UiRect = [
					area[0] + area[2] + SCROLL_WIDTH - SCROLL_ARROW,
					area[1] + SCROLL_ARROW,
					SCROLL_ARROW,
					shown - 3 * SCROLL_ARROW
				];
				const bar = chatScrollbar(
					SERVER_MISSION_SCROLL_ID,
					track,
					lines.length,
					lines.length - lastFirst,
					lastFirst - first,
					frame.resources.size,
					frame.full,
					frame.hover,
					frame.pressed
				);
				frame.paths.push( ...bar.paths );
				frame.quads.push( ...bar.quads );
				frame.controls.push( ...bar.controls );
				travel = bar.travel;
			}
			paint.endWindow( frame, mark, "server-mission" );
			return { rect: area, total: lines.length, first, lastFirst, travel };
		}
	};
}
