/*
===========================================================================

fortress-dungeon-view.ts - the cave window as draw operations

Port-only, not native (#5880). Turns the window's state
(hud/fortress-dungeon-hud.ts) into the Battle Arena windows' op shapes
(hud/battle-arena-view.ts); the renderer (ui.ts) paints them with its
ordinary primitives and owns nothing else of the window. The cave has
no window of its own in the source client, so it wears the arena
family's msgbox2 frame and com_mid_button02 buttons, as Styria does
(#5819).

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";

type Color = readonly [number, number, number, number];

/*
================
FortressDungeonOp

One draw operation, in screen pixels. Same shapes as the Battle Arena
windows' (hud/battle-arena-view.ts), whose painter ui.ts shares.
================
*/
export type FortressDungeonOp =
	| { readonly kind: "tile"; readonly path: string; readonly rect: UiRect; }
	| { readonly kind: "image"; readonly path: string; readonly rect: UiRect; }
	| { readonly kind: "frame"; readonly prefix: string; readonly rect: UiRect; }
	| { readonly kind: "rect"; readonly rect: UiRect; readonly color: Color; }
	| {
		readonly kind: "text";
		readonly value: string;
		readonly rect: UiRect;
		readonly color: Color;
		readonly hAlign: number;
		readonly vAlign: number;
	}
	| {
		readonly kind: "button";
		readonly id: string;
		readonly label: string;
		readonly rect: UiRect;
		readonly texture: string;
		readonly color: Color;
		readonly selected: boolean;
	};

/*
================
FortressDungeonStanding

The query's answer as the window draws it (hud/fortress-dungeon-hud.ts
owns the folding): creations today, whether the cave stands, how many
are inside, and the caller's free re-entry.
================
*/
export interface FortressDungeonStanding {
	readonly creations: number;
	readonly open: boolean;
	readonly inside: number;
	readonly free: boolean;
}

export const FORTRESS_DUNGEON_WIDTH = 360;
export const FORTRESS_DUNGEON_HEIGHT = 232;
// The window's own UI, the Battle Arena windows' pieces: the msgbox2
// frame (a prefix; the renderer names its ring pieces) over a
// com_bg_tile_b body, the com_mid_button02 push buttons.
const MESSAGE_FRAME = "Media/interface/messagebox/msgbox2_window_";
const TILE_B = nativeImage( "Media/interface/ifcommon/bg_tile/com_bg_tile_b.ddj" );
const BUTTON = nativeImage( "Media/interface/ifcommon/com_mid_button02.ddj" );
// The window title's rect in the msgbox2 frame, as the arena windows
// carry it (hud/battle-arena-view.ts).
const TITLE_LEFT = 10;
const TITLE_TOP = 11;
const TITLE_HEIGHT = 12;
// The body's rows and the button row, in window pixels.
const BODY_LEFT = 24;
const BODY_TOP = 46;
const ROW_HEIGHT = 22;
const BUTTON_WIDTH = 120;
const BUTTON_HEIGHT = 24;
const BUTTON_GAP = 16;
const BUTTON_BOTTOM = 20;

const WHITE: Color = [ 1, 1, 1, 1 ];
const GOLD: Color = [ 1, .85, .5, 1 ];
const DIM: Color = [ .72, .72, .72, 1 ];

/*
================
FortressDungeonViewInput
================
*/
export interface FortressDungeonViewInput {
	readonly origin: readonly [number, number];
	readonly context: FortressDungeonStanding | null;
	// The create door's keepers: the holding guild's cave roles
	// (commander, deputy, war administrator); the server refuses
	// anyone else, so their button never arms.
	readonly canCreate: boolean;
	// The key of a refused query's line (#6794): the body shows it in place
	// of the waiting line while the window has no standing yet.
	readonly refusal?: string | null;
	readonly copy: ( key: string ) => string;
}

