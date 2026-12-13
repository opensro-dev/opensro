/*
===========================================================================

server-mission-window.ts - the Server Mission panel, drawn

Port-only, custom (server SRO_SERVER_MISSIONS; owner F45, F47, spec §7).
The gauge's globe opens it as the HUD's panel "Server Mission": one
movable window in the client's standard frame (windowBox), no tabs, no
history, updated in place. Its lines are serverMissionPanel's
(foundation/ui/server-mission.ts): the mission or its cooldown, every
live event and the ended events of this mission. A description wraps to
the window's width; a running event's detail line puts its value on the
right (under its label when both do not fit). The window grows with its
lines up to the screen's height less a margin; past it the lines scroll
with the wheel and the client's standard scrollbar (chatScrollbar), by
whole lines.

server-mission-hud.ts owns the state and calls this file, which lays the
lines out and owns nothing. The frame's window primitives come from the
coordinator (ServerMissionPaint); this file never imports frame.ts.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { ServerMissionPanelRow, ServerMissionPanelTone } from "@/engine/foundation/ui/server-mission";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { textLines } from "@/engine/foundation/ui/text-lines";
import type { CloseControlId, UiAuthoredFrame } from "../frame/frame-contract";

// The panel's name: the HUD's panel slot, its close control and its
// remembered place.
export const SERVER_MISSION_PANEL = "Server Mission";
const PLACEMENT_NAME = "ServerMission";
const WIDTH = 320;
// The lines start under the title bar and stop above the frame's foot.
const TOP = 44;
const BOTTOM = 20;
const SIDE = 20;
const LINE_HEIGHT = 16;
const GAP_HEIGHT = 8;
// The close button's offset from the window's top-right corner (the
// Unique History window's).
const CLOSE_RIGHT = 26;
const CLOSE_TOP = 10;
// The window's first place: centred, a third down the free height.
const INITIAL_DROP = 3;
// The space kept above and below the window when it reaches the screen's
// height; the lines scroll past it.
const SCREEN_MARGIN = 40;
// The scrollbar's id, its width with the gap before the lines, and its
// arrows' height (chatScrollbar draws a 16-pixel arrow at each end).
export const SERVER_MISSION_SCROLL_ID = "server-mission-scroll";
const SCROLL_WIDTH = 20;
const SCROLL_ARROW = 16;
// A label's least room before its value: closer, the value goes under it.
const VALUE_GAP = 12;
const ALIGN_RIGHT = 2;
const TONE_COLORS: Readonly<Record<Exclude<ServerMissionPanelTone, "gap">, UiQuad["color"]>> = {
	heading: [ 1, 0.84, 0.5, 1 ],
	name: [ 1, 0.84, 0.5, 1 ],
	text: [ 1, 1, 1, 1 ],
	note: [ 180 / 255, 180 / 255, 180 / 255, 1 ],
	good: [ 0.47, 0.92, 0.47, 1 ],
	bad: [ 0.95, 0.42, 0.38, 1 ]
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

interface PanelLine {
	readonly text: string;
	readonly color: UiQuad["color"];
	readonly height: number;
	readonly value?: { readonly text: string; readonly color: UiQuad["color"]; };
}

/*
================
layoutLines

The panel's rows as drawn lines at an inner width: every row but a gap
wrapped, a gap as empty height. A value shares its label's last line
when both fit, else takes its own line.
================
*/
function layoutLines( frame: UiAuthoredFrame, rows: readonly ServerMissionPanelRow[], width: number ) {
	const measure = ( value: string ) => frame.text.run( value ).width;
	const lines: PanelLine[] = [];
	for ( const row of rows ) {
		if ( row.tone === "gap" ) {
			lines.push( { text: "", color: TONE_COLORS.text, height: GAP_HEIGHT } );
			continue;
		}
		const wrapped = textLines( row.text, width, measure );
		const value = row.value && row.value.tone !== "gap" ?
			{ text: row.value.text, color: TONE_COLORS[row.value.tone] } :
			undefined;
		const last = wrapped.length - 1, color = TONE_COLORS[row.tone];
		const shared = !!value && measure( wrapped[last] ?? "" ) + VALUE_GAP + measure( value.text ) <= width;
		wrapped.forEach( ( text, i ) =>
			lines.push( {
				text,
				color,
				height: LINE_HEIGHT,
				...(shared && i === last ? { value } : {})
			} )
		);
		if ( value && !shared ) lines.push( { text: "", color: TONE_COLORS.text, height: LINE_HEIGHT, value } );
	}
	return lines;
}

