/*
===========================================================================

click-bar-hud.ts - the Click bar: ten more shortcuts for the mouse

Port-only, custom (Experimental "Click bar", on by default). Owns the
bar's look, spot and this character's shortcuts. The rules and the stored
record are foundation/ui/click-bar.ts, the drawing quickslot-bar-paint.ts;
extended-quickslot-hud.ts routes the shared slot code here by slot number.
The bar is a desktop one: the compact layout has no room for it.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiEvent, UiRect } from "@/engine/contracts/ui";
import { chatHistoryScope } from "@/engine/foundation/gameplay/chat-history";
import type { QuickSlot } from "@/engine/foundation/gameplay/quickslots";
import { authoredRect, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import {
	bindClickBar,
	CLICK_BAR_FIRST_SLOT,
	CLICK_BAR_SLOT_END,
	type ClickBarOptions,
	clickBarRecord,
	type ClickBarRow,
	clickBarRows,
	defaultClickBar,
	resolveClickBarRow
} from "@/engine/foundation/ui/click-bar";
import type { createIconPaths } from "@/engine/foundation/ui/icon";
import { fitUiGroup } from "@/engine/foundation/ui/layout";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { ACTIVATION_DIRTY, ACTIVATION_NONE, type HudActivation, type HudView } from "./hud-view";
import { createQuickslotBarPaint, type QuickslotBar, type QuickslotBarPaintDeps } from "./quickslot-bar-paint";

const HEADER_ID = 10; // ifextquickslot
const FIRST_SLOT_ID = 100; // ifextquickslot
const LAYOUTS_PER_ORIENTATION = 2; // single, double
const DRAG_ID = "click-bar-drag";
// Leave space for the pet commands above the main bar, even before a pet appears.
const DEFAULT_LIFT = 40;
const PANEL_GAP = 3;
const CHAT_INPUT = "chat-text";
const CHAT_FIRST_TAB = "chat-tab:0";
const SYSTEM_MESSAGES = "status-panel";
const PARTY_TARGET = "party-target:";
const SECOND_BAR = "ext2-drag";
// At very short desktop heights only the strip between the player orb
// and the target frame is clear above the later skin's second bar.
const GAUGE_FOOT = 84;
const ORB_RIGHT = 70;
const SELF_TARGET = "self-target";
const VITALS_BOTTOM = 65;
const TARGET_HALF_WIDTH = 120;
const MIN_BAR_HEIGHT = 20;
// An item the bag no longer holds: its icon, faded.
const SPENT_COLOR = [ 1, 1, 1, 0.3 ] as const;
const LABELS = {
	drag: "UIIT_PORT_CLICK_BAR_MOVE",
	options: "UIIT_PORT_CLICK_BAR_OPTIONS",
	horizontal: "UIIT_PORT_CLICK_BAR_HORIZONTAL",
	vertical: "UIIT_PORT_CLICK_BAR_VERTICAL"
} as const;
const EMPTY_ROWS: readonly ClickBarRow[] = Object.freeze( [] );
// The options box's checkboxes, in authored order.
const DRAFT_KEYS = [ "transparent", "slotLock", "positionLock", "double" ] as const;
const DRAFT_IDS = [
	"click-bar-transparent",
	"click-bar-slot-lock",
	"click-bar-position-lock",
	"click-bar-double"
] as const;

/*
================
ClickBarHudDeps

load reads the browser's record; save replaces one character's bar in it.
================
*/
export interface ClickBarHudDeps extends QuickslotBarPaintDeps {
	enabled(): boolean;
	iconPath: ReturnType<typeof createIconPaths>;
	load(): unknown;
	save( options: ClickBarOptions, scope: string, rows: readonly ClickBarRow[] ): void;
}

export type ClickBarHud = ReturnType<typeof createClickBarHud>;