/*
================
fortressDungeonView

The window: the cave's standing, the day's creations, the count
inside and the entry price (or the caller's free re-entry), over the
Create and Enter buttons. A button that cannot fire draws dim and
registers no control.
================
*/
export function fortressDungeonView( input: FortressDungeonViewInput ): FortressDungeonOp[] {
	const [ox, oy] = input.origin, copy = input.copy, context = input.context;
	const ops: FortressDungeonOp[] = [
		{ kind: "tile", path: TILE_B, rect: [ ox, oy, FORTRESS_DUNGEON_WIDTH, FORTRESS_DUNGEON_HEIGHT ] },
		{ kind: "frame", prefix: MESSAGE_FRAME, rect: [ ox, oy, FORTRESS_DUNGEON_WIDTH, FORTRESS_DUNGEON_HEIGHT ] },
		{
			kind: "text",
			value: copy( "UIIT_PORT_FORTRESS_DUNGEON" ),
			rect: [ ox + TITLE_LEFT, oy + TITLE_TOP, FORTRESS_DUNGEON_WIDTH - TITLE_LEFT * 2, TITLE_HEIGHT ],
			color: WHITE,
			hAlign: 1,
			vAlign: 1
		}
	];
	const lines = dungeonLines( input );
	lines.forEach( ( line, index ) => {
		ops.push( {
			kind: "text",
			value: line.value,
			rect: [
				ox + BODY_LEFT,
				oy + BODY_TOP + index * ROW_HEIGHT,
				FORTRESS_DUNGEON_WIDTH - BODY_LEFT * 2,
				ROW_HEIGHT
			],
			color: line.color,
			hAlign: 0,
			vAlign: 1
		} );
	} );
	const buttonTop = oy + FORTRESS_DUNGEON_HEIGHT - BUTTON_BOTTOM - BUTTON_HEIGHT,
		createLeft = ox + (FORTRESS_DUNGEON_WIDTH - BUTTON_WIDTH * 2 - BUTTON_GAP) / 2;
	ops.push( ...dungeonButton( {
		id: "fortress-dungeon-create",
		label: copy( "UIIT_PORT_FORTRESS_DUNGEON_CREATE" ),
		rect: [ createLeft, buttonTop, BUTTON_WIDTH, BUTTON_HEIGHT ],
		armed: !!context && !context.open && input.canCreate
	} ) );
	ops.push( ...dungeonButton( {
		id: "fortress-dungeon-enter",
		label: copy( "UIIT_PORT_FORTRESS_DUNGEON_ENTER" ),
		rect: [ createLeft + BUTTON_WIDTH + BUTTON_GAP, buttonTop, BUTTON_WIDTH, BUTTON_HEIGHT ],
		armed: !!context?.open
	} ) );
	return ops;
}

/*
================
dungeonLines

The body's words: the standing first, then the day's creations and,
while the cave stands, who is inside and what entering costs this
caller. Without the query's answer the body is the refusal the manager
answered with, else one waiting line.
================
*/
function dungeonLines( input: FortressDungeonViewInput ): { value: string; color: Color; }[] {
	const copy = input.copy, context = input.context;
	if ( !context ) {
		const key = input.refusal ?? "UIIT_PORT_FORTRESS_DUNGEON_WAITING";
		return [ { value: copy( key ), color: DIM } ];
	}
	const lines = [
		{
			value: copy( context.open ? "UIIT_PORT_FORTRESS_DUNGEON_OPEN" : "UIIT_PORT_FORTRESS_DUNGEON_CLOSED" ),
			color: context.open ? GOLD : WHITE
		},
		{
			value: copy( "UIIT_PORT_FORTRESS_DUNGEON_CREATIONS" ).replace( "%d", String( context.creations ) ),
			color: WHITE
		}
	];
	if ( !context.open ) return lines;
	lines.push( {
		value: copy( "UIIT_PORT_FORTRESS_DUNGEON_INSIDE" ).replace( "%d", String( context.inside ) ),
		color: WHITE
	} );
	lines.push( {
		value: copy( context.free ? "UIIT_PORT_FORTRESS_DUNGEON_FREE" : "UIIT_PORT_FORTRESS_DUNGEON_PRICE" ),
		color: DIM
	} );
	return lines;
}

/*
================
dungeonButton

An armed button is a control; one that cannot fire is its face and
caption drawn dim, so the window never offers a dead click.
================
*/
function dungeonButton( button: {
	readonly id: string;
	readonly label: string;
	readonly rect: UiRect;
	readonly armed: boolean;
} ): FortressDungeonOp[] {
	if ( button.armed ) {
		return [ {
			kind: "button",
			id: button.id,
			label: button.label,
			rect: button.rect,
			texture: BUTTON,
			color: WHITE,
			selected: false
		} ];
	}
	return [
		{ kind: "image", path: BUTTON, rect: button.rect },
		{ kind: "text", value: button.label, rect: button.rect, color: DIM, hAlign: 1, vAlign: 1 }
	];
}