/*
================
lastFirstLine

The highest first line that still fills the lines' height to the end:
0 when every line fits.
================
*/
function lastFirstLine( lines: readonly PanelLine[], height: number ): number {
	let used = 0;
	for ( let i = lines.length - 1; i >= 0; i-- ) {
		used += lines[i]!.height;
		if ( used > height ) return i + 1;
	}
	return 0;
}

/*
================
drawLines

The lines from first down the lines' rect, each whole or not at all.
================
*/
function drawLines( frame: UiAuthoredFrame, lines: readonly PanelLine[], first: number, area: UiRect ) {
	let y = area[1];
	for ( const line of lines.slice( first ) ) {
		if ( y + line.height > area[1] + area[3] ) break;
		const r: UiRect = [ area[0], y, area[2], line.height ];
		if ( line.text ) frame.quads.push( ...frame.text.quads( line.text, r, frame.full, line.color, { vAlign: 1 } ) );
		if ( line.value?.text ) {
			frame.quads.push(
				...frame.text.quads( line.value.text, r, frame.full, line.value.color, {
					hAlign: ALIGN_RIGHT,
					vAlign: 1
				} )
			);
		}
		y += line.height;
	}
}

/*
================
drawServerMissionWindow

The panel with its title, its lines from firstLine (clamped) and its
close button, at its remembered place; a scrollbar when the lines pass
the screen's room. Returns what it drew of the lines.
================
*/
export function drawServerMissionWindow(
	frame: UiAuthoredFrame,
	paint: ServerMissionPaint,
	panel: { readonly rows: readonly ServerMissionPanelRow[]; readonly title: string; readonly firstLine: number; }
): ServerMissionList {
	const room = Math.max( LINE_HEIGHT, frame.h - 2 * SCREEN_MARGIN - TOP - BOTTOM );
	let lines = layoutLines( frame, panel.rows, WIDTH - 2 * SIDE );
	const full = lines.reduce( ( sum, line ) => sum + line.height, 0 );
	const scrolls = full > room;
	if ( scrolls ) lines = layoutLines( frame, panel.rows, WIDTH - 2 * SIDE - SCROLL_WIDTH );
	const linesHeight = scrolls ? room : full;
	const height = TOP + linesHeight + BOTTOM;
	const mark = paint.beginWindow( frame );
	const at = paint.windowOrigin( frame, {
		name: PLACEMENT_NAME,
		initial: [ (frame.w - WIDTH) / 2, Math.max( 0, (frame.h - height) / INITIAL_DROP ), WIDTH, height ]
	} );
	paint.windowBox( frame, { title: panel.title, x: at[0], y: at[1], width: at[2], height: at[3] } );
	paint.closeButton( frame, at[0] + at[2] - CLOSE_RIGHT, at[1] + CLOSE_TOP, panelCloseId( SERVER_MISSION_PANEL ) );
	const area: UiRect = [ at[0] + SIDE, at[1] + TOP, at[2] - 2 * SIDE - (scrolls ? SCROLL_WIDTH : 0), linesHeight ];
	const lastFirst = scrolls ? lastFirstLine( lines, linesHeight ) : 0;
	const first = Math.min( lastFirst, Math.max( 0, panel.firstLine ) );
	drawLines( frame, lines, first, area );
	let travel = 0;
	if ( scrolls ) {
		const track: UiRect = [
			area[0] + area[2] + SCROLL_WIDTH - SCROLL_ARROW,
			area[1] + SCROLL_ARROW,
			SCROLL_ARROW,
			linesHeight - 3 * SCROLL_ARROW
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