/*
================
createClickBarHud
================
*/
export function createClickBarHud( deps: ClickBarHudDeps ) {
	const paint = createQuickslotBarPaint( deps );
	let options = defaultClickBar().options;
	let bound: readonly ClickBarRow[] = EMPTY_ROWS;
	let scope = "", game: GameplayState | null = null;
	let draft: boolean[] | null = null;
	let origin: readonly [number, number] = [ 0, 0 ];
	/*
	================
	openLabel
	================
	*/
	function openLabel(): string {
		return options.open ? "UIIT_PORT_CLICK_BAR_COLLAPSE" : "UIIT_PORT_CLICK_BAR_EXPAND";
	}
	const bar: QuickslotBar = {
		prefix: "click-bar",
		slot: index => CLICK_BAR_FIRST_SLOT + index,
		label: part => deps.hudCopy( part === "open" ? openLabel() : LABELS[part] ),
		get open() {
			return options.open;
		},
		get vertical() {
			return options.vertical;
		},
		get double() {
			return options.double;
		},
		get transparent() {
			return options.transparent;
		},
		get slotLock() {
			return options.slotLock;
		},
		get positionLock() {
			return options.positionLock;
		}
	};
	/*
	================
	load

	Read the record when the character changes, not every frame.
	================
	*/
	function load( view: HudView ): void {
		game = view.game ?? null;
		const name = view.character?.name ?? view.next?.session?.character ?? "";
		const next = name ? chatHistoryScope( view.next?.session?.divisionId ?? "", name ) : "";
		if ( next === scope ) return;
		scope = next;
		draft = null;
		bound = EMPTY_ROWS;
		if ( !scope ) return;
		try {
			const record = clickBarRecord( deps.load() ?? defaultClickBar() );
			options = record.options;
			bound = clickBarRows( record, scope );
		} catch {
			// A damaged record: start clean rather than refuse the bar.
			options = defaultClickBar().options;
		}
	}
	/*
	================
	change
	================
	*/
	function change( next: Partial<ClickBarOptions> ): void {
		options = { ...options, ...next };
		if ( scope ) deps.save( options, scope, bound );
	}
	/*
	================
	rows
	================
	*/
	function rows(): readonly ClickBarRow[] {
		if ( !deps.enabled() || !game || bound.length === 0 ) return EMPTY_ROWS;
		const current = game;
		return bound.flatMap( row => resolveClickBarRow( row, current ) ?? [] );
	}
	/*
	================
	drawSpent

	The faded icon of every item the bag has run out of, so the player sees
	what the slot waits for.
	================
	*/
	function drawSpent( frame: UiAuthoredFrame, layout: AuthoredLayout, live: readonly ClickBarRow[] ): void {
		for ( const row of bound ) {
			if ( !row.icon || live.some( entry => entry.slot === row.slot ) ) continue;
			const id = FIRST_SLOT_ID + row.slot - CLICK_BAR_FIRST_SLOT;
			const node = Object.values( layout ).find( entry => entry.id === id ), path = deps.iconPath( row.icon );
			if ( node && path ) deps.draw.image( frame, authoredRect( node, ...origin ), path, SPENT_COLOR );
		}
	}
	/*
	================
	place

	The player's spot, else between the message panels or above chat.
	================
	*/
	function place(
		frame: UiAuthoredFrame,
		view: HudView,
		extent: readonly [number, number],
		second: UiRect | undefined
	): readonly [number, number] {
		const [width, height] = extent,
			right = Math.max( 0, frame.w - width ),
			bottom = Math.max( 0, frame.h - height );
		if ( options.position ) {
			const [x, y] = options.position;
			return [ Math.max( 0, Math.min( right, x ) ), Math.max( 0, Math.min( bottom, y ) ) ];
		}
		const center = Math.trunc( right / 2 ), above = Math.max( 0, view.barY - height - DEFAULT_LIFT );
		const chat = frame.controls.find( c => c.id === CHAT_INPUT )?.rect;
		const status = frame.controls.find( c => c.id === SYSTEM_MESSAGES )?.rect;
		const left = chat ? chat[0] + chat[2] + PANEL_GAP : 0;
		const limit = status ? status[0] - PANEL_GAP - width : right;
		if ( left <= limit ) return [ Math.max( left, Math.min( center, limit ) ), above ];
		// In a narrow window dock above chat. The middle of the screen and
		// the extended bar's short-window position both stay clear.
		const tabs = frame.controls.find( c => c.id === CHAT_FIRST_TAB )?.rect;
		const chatTop = tabs?.[1] ?? chat?.[1] ?? frame.h;
		const top = status && width > status[0] ? Math.min( chatTop, status[1] ) : chatTop;
		const dock = Math.max( 0, Math.min( above, top - height - PANEL_GAP ) );
		// In short windows the later interface can put its second row here too.
		const y = aboveSecondBar( dock, width, height, second );
		return [ 0, view.game?.social?.leader ? clearPartyRows( frame, y, width, height ) : y ];
	}
	/*
	================
	draw
	================
	*/
	function draw( frame: UiAuthoredFrame, view: HudView ): void {
		if ( !deps.enabled() || !view.hudData || !view.game || view.compact ) return;
		load( view );
		if ( !scope ) return;
		const layout = view.hudData.extended[Number( bar.vertical ) * LAYOUTS_PER_ORIENTATION + Number( bar.double )]!;
		const header = Object.values( layout ).find( node => node.id === HEADER_ID )!;
		const extent = extentOf( layout );
		const second = deps.skin.v1696() ? frame.controls.find( c => c.id === SECOND_BAR )?.rect : undefined;
		origin = place( frame, view, extent, second );
		const live = rows(), [x, y] = origin;
		// The cells read browser-only shortcuts from here; the extended bar has drawn its own.
		view.localQuickslots = live;
		const firstQuad = frame.quads.length, firstControl = frame.controls.length, firstBlock = frame.blocks.length;
		paint.bar( frame, view, { bar, layout, header, x, y } );
		if ( options.open ) drawSpent( frame, layout, live );
		const band = x === 0 && !bar.vertical && !options.position ? dockBand( frame, y, extent, second ) : null;
		if ( band ) {
			fitUiGroup( frame.quads, frame.controls, firstQuad, firstControl, band, frame.full, {
				blocks: frame.blocks,
				firstBlock,
				alignLeft: true
			} );
			const handle = frame.controls[firstControl]?.rect;
			if ( handle ) origin = [ handle[0], handle[1] ];
		}
		if ( draft ) {
			paint.options( frame, view, {
				bar,
				draft,
				header,
				x: origin[0],
				y: origin[1],
				title: deps.hudCopy( "UIIT_PORT_CLICK_BAR_TITLE" )
			} );
		}
	}
	/*
	================
	activateOption

	The options box edits a draft; OK and Apply commit it.
	================
	*/
	function activateOption( id: string ): HudActivation {
		if ( !draft ) return ACTIVATION_NONE;
		const index = DRAFT_IDS.findIndex( entry => entry === id );
		if ( index >= 0 ) draft = draft.map( ( value, i ) => i === index ? !value : value );
		else if ( id === "click-bar-options-close" ) draft = null;
		else if ( id === "click-bar-options-ok" || id === "click-bar-options-apply" ) {
			const [transparent, slotLock, positionLock, double] = draft as [boolean, boolean, boolean, boolean];
			change( { transparent, slotLock, positionLock, double } );
			if ( id === "click-bar-options-ok" ) draft = null;
		} else return ACTIVATION_NONE;
		return ACTIVATION_DIRTY;
	}
	/*
	================
	activate
	================
	*/
	function activate( id: string ): HudActivation {
		if ( !id.startsWith( "click-bar-" ) || !deps.enabled() ) return ACTIVATION_NONE;
		if ( id === "click-bar-open" ) change( { open: !options.open } );
		else if ( id === "click-bar-horizontal" ) change( { vertical: false } );
		else if ( id === "click-bar-vertical" ) change( { vertical: true } );
		else if ( id === "click-bar-options" ) draft = draft ? null : DRAFT_KEYS.map( key => options[key] );
		else return activateOption( id );
		return ACTIVATION_DIRTY;
	}
	/*
	================
	event

	The header drags the bar; the spot is saved when it is dropped.
	================
	*/
	function event( next: UiEvent ): boolean {
		if ( (next.kind !== "drag" && next.kind !== "drag-end") || next.id !== DRAG_ID ) return false;
		if ( options.positionLock || !deps.enabled() ) return true;
		if ( next.kind === "drag-end" ) {
			change( {} );
			return true;
		}
		origin = [ origin[0] + next.dx, origin[1] + next.dy ];
		options = { ...options, position: origin };
		return true;
	}
	return {
		draw,
		activate,
		event,
		rows,
		locked: () => options.slotLock,
		slotEnd: () => deps.enabled() ? CLICK_BAR_SLOT_END : 0,
		/*
		================
		binding
		================
		*/
		binding( slot: number, current: GameplayState ): ClickBarRow | null {
			const row = deps.enabled() ? bound.find( entry => entry.slot === slot ) : undefined;
			return row ? resolveClickBarRow( row, current ) : null;
		},
		/*
		================
		bind
		================
		*/
		bind( binding: QuickSlot ): void {
			if ( !deps.enabled() || !game || !scope ) return;
			bound = bindClickBar( bound, binding, game );
			change( {} );
		}
	};
}

