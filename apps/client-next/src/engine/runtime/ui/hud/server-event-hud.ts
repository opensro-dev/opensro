/*
===========================================================================

server-event-hud.ts - the Server Mission gauge widget (v1.696 native)

The later v1.696 client's CNIFServerEvent (res_ui\nifserverevent.2dt):
a 120x24 frame with a snow icon, an 80x4 gauge filled count/goal and the
"%d/%d" text (0x00E1E940), and a close button. The client moves it 244 px
left of the screen's right edge (0x0080F4E0: x = right - 0xF4), at the
2dt's y. Here it sits under the minimap instead (port-only, the owner's
ask: the native spot covers the pet portrait). The window is the later
native client's own, so it needs no Experimental row (owner rule: a later
native client's feature is native): it shows whenever the server sends
0x34F2, which it does only during the winter event (SRO_CHRISTMAS_EVENT).
Its art is the v1.696 interface/event/winter_count_* published by the
later-client import.

The close button hides the window (0x00E1EB00); the client creates it
again only when it does not exist, so a hidden window stays hidden while
the mission runs. Port-only, not native: with the Experimental row
serverEventReopen on (the default, owner 2026-12-06) the closed gauge
leaves its snow icon at the slot's right end, in line with the column's
icons (owner 2026-12-12: it stayed at the gauge's left end), and the icon
opens it again (closedIcon / reopen). Inference: it shows again once the mission is gone
(the event's end) and comes back, or after a new login (the client builds
its interface anew). A teleport is not a login: it keeps the close.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { GameplayState } from "@/engine/contracts/gameplay";
import { COLUMN_GAP } from "./right-column-layout";

type ServerEventGauge = NonNullable<GameplayState["serverEventGauge"]>;

// interface/event/winter_count_ + wind | gage | snow | close[_focus|_press] + .png
export const SERVER_EVENT_ART = "Media/interface/event/winter_count_";

// The 2dt is laid out for a 1024-wide screen.
const NATIVE_WIDTH = 1024;
const FRAME: UiRect = [ 780, 56, 120, 24 ];
const GAUGE: UiRect = [ 803, 59, 80, 4 ];
const TEXT: UiRect = [ 802, 67, 80, 13 ];
const SNOW: UiRect = [ 779, 56, 24, 24 ];
const CLOSE: UiRect = [ 885, 61, 16, 16 ];

// The text colour, 2dt 0xFFFCFF00 (ARGB).
export const SERVER_EVENT_TEXT_COLOR = [ 252 / 255, 1, 0, 1 ] as const;

/*
================
ServerEventLayout
================
*/
export interface ServerEventLayout {
	readonly frame: UiRect;
	readonly gauge: UiRect;
	readonly text: UiRect;
	readonly snow: UiRect;
	readonly close: UiRect;
	// The closed gauge's snow icon (port-only): the slot's right end.
	readonly closed: UiRect;
}

// The widget's bounds in the 2dt: the snow icon's left to the close
// button's right, the frame's height.
const BOX_LEFT = SNOW[0], BOX_TOP = FRAME[1], BOX_WIDTH = CLOSE[0] + CLOSE[2] - SNOW[0];
// Port-only placement (the owner's asks, 2026-11-17 and 2026-11-28): the
// native spot covers this HUD's pet portrait, so the widget sits this far
// from the screen's right edge, its top this far from the minimap's bottom
// (negative: it tucks under the minimap plate's lower rim), with the SRO
// Macro icon below it (sro-macro-hud.ts macroGuideIconRect, composed in ui.ts).
export const SERVER_EVENT_MINIMAP_GAP = -5;
export const SERVER_EVENT_EDGE_INSET = 8;
// Port-only (owner 2026-12-11): the extended quickslot bar's default spot
// is under the minimap too, so the gauge steps this far left of a bar it
// would cover; a bar moved elsewhere leaves it under the minimap.
export const SERVER_EVENT_BAR_GAP = 4;

/*
================
serverEventLayout

Under the minimap when it is drawn (minimap is its rect),
SERVER_EVENT_EDGE_INSET from the screen's right edge, or left of the
extended quickslot bar (bar) when it would cover it; else the 2dt rects,
kept at their distance from the right edge. slot counts the gauges
stacked above this one (port-only, owner F44: the Server Mission
gauge stands in the slot under a present Christmas gauge).
================
*/
export function serverEventLayout( width: number, minimap?: UiRect, bar?: UiRect | null, slot = 0 ): ServerEventLayout {
	let dx = width - NATIVE_WIDTH, dy = slot * (FRAME[3] + COLUMN_GAP);
	if ( minimap ) {
		dx = width - SERVER_EVENT_EDGE_INSET - BOX_WIDTH - BOX_LEFT;
		dy += minimap[1] + minimap[3] + SERVER_EVENT_MINIMAP_GAP - BOX_TOP;
	}
	if ( minimap && bar && overlaps( [ BOX_LEFT + dx, BOX_TOP + dy, BOX_WIDTH, FRAME[3] ], bar ) ) {
		dx = bar[0] - SERVER_EVENT_BAR_GAP - BOX_WIDTH - BOX_LEFT;
	}
	const at = ( r: UiRect ): UiRect => [ r[0] + dx, r[1] + dy, r[2], r[3] ];
	const closed = at( [ BOX_LEFT + BOX_WIDTH - SNOW[2], SNOW[1], SNOW[2], SNOW[3] ] );
	return { frame: at( FRAME ), gauge: at( GAUGE ), text: at( TEXT ), snow: at( SNOW ), close: at( CLOSE ), closed };
}

/*
================
overlaps
================
*/
function overlaps( a: UiRect, b: UiRect ): boolean {
	return a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
}

/*
================
gaugeRatio

count / goal, held to [0, 1]; a goal of zero is an empty gauge.
================
*/
export function gaugeRatio( count: number, goal: number ): number {
	if ( goal <= 0 ) return 0;
	return Math.min( 1, Math.max( 0, count / goal ) );
}

/*
================
gaugeText
================
*/
export function gaugeText( count: number, goal: number ): string {
	return `${count}/${goal}`;
}

/*
================
createServerEventHud
================
*/
export function createServerEventHud() {
	let shown: ServerEventGauge | null = null;
	let closed = false;
	let running = false;
	return {
		/*
		================
		reconcile

		The worker's mission, shown unless the player closed it; a gone
		mission forgets the close.
		================
		*/
		reconcile( gauge: ServerEventGauge | undefined ) {
			if ( !gauge ) closed = false;
			running = !!gauge;
			shown = gauge && !closed ? gauge : null;
		},
		shown: () => shown,
		/*
		================
		closedIcon

		Whether a running mission's gauge was closed: the snow icon that
		reopens it is drawn (port-only, the serverEventReopen row).
		================
		*/
		closedIcon: () => running && closed,
		/*
		================
		present

		Whether the gauge stands in the column: shown, or closed with its
		snow icon (reopen, the serverEventReopen row).
		================
		*/
		present: ( reopen: boolean ) => shown !== null || reopen && running && closed,
		/*
		================
		reopen

		The snow icon's click: the gauge shows again from the next
		reconcile.
		================
		*/
		reopen() {
			closed = false;
		},
		/*
		================
		close
		================
		*/
		close() {
			closed = true;
			shown = null;
		},
		/*
		================
		reset

		Back at the login or character select: the next world entry
		builds the window anew.
		================
		*/
		reset() {
			closed = false;
			running = false;
			shown = null;
		}
	};
}