/*
================
aboveSecondBar

The later skin can put its second bar above chat or above the party.
================
*/
function aboveSecondBar( y: number, width: number, height: number, second: UiRect | undefined ) {
	if ( second && second[0] < width && second[1] < y + height && second[1] + second[3] > y ) {
		return Math.max( 0, second[1] - height - PANEL_GAP );
	}
	return y;
}

/*
================
dockBand

When the party pushes the dock into the second bar, fit between them if
there is space. Otherwise use the strip under the player vitals.
================
*/
function dockBand(
	frame: UiAuthoredFrame,
	y: number,
	[width, height]: readonly [number, number],
	second: UiRect | undefined
): UiRect | null {
	const above = aboveSecondBar( y, width, height, second );
	if ( above >= GAUGE_FOOT ) {
		if ( above === y && width <= frame.w ) return null;
		return [ 0, above, frame.w, height ];
	}
	const player = frame.controls.find( c => c.id === SELF_TARGET )?.rect;
	const top = player ? player[1] + player[3] : VITALS_BOTTOM;
	const room = frame.w / 2 - TARGET_HALF_WIDTH - ORB_RIGHT;
	const available = above + height - top;
	if ( second && above < y ) {
		const below = second[1] + second[3] + PANEL_GAP;
		const space = y + height - below;
		if ( space > 0 && space > available ) return [ 0, below, frame.w, space ];
		if ( available > 0 ) return [ ORB_RIGHT, top, room, available ];
	}
	return [ ORB_RIGHT, top, room, Math.max( MIN_BAR_HEIGHT, available ) ];
}

/*
================
clearPartyRows

Use the party's final hit rectangles after wrapping and scaling. Only move
the default dock when it would cover a member.
================
*/
function clearPartyRows( frame: UiAuthoredFrame, y: number, width: number, height: number ) {
	let top = frame.h, bottom = 0;
	for ( const { id, rect } of frame.controls ) {
		if ( !id.startsWith( PARTY_TARGET ) || rect[0] >= width ) continue;
		top = Math.min( top, rect[1] );
		bottom = Math.max( bottom, rect[1] + rect[3] );
	}
	if ( y >= bottom || y + height <= top ) return y;
	return Math.max( 0, Math.floor( top - height - PANEL_GAP ) );
}

/*
================
extentOf

The bar's full size, its slots included: they stick out of the header.
================
*/
function extentOf( layout: AuthoredLayout ): readonly [number, number] {
	const rects: readonly UiRect[] = Object.values( layout ).map( node => node.rect );
	return [ Math.max( ...rects.map( r => r[0] + r[2] ) ), Math.max( ...rects.map( r => r[1] + r[3] ) ) ];
}
